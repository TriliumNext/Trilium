import type { Ticket } from "@triliumnext/server/src/services/keyring/confirmations.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface MessageBoxOptions {
    buttons: string[];
    defaultId: number;
    cancelId: number;
    message: string;
    detail: string;
    signal: AbortSignal;
}

const h = vi.hoisted(() => {
    class FakeWindow {
        static instances: FakeWindow[] = [];
        readonly listeners = new Map<string, () => void>();
        isGone = false;
        readonly loadURL = vi.fn(async (_url: string) => {});
        readonly show = vi.fn();
        readonly destroy = vi.fn(() => {
            this.isGone = true;
            this.listeners.get("closed")?.();
        });

        constructor(readonly options: Record<string, unknown>) {
            FakeWindow.instances.push(this);
        }

        once(event: string, listener: () => void) {
            this.listeners.set(event, listener);
            return this;
        }

        isDestroyed() {
            return this.isGone;
        }
    }
    return {
        FakeWindow,
        whenReady: vi.fn(async () => {}),
        showMessageBox: vi.fn<(window: unknown, options: MessageBoxOptions) =>
            Promise<{ response: number }>>()
    };
});

vi.mock("electron", () => ({
    default: {
        app: { whenReady: h.whenReady },
        BrowserWindow: h.FakeWindow,
        dialog: { showMessageBox: h.showMessageBox }
    }
}));
vi.mock("i18next", () => ({
    t: (key: string, options?: Record<string, unknown>) =>
        (options ? `${key} ${JSON.stringify(options)}` : key)
}));

import {
    CONFIRMATION_PARTITION,
    createNativeAuthority,
    MAX_PAGE_URL_LENGTH
} from "./keyring_authority";

let clock: number;

beforeEach(() => {
    h.FakeWindow.instances = [];
    clock = Date.UTC(2026, 10, 28, 10);
    // Until a spec answers, the dialog waits for its signal, as a dialog that the user leaves open.
    h.showMessageBox.mockImplementation((_window, { signal }) => new Promise((resolve) => {
        signal.addEventListener("abort", () => resolve({ response: 0 }));
    }));
});

afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
});

