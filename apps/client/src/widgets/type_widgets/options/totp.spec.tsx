import type { TOTPStatus } from "@triliumnext/commons";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
    /** The per-code status the server answers with: a number is unused, a timestamp is spent. */
    const recovery: { keysExist: boolean; used: string[] } = { keysExist: false, used: [] };
    /** What each step of enrollment answers; a scenario overrides the one it is about. */
    const enrollment = { generated: true, verified: true, enabled: true };

    return {
        recovery,
        enrollment,
        get: vi.fn(async (url: string) => {
            if (url === "totp_recovery/enabled") return { success: true, keysExist: recovery.keysExist };
            if (url === "totp_recovery/used") return { success: true, usedRecoveryCodes: recovery.used };
            if (url === "totp/generate") {
                return enrollment.generated
                    ? { success: true, message: "JBSWY3DPEHPK3PXP", url: "otpauth://totp/Trilium" }
                    : { success: false };
            }
            if (url === "keyboard-actions") return [];
            return {};
        }),
        post: vi.fn(async (url: string) => {
            if (url === "totp/verify") {
                return enrollment.verified
                    ? { success: true, recoveryCodes: [ "aaaa-bbbb", "cccc-dddd" ] }
                    : { success: false };
            }
            return { success: true, recoveryCodes: [ "aaaa-bbbb", "cccc-dddd" ] };
        }),
        withCredentials: vi.fn(async (_method: string, url: string) => {
            if (url === "totp/enable") return { success: enrollment.enabled };
            return { success: true, recoveryCodes: [ "aaaa-bbbb", "cccc-dddd" ] };
        }),
        confirm: vi.fn(async () => true),
        showMessage: vi.fn(),
        showError: vi.fn(),
        refresh: vi.fn()
    };
});

vi.mock("../../../services/i18n", () => ({ t: (key: string) => key }));

// The recovery-codes dialog carries a `<Trans>`, which reads its catalogue from a React context that
// i18next never installs here.
vi.mock("react-i18next", () => ({ Trans: ({ i18nKey }: { i18nKey: string }) => <>{i18nKey}</> }));

/*
 * Stands in for the Bootstrap shell, keeping only what the wizard inside it is driven through: the
 * body, the footer, and submitting the form.
 *
 * The real one opens itself through jQuery and Bootstrap, neither of which happy-dom can carry — and
 * the failure is not confined to the dialog: it throws from an effect, which abandons the rest of
 * that flush, so the enrolment step's own effect never runs and no secret is ever requested.
 */
vi.mock("../../react/Modal", () => ({
    default: ({ className, show, footer, onSubmit, children }: {
        className?: string;
        show?: boolean;
        footer?: preact.ComponentChildren;
        onSubmit?: () => void;
        children?: preact.ComponentChildren;
    }) => (show
        ? <div className={`modal ${className ?? ""}`}>
            <form onSubmit={(e) => { e.preventDefault(); onSubmit?.(); }}>
                <div className="modal-body">{children}</div>
                <div className="modal-footer">{footer}</div>
            </form>
        </div>
        : null)
}));

vi.mock("../../../services/server", () => ({
    default: {
        get: mocks.get,
        post: mocks.post,
        withCredentials: mocks.withCredentials,
        put: async () => ({}),
        remove: async () => ({})
    }
}));

vi.mock("../../../services/dialog", () => ({ default: { confirm: mocks.confirm } }));

vi.mock("../../../services/toast", () => ({
    default: { showMessage: mocks.showMessage, showError: mocks.showError }
}));

vi.mock("../../react/hooks/tooltip", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../react/hooks/tooltip")>()),
    useStaticTooltip: vi.fn()
}));

// The two status helpers this file's `.ts` sibling covers are deliberately left to it.
import utils from "../../../services/utils";
import { TotpSettings } from "./totp";

let host: HTMLElement;

beforeEach(() => {
    mocks.recovery.keysExist = false;
    mocks.recovery.used = [];
    mocks.enrollment.generated = true;
    mocks.enrollment.verified = true;
    mocks.enrollment.enabled = true;
    host = document.body.appendChild(document.createElement("div"));
});

afterEach(() => {
    render(null, host);
    document.body.innerHTML = "";
    vi.clearAllMocks();
});

async function open(totpStatus?: TOTPStatus) {
    await act(async () => {
        render(null, host);
        render(<TotpSettings totpStatus={totpStatus} refreshTotpStatus={mocks.refresh} />, host);
    });
    // The codes arrive in two hops — whether any exist, and then which of them have been spent.
    await act(async () => {});
}

const badge = () => host.querySelector(".mfa-status-badge")?.className;
const button = (name: string) => host.querySelector<HTMLButtonElement>(`button[name='${name}']`);
const dots = () => [ ...host.querySelectorAll(".recovery-code-dot") ];
const credentialsBoxes = () => [
    ...document.querySelectorAll<HTMLInputElement>(".credentials-modal input")
];

/** Fills in the credentials dialog that a guarded change opens, and submits it. */
async function answerCredentials(...values: string[]) {
    for (const [ index, value ] of values.entries()) {
        await act(async () => {
            const box = credentialsBoxes()[index];
            if (box) {
                box.value = value;
                box.dispatchEvent(new Event("input", { bubbles: true }));
            }
        });
    }
    await act(async () => {
        document.querySelector<HTMLFormElement>(".credentials-modal form")?.requestSubmit();
    });
    await act(async () => {});
}

describe("TOTP before it has been set up", () => {
    it("offers the one way in, and says the method is off", async () => {
        await open({ set: false, isCodeAsked: false });

        expect(badge()).toContain("inactive");
        expect(button("totp-setup-button")).not.toBeNull();
        // Recovery codes are part of TOTP and never exist without it.
        expect(button("regenerate-recovery-keys-button")).toBeNull();
        expect(button("totp-remove-button")).toBeNull();
    });
});