describe("the native authority", () => {
    it("shows the whole text in a window without scripts, and asks in a dialog", async () => {
        h.showMessageBox.mockResolvedValueOnce({ response: 1 });
        const authority = createNativeAuthority(() => clock);
        const ticket = createTicket("approve", "<script>alert(1)</script>\n\tcode & more");
        await authority.publish(ticket);

        const [ window ] = h.FakeWindow.instances;
        expect(authority.name).toBe("native");
        expect(h.whenReady).toHaveBeenCalledOnce();
        expect(window.options).toMatchObject({
            show: false,
            title: "keyring.native-title",
            webPreferences: {
                javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false,
                partition: CONFIRMATION_PARTITION
            }
        });
        const url = window.loadURL.mock.calls[0]?.[0] ?? "";
        expect(url.startsWith("data:text/html;charset=utf-8;base64,")).toBe(true);
        const page = Buffer.from(url.slice(url.indexOf(",") + 1), "base64").toString("utf-8");
        expect(page)
            .toContain("<pre>&lt;script&gt;alert(1)&lt;/script&gt;\n\tcode &amp; more</pre>");
        expect(page).toContain("content=\"default-src 'none'; style-src 'unsafe-inline'\"");
        expect(page).toContain(`keyring.confirm-ticket {&quot;ticketId&quot;:&quot;${ticket.id}`);
        expect(page).not.toContain("<script>");
        expect(window.show).toHaveBeenCalledOnce();

        expect(h.showMessageBox).toHaveBeenCalledExactlyOnceWith(window, expect.objectContaining({
            buttons: [ "keyring.native-cancel", "keyring.native-approve" ],
            defaultId: 0,
            cancelId: 0,
            message: "keyring.native-approve-message",
            detail: `keyring.native-detail {"ticketId":"${ticket.id}"}`
        }));
        expect(await authority.decide(ticket, {})).toBe("confirmed");
        expect(window.destroy).toHaveBeenCalledOnce();
        authority.withdraw(ticket);
        expect(window.destroy).toHaveBeenCalledOnce();
    });

    it("asks to reset with its own words, and refuses what the user cancels", async () => {
        h.showMessageBox.mockResolvedValueOnce({ response: 0 });
        const authority = createNativeAuthority(() => clock);
        const ticket = createTicket("reset", "Reset the keyring of this device.");
        await authority.publish(ticket);

        expect(h.showMessageBox).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
            buttons: [ "keyring.native-cancel", "keyring.native-reset" ],
            message: "keyring.native-reset-message"
        }));
        expect(await authority.decide(ticket, {})).toBe("refused");
        expect(h.FakeWindow.instances[0]?.isDestroyed()).toBe(true);
    });

    it("refuses when the ticket ends, its window closes or it expires", async () => {
        vi.useFakeTimers({ toFake: [ "setTimeout", "clearTimeout" ] });
        const authority = createNativeAuthority(() => clock);

        const withdrawn = createTicket("approve", "one");
        await authority.publish(withdrawn);
        const decision = authority.decide(withdrawn, {});
        authority.withdraw(withdrawn);
        expect(await decision).toBe("refused");

        const closed = createTicket("approve", "two");
        await authority.publish(closed);
        const closedDecision = authority.decide(closed, {});
        h.FakeWindow.instances[1]?.destroy();
        expect(await closedDecision).toBe("refused");

        const expiring = createTicket("approve", "three");
        await authority.publish(expiring);
        const expiringDecision = authority.decide(expiring, {});
        await vi.advanceTimersByTimeAsync(expiring.expiresAtMs - clock);
        expect(await expiringDecision).toBe("refused");
        expect(h.FakeWindow.instances[2]?.isDestroyed()).toBe(true);

        // A confirmation that arrives as the window closes counts as no answer.
        h.showMessageBox.mockImplementationOnce((_window, { signal }) => new Promise((resolve) => {
            signal.addEventListener("abort", () => resolve({ response: 1 }));
        }));
        const late = createTicket("approve", "four");
        await authority.publish(late);
        h.FakeWindow.instances[3]?.destroy();
        expect(await authority.decide(late, {})).toBe("refused");

        const unasked = createTicket("approve", "five");
        await authority.publish(unasked);
        await vi.advanceTimersByTimeAsync(unasked.expiresAtMs - clock);
        expect(h.FakeWindow.instances[4]?.isDestroyed()).toBe(true);
        expect(await authority.decide(unasked, {})).toBe("refused");
    });

    it("refuses a ticket that it never published, and a text too long for a window", async () => {
        const authority = createNativeAuthority(() => clock);
        expect(await authority.decide(createTicket("reset", "x"), {})).toBe("refused");
        expect(() => authority.withdraw(createTicket("reset", "x"))).not.toThrow();

        const huge = createTicket("approve", "x".repeat(MAX_PAGE_URL_LENGTH));
        await expect(authority.publish(huge)).rejects.toMatchObject({ code: "too-large" });
        expect(h.FakeWindow.instances).toEqual([]);
    });

    it("measures the expiry on the clock of the device by default", async () => {
        vi.useFakeTimers({ toFake: [ "setTimeout", "clearTimeout", "Date" ] });
        vi.setSystemTime(clock);
        const authority = createNativeAuthority();
        const ticket = createTicket("approve", "five");
        await authority.publish(ticket);
        const decision = authority.decide(ticket, {});
        await vi.advanceTimersByTimeAsync(ticket.expiresAtMs - clock);
        expect(await decision).toBe("refused");
    });
});

function createTicket(kind: "approve" | "reset", text: string): Ticket {
    const id = `T${String(h.FakeWindow.instances.length).padStart(11, "A")}`;
    const operation = kind === "reset"
        ? { kind, installation: "i", text, summary: "reset the keyring" }
        : {
            kind, noteId: "noteA", digest: "d", approvalName: "approval:a", revision: 0,
            installation: "i", text, summary: "approve", hasProtectedNote: false
        };
    return {
        id, sessionId: "s", operation, code: "ABCDEFGHJK", expiresAtMs: clock + 300_000,
        wrongAnswers: 0
    };
}