describe("TOTP once a secret is set", () => {
    beforeEach(() => {
        mocks.recovery.keysExist = true;
        // Two still available, one spent — the entries the server distinguishes by shape.
        mocks.recovery.used = [ "0", "2025-01-02 03:04:05", "2" ];
    });

    it("replaces the call to action with the codes panel, and says the method is on", async () => {
        await open({ set: true, isCodeAsked: true });

        expect(badge()).toContain("active");
        expect(button("totp-setup-button")).toBeNull();
        expect(button("regenerate-recovery-keys-button")).not.toBeNull();
        expect(button("totp-remove-button")).not.toBeNull();
    });

    it("shows one dot per code, filled for the ones still to be spent", async () => {
        await open({ set: true, isCodeAsked: true });

        expect(dots()).toHaveLength(3);
        expect(dots().filter((dot) => dot.className.includes("available"))).toHaveLength(2);
        expect(dots().filter((dot) => dot.className.includes("used"))).toHaveLength(1);
    });

    it("asks before minting a fresh batch, then for the password and a code", async () => {
        mocks.confirm.mockResolvedValueOnce(false);
        await open({ set: true, isCodeAsked: true });

        await act(async () => button("regenerate-recovery-keys-button")?.click());
        expect(credentialsBoxes()).toHaveLength(0);

        await act(async () => button("regenerate-recovery-keys-button")?.click());
        expect(credentialsBoxes()).toHaveLength(2);
        await answerCredentials("the password", "123456");

        expect(mocks.withCredentials).toHaveBeenCalledWith(
            "POST", "totp_recovery/regenerate", {}, { password: "the password", code: "123456" });
        expect(mocks.post).not.toHaveBeenCalled();
    });

    it("asks before removing TOTP, and refreshes the page's idea of it once gone", async () => {
        mocks.confirm.mockResolvedValueOnce(false);
        await open({ set: true, isCodeAsked: true });

        await act(async () => button("totp-remove-button")?.click());
        expect(credentialsBoxes()).toHaveLength(0);

        await act(async () => button("totp-remove-button")?.click());
        await answerCredentials("the password", "123456");

        expect(mocks.withCredentials).toHaveBeenCalledWith(
            "POST", "totp/reset", {}, { password: "the password", code: "123456" });
        expect(mocks.refresh).toHaveBeenCalled();
    });

    it("shows the fresh batch once, to be copied or downloaded", async () => {
        const copy = vi.spyOn(utils, "copyHtmlToClipboard").mockImplementation(() => {});
        const downloads: (string | null)[][] = [];
        const onLink = (event: MouseEvent) => {
            if (!(event.target instanceof HTMLAnchorElement)) return;
            event.preventDefault();
            downloads.push([ event.target.download, event.target.getAttribute("href") ]);
        };
        document.addEventListener("click", onLink);
        const modal = () => document.querySelector(".totp-recovery-modal");
        await open({ set: true, isCodeAsked: true });
        await act(async () => button("regenerate-recovery-keys-button")?.click());
        await answerCredentials("the password", "123456");

        expect([ ...modal()?.querySelectorAll(".totp-recovery-codes li") ?? [] ]
            .map((code) => code.textContent)).toEqual([ "aaaa-bbbb", "cccc-dddd" ]);
        const [ copyButton, downloadButton ] =
            modal()?.querySelectorAll<HTMLElement>(".totp-recovery-actions button") ?? [];
        await act(async () => copyButton.click());
        expect(copy).toHaveBeenCalledExactlyOnceWith("aaaa-bbbb\ncccc-dddd");
        expect(mocks.showMessage).toHaveBeenCalledExactlyOnceWith(
            "multi_factor_authentication.totp_enroll_recovery_copied");
        await act(async () => downloadButton.click());
        document.removeEventListener("click", onLink);
        // Only a `data:` link gets past the click handler of the application.
        expect(downloads).toEqual([ [
            "trilium-recovery-codes.txt",
            "data:text/plain;charset=utf-8,aaaa-bbbb%0Acccc-dddd%0A"
        ] ]);

        await act(async () => modal()
            ?.querySelector<HTMLElement>(".modal-footer button")?.click());
        expect(modal()).toBeNull();
        copy.mockRestore();
    });

    it("reports a batch or a status that the server refuses", async () => {
        const error = "multi_factor_authentication.recovery_keys_error";
        await open({ set: true, isCodeAsked: true });
        expect(mocks.showError).not.toHaveBeenCalled();
        mocks.withCredentials.mockResolvedValueOnce({ success: false, recoveryCodes: [] });
        await act(async () => button("regenerate-recovery-keys-button")?.click());
        await answerCredentials("the password", "123456");
        expect(mocks.showError).toHaveBeenCalledExactlyOnceWith(error);
        expect(document.querySelector(".totp-recovery-modal")).toBeNull();

        mocks.showError.mockClear();
        mocks.get.mockResolvedValueOnce({ success: false });
        await open({ set: true, isCodeAsked: true });
        expect(mocks.showError).toHaveBeenCalledExactlyOnceWith(error);
        expect(dots()).toHaveLength(0);
    });

    it("sends nothing when the credentials dialog is canceled", async () => {
        await open({ set: true, isCodeAsked: true });
        const cancel = () => document.querySelector<HTMLButtonElement>(
            ".credentials-modal .modal-footer button"
        );

        for (const name of [ "totp-remove-button", "regenerate-recovery-keys-button" ]) {
            await act(async () => button(name)?.click());
            expect(cancel()?.textContent?.trim()).toBe("credentials.cancel");
            await act(async () => cancel()?.click());
            expect(credentialsBoxes()).toHaveLength(0);
        }

        expect(mocks.withCredentials).not.toHaveBeenCalled();
        expect(mocks.refresh).not.toHaveBeenCalled();
        expect(document.querySelector(".totp-recovery-modal")).toBeNull();
    });

    it("says so plainly when there are no codes at all, rather than showing an empty row of dots", async () => {
        mocks.recovery.keysExist = false;
        await open({ set: true, isCodeAsked: true });

        expect(dots()).toHaveLength(0);
        const row = button("regenerate-recovery-keys-button")?.closest(".tn-card-option");
        expect(row?.querySelector(".tn-card-option-description")?.textContent)
            .toBe("multi_factor_authentication.recovery_keys_no_key_set");
    });
});

/**
 * The enrollment dialog, which persists nothing until it is finished: dismissing at any point has to
 * leave TOTP exactly as it was, so what each step does — and does not — commit is the whole of it.
 */
describe("enrolling in TOTP", () => {
    const dialog = () => document.querySelector(".totp-enrollment-modal");
    const secretBox = () => dialog()?.querySelector<HTMLInputElement>(".totp-enroll-secret");
    // The step holds two boxes: the secret, which is only ever read, and the code, which is typed.
    const codeBox = () => [ ...(dialog()?.querySelectorAll<HTMLInputElement>("input") ?? []) ]
        .find((input) => !input.readOnly);
    const footerButtons = () => [ ...(dialog()?.querySelectorAll<HTMLButtonElement>(".modal-footer button") ?? []) ];

    /** Opens the dialog and lets the secret it asks for arrive — requested as the step is shown. */
    async function startEnrolling() {
        await open({ set: false, isCodeAsked: false });
        await act(async () => button("totp-setup-button")?.click());
        await act(async () => {});
        await act(async () => {});
    }

    /** Types a code and submits, which is what the verify step acts on. */
    async function enterCode(code: string) {
        await act(async () => {
            const box = codeBox();
            if (box) {
                box.value = code;
                box.dispatchEvent(new Event("input", { bubbles: true }));
            }
        });
        await act(async () => {
            dialog()?.querySelector<HTMLFormElement>("form")?.requestSubmit();
        });
        await act(async () => {});
    }

    it("shows the secret both ways it can be taken down: scanned, and read out to be typed", async () => {
        await startEnrolling();

        expect(dialog()?.querySelector(".totp-enroll-qr-code svg")).not.toBeNull();
        expect(secretBox()?.value).toBe("JBSWY3DPEHPK3PXP");
    });

    it("says so and commits nothing when the secret cannot even be had", async () => {
        mocks.enrollment.generated = false;
        await startEnrolling();

        expect(dialog()?.querySelector(".admonition")).not.toBeNull();
        expect(mocks.post).not.toHaveBeenCalled();
    });

    it("can be canceled on the first step, and starts over with nothing typed", async () => {
        await startEnrolling();
        await act(async () => {
            const box = codeBox();
            if (box) box.value = "123";
            box?.dispatchEvent(new Event("input", { bubbles: true }));
        });
        expect(codeBox()?.value).toBe("123");
        const [ cancel, verify ] = footerButtons();
        expect(verify.disabled).toBe(false);
        await act(async () => cancel.click());
        expect(dialog()).toBeNull();
        expect(mocks.post).not.toHaveBeenCalled();

        await act(async () => button("totp-setup-button")?.click());
        await act(async () => {});
        expect(codeBox()?.value).toBe("");
        // Without a code there is nothing to check.
        expect(footerButtons()[1].disabled).toBe(true);
        await act(async () => dialog()
            ?.querySelector<HTMLFormElement>("form")?.requestSubmit());
        expect(mocks.post).not.toHaveBeenCalled();
    });

    it("keeps only digits, and no more of them than a code has", async () => {
        await startEnrolling();

        await act(async () => {
            const box = codeBox();
            if (box) {
                box.value = "12ab34cd5678";
                box.dispatchEvent(new Event("input", { bubbles: true }));
            }
        });

        expect(codeBox()?.value).toBe("123456");
    });

    it("stays on the first step when the code is refused, clearing it to be typed again", async () => {
        mocks.enrollment.verified = false;
        await startEnrolling();
        await enterCode("000000");

        expect(mocks.post).toHaveBeenCalledWith("totp/verify", { secret: "JBSWY3DPEHPK3PXP", token: "000000" });
        // Nothing is stored by verifying, so a refusal leaves TOTP exactly as it was.
        expect(mocks.withCredentials).not.toHaveBeenCalled();
        expect(codeBox()?.value).toBe("");
        expect(dialog()?.querySelector(".totp-recovery-codes")).toBeNull();
    });

    it("moves on to the codes once the authenticator has proved itself, still committing nothing", async () => {
        await startEnrolling();
        await enterCode("123456");

        const codes = [ ...(dialog()?.querySelectorAll(".totp-recovery-codes li") ?? []) ];
        expect(codes.map((code) => code.textContent)).toEqual([ "aaaa-bbbb", "cccc-dddd" ]);
        expect(mocks.withCredentials).not.toHaveBeenCalled();
    });

    it("will not finish until the codes have been acknowledged as saved", async () => {
        await startEnrolling();
        await enterCode("123456");

        const [ finish ] = footerButtons();
        expect(finish.disabled).toBe(true);
        const submit = () => act(async () => {
            dialog()?.querySelector<HTMLFormElement>("form")?.requestSubmit();
        });
        await submit();
        expect(credentialsBoxes()).toHaveLength(0);

        const acknowledge = dialog()?.querySelector<HTMLInputElement>("input[type='checkbox']");
        await act(async () => void acknowledge?.click());
        expect(footerButtons()[0].disabled).toBe(false);
        await submit();
        expect(credentialsBoxes()).toHaveLength(1);
    });

    it("commits the secret and its codes together, in the one step that stores anything", async () => {
        await startEnrolling();
        await enterCode("123456");

        await act(async () => void dialog()?.querySelector<HTMLInputElement>("input[type='checkbox']")?.click());
        await act(async () => footerButtons()[0].click());
        // No factor is set, so the server asks for the password alone.
        expect(credentialsBoxes()).toHaveLength(1);
        await answerCredentials("the password");

        expect(mocks.withCredentials).toHaveBeenCalledWith("POST", "totp/enable", {
            secret: "JBSWY3DPEHPK3PXP",
            recoveryCodes: [ "aaaa-bbbb", "cccc-dddd" ]
        }, { password: "the password", code: "" });
        expect(mocks.refresh).toHaveBeenCalled();
        expect(mocks.showMessage).toHaveBeenCalledWith("multi_factor_authentication.totp_enroll_enabled");
    });

    it("stays on the codes when the credentials dialog is canceled, to be finished", async () => {
        await startEnrolling();
        await enterCode("123456");
        await act(async () => void dialog()?.querySelector<HTMLInputElement>(
            "input[type='checkbox']")?.click());
        await act(async () => footerButtons()[0].click());
        await act(async () => {
            document.querySelector<HTMLButtonElement>(".credentials-modal .modal-footer button")
                ?.click();
        });

        expect(credentialsBoxes()).toHaveLength(0);
        expect(mocks.withCredentials).not.toHaveBeenCalled();
        expect(dialog()?.querySelector(".totp-recovery-codes")).not.toBeNull();
        expect(footerButtons()[0].disabled).toBe(false);
    });

    it("reports a refused commit rather than claiming TOTP is on", async () => {
        mocks.enrollment.enabled = false;
        await startEnrolling();
        await enterCode("123456");

        await act(async () => void dialog()?.querySelector<HTMLInputElement>("input[type='checkbox']")?.click());
        await act(async () => footerButtons()[0].click());
        await answerCredentials("the password");

        expect(mocks.showError).toHaveBeenCalledWith("multi_factor_authentication.totp_enroll_enable_error");
        expect(mocks.refresh).not.toHaveBeenCalled();
    });
});
