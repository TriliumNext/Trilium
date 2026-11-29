import type {
    KeyringStatusResponse, NotificationChannelView, NotificationForwardingState
} from "@triliumnext/commons";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const backend = vi.hoisted(() => {
    const state = {
        calls: [] as { route: string; body?: unknown }[],
        routes: {} as Record<string, unknown>
    };
    /** Looks a request up in `routes` by its method and URL. A function there can throw. */
    const send = (method: string, url: string, body?: unknown) => {
        const route = `${method} ${url}`;
        state.calls.push({ route, body });
        const answer = route in LOAD_ROUTES ? LOAD_ROUTES[route] : state.routes[route];
        return typeof answer === "function" ? answer() : answer;
    };
    /** The requests that `keyboard_actions.ts` and `options.ts` send as they load. */
    const LOAD_ROUTES: Record<string, unknown> = { "GET keyboard-actions": [], "GET options": {} };
    return { state, send };
});

vi.mock("../../../../services/i18n", () => ({
    t: (key: string, options?: object) => (options ? `${key} ${JSON.stringify(options)}` : key)
}));
vi.mock("../../../../services/server", () => ({
    default: {
        get: async (url: string) => backend.send("GET", url),
        getWithSilentErrors: async (url: string) => backend.send("GET", url),
        post: async (url: string, body?: unknown) => backend.send("POST", url, body),
        postWithSilentErrors: async (url: string, body?: unknown) =>
            backend.send("POST", url, body),
        put: async (url: string, body?: unknown) => backend.send("PUT", url, body),
        patch: async (url: string, body?: unknown) => backend.send("PATCH", url, body),
        remove: async (url: string, _componentId?: string, body?: unknown) =>
            backend.send("DELETE", url, body)
    }
}));
vi.mock("../../../../services/toast", () => ({
    default: { showError: vi.fn(), showMessage: vi.fn() }
}));
// Renders on `document.body` for `portal`, and calls `onHidden` once hidden, as the real one does.
vi.mock("../../../react/Modal", async () => {
    const { createPortal } = await import("preact");
    const { useEffect, useRef } = await import("preact/hooks");
    return {
        default: ({ className, show, portal, footer, onSubmit, onHidden, children }: {
            className?: string;
            show?: boolean;
            portal?: boolean;
            footer?: preact.ComponentChildren;
            onSubmit?: () => void;
            onHidden?: () => void;
            children?: preact.ComponentChildren;
        }) => {
            const wasShown = useRef(false);
            useEffect(() => {
                if (show) {
                    wasShown.current = true;
                } else if (wasShown.current) {
                    wasShown.current = false;
                    onHidden?.();
                }
            }, [ show ]);
            if (!show) {
                return null;
            }
            const dialog = (
                <div className={`modal ${className ?? ""}`}>
                    <form onSubmit={(e) => { e.preventDefault(); onSubmit?.(); }}>
                        <div className="modal-body">{children}</div>
                        <div className="modal-footer">{footer}</div>
                    </form>
                </div>
            );
            return portal ? createPortal(dialog, document.body) : dialog;
        }
    };
});

import {
    makeEmailChannel, makeEmailHost, makeEmailSettings, makeForwarding
} from "../../../../test/notification_channels";
import { renderInto } from "../../../../test/render";
import EmailDialog from "./EmailDialog";

const EMAIL_ROUTE = "notification-channels/e1/email";
const GET_EMAIL = `GET ${EMAIL_ROUTE}`;
const PUT_EMAIL = `PUT ${EMAIL_ROUTE}`;
const CHECK_EMAIL = `POST ${EMAIL_ROUTE}/check`;
const HOST_ROUTE = "GET notification-channels/email-host";
const KEYRING_ROUTE = "GET keyring/status";
const RELAYS = [ { host: "relay.lan", port: 25 }, { host: "::1", port: 2525 } ];
/** The view of a channel whose mail settings are not set. */
const UNSET = makeEmailSettings({
    isSet: false, version: "installation1:0", server: undefined, signIn: undefined,
    message: undefined, changedAt: undefined
});

beforeEach(() => {
    backend.state.calls = [];
    backend.state.routes = {
        [GET_EMAIL]: makeEmailSettings(),
        [PUT_EMAIL]: makeEmailSettings({ version: "installation1:3" }),
        [CHECK_EMAIL]: { code: "ok" },
        [HOST_ROUTE]: makeEmailHost(),
        [KEYRING_ROUTE]: keyringStatus("os")
    };
    Object.defineProperty(window, "isSecureContext", { value: true, configurable: true });
});

afterEach(() => {
    vi.clearAllMocks();
    document.body.innerHTML = "";
});

describe("a new email channel", () => {
    it("is saved with an app password, without a prompt, and checked after the save", async () => {
        const check = gate({ code: "ok" });
        backend.state.routes = {
            ...backend.state.routes,
            "POST notification-channels": {
                channel: makeEmailChannel({ channelId: "n1", isAddressSet: false })
            },
            "GET notification-channels/n1/email": UNSET,
            "PUT notification-channels/n1/email": makeEmailSettings({ version: "installation1:1" }),
            "POST notification-channels/n1/email/check": () => check.promise
        };
        const { dialog, onChanged, onClosed } = await openDialog(undefined);
        expect(bodies(HOST_ROUTE)).toHaveLength(1);
        expect(bodies("GET notification-channels/n1/email")).toHaveLength(0);
        // The host allows the local network, so the dialog offers it before the channel exists.
        expect(checkbox(dialog, "email-allow-private")).not.toBeNull();
        expect(button(dialog, "remove-email-settings")).toBeNull();
        expect(textBox(dialog, "email-password")?.required).toBe(true);

        await choose(select(dialog, "email-preset"), "gmail");
        expect(textBox(dialog, "email-host")?.value).toBe("smtp.gmail.com");
        expect(textBox(dialog, "email-port")?.value).toBe("465");
        await fill(dialog, {
            "email-user": "alerts@example.com",
            "email-password": "abcd efgh ijkl mnop",
            "email-from-address": "alerts@example.com",
            "email-to": "me@example.org"
        });
        await submit(dialog);

        expect(document.querySelectorAll(".credentials-modal")).toHaveLength(0);
        expect(sentRoutes()).toEqual([
            "POST notification-channels", "PUT notification-channels/n1/email",
            "POST notification-channels/n1/email/check"
        ]);
        expect(bodies("POST notification-channels")).toEqual(
            [ { type: "email", title: "notification_channels.email_default_title" } ]);
        expect(bodies("PUT notification-channels/n1/email")).toEqual([ {
            server: { host: "smtp.gmail.com", port: 465, security: "tls" },
            network: { allowPrivate: false, allowLoopback: false },
            signIn: {
                method: "password", user: "alerts@example.com", password: "abcd efgh ijkl mnop"
            },
            message: {
                fromAddress: "alerts@example.com", fromName: "", to: "me@example.org",
                subjectLine: "Trilium Notes"
            },
            expected: "installation1:0"
        } ]);

        // The save is done: the dialog checks the sign-in, with its save button off meanwhile.
        expect(dialog.querySelector(".email-check")?.textContent)
            .toContain("notification_channels.email_checking");
        expect(button(dialog, "save-email")?.disabled).toBe(true);
        await act(async () => check.release());
        await settle();
        const result = dialog.querySelector(".email-check");
        expect(result?.textContent).toContain("notification_channels.email_check_ok");
        expect(result?.querySelector(".email-check-code")?.textContent).toBe("ok");
        expect(result?.querySelector(".email-check-status")).toBeNull();

        expect(dialog.isConnected).toBe(true);
        expect(onClosed).not.toHaveBeenCalled();
        expect(onChanged).toHaveBeenCalled();
        expect(footerButtons(dialog)[0]).toBe("common.close");
        // The fields show what was saved, and no password.
        expect(textBox(dialog, "email-password")?.value).toBe("");
        expect(textBox(dialog, "email-password")?.required).toBe(false);
        expect(dialog.textContent).toContain("notification_channels.email_password_set");
        expect(button(dialog, "remove-email-settings")).not.toBeNull();
    });

    it("says why a new channel has no fields, and saves its title alone", async () => {
        backend.state.routes = {
            ...backend.state.routes,
            [HOST_ROUTE]: refusal("not-forwarding"),
            "POST notification-channels": { channel: makeEmailChannel({ channelId: "n1" }) }
        };
        const { dialog } = await openDialog(undefined);
        expect(dialog.querySelector(".email-load-error")?.textContent)
            .toBe("notification_channels.email_refusals.not-forwarding");
        expect(dialog.querySelector(".email-server")).toBeNull();

        await type(textBox(dialog, "email-title"), "Pager");
        await submit(dialog);
        expect(sentRoutes()).toEqual([ "POST notification-channels" ]);
        expect(bodies("POST notification-channels")).toEqual([ { type: "email", title: "Pager" } ]);
        expect(document.querySelector(".modal.email-dialog")).toBeNull();
    });

    it("fills in the mail server of a provider, with the port of each security", async () => {
        const { dialog } = await openDialog(undefined);
        const preset = () => select(dialog, "email-preset");
        expect(optionsOf(preset())).toEqual([ "custom", "gmail", "microsoft365", "outlook" ]);
        expect(optionsOf(select(dialog, "email-security"))).toEqual([ "tls", "starttls" ]);

        await choose(preset(), "microsoft365");
        expect(serverFields(dialog)).toEqual([ "smtp.office365.com", "587" ]);
        await choose(select(dialog, "email-security"), "tls");
        expect(serverFields(dialog)).toEqual([ "smtp.office365.com", "465" ]);
        await choose(preset(), "custom");
        expect(serverFields(dialog)).toEqual([ "", "465" ]);

        await type(textBox(dialog, "email-host"), "mail.example.com");
        await type(textBox(dialog, "email-port"), "2525");
        await choose(select(dialog, "email-security"), "starttls");
        expect(serverFields(dialog)).toEqual([ "mail.example.com", "2525" ]);
    });
});

describe("an email channel on the forwarding instance", () => {
    it("sends what changed of the message, and closes without a check", async () => {
        const { dialog, onClosed } = await openDialog(makeEmailChannel());
        expect(bodies(GET_EMAIL)).toHaveLength(1);
        expect(button(dialog, "remove-email-settings")).not.toBeNull();
        expect(dialog.textContent).toContain("notification_channels.email_to_changed");

        // A title of spaces alone is no title.
        await type(textBox(dialog, "email-title"), "   ");
        await type(textBox(dialog, "email-subject-line"), "Pager");
        await submit(dialog);
        expect(sentRoutes()).toEqual([]);
        expect(dialog.isConnected).toBe(true);

        await type(textBox(dialog, "email-title"), "Pager");
        await type(textBox(dialog, "email-subject-line"), "Pager");
        await type(textBox(dialog, "email-from-name"), "Trilium");
        await submit(dialog);

        expect(sentRoutes()).toEqual([ "PATCH notification-channels/e1", PUT_EMAIL ]);
        expect(bodies("PATCH notification-channels/e1")).toEqual([ { title: "Pager" } ]);
        expect(bodies(PUT_EMAIL)).toEqual([ {
            message: { fromName: "Trilium", subjectLine: "Pager" }, expected: "installation1:2"
        } ]);
        expect(document.querySelector(".modal.email-dialog")).toBeNull();
        expect(onClosed).toHaveBeenCalled();
    });

    it("asks for the password again for a new recipient, then replaces the entry", async () => {
        const { dialog } = await openDialog(makeEmailChannel());
        expect(textBox(dialog, "email-password")?.required).toBe(false);
        expect(dialog.textContent).not.toContain("notification_channels.email_password_again");

        await type(textBox(dialog, "email-to"), "other@example.net");
        expect(dialog.textContent).toContain("notification_channels.email_password_again");
        expect(dialog.textContent).not.toContain("notification_channels.email_to_changed");
        expect(dialog.textContent).not.toContain("notification_channels.email_password_set");
        expect(textBox(dialog, "email-password")?.required).toBe(true);
        await submit(dialog);
        expect(sentRoutes()).toEqual([]);

        await type(textBox(dialog, "email-password"), "new-app-password");
        await submit(dialog);
        expect(sentRoutes()).toEqual([ PUT_EMAIL, CHECK_EMAIL ]);
        expect(bodies(PUT_EMAIL)).toEqual([ {
            server: { host: "smtp.gmail.com", port: 465, security: "tls" },
            network: { allowPrivate: false, allowLoopback: false },
            signIn: {
                method: "password", user: "alerts@example.com", password: "new-app-password"
            },
            message: {
                fromAddress: "alerts@example.com", fromName: "", to: "other@example.net",
                subjectLine: "Trilium Notes"
            },
            expected: "installation1:2"
        } ]);
    });

    it("shows a refused sign-in with its SMTP status, and a check that it cannot run",
        async () => {
            const answers: unknown[] = [
                { code: "auth", smtpStatus: "535 5.7.8" }, refusal("rate-limit"),
                refusal("keyring-locked")
            ];
            backend.state.routes[CHECK_EMAIL] = () => {
                const answer = answers.shift();
                return typeof answer === "function" ? answer() : answer;
            };
            const { dialog } = await openDialog(makeEmailChannel());
            const saveWithPassword = async (password: string) => {
                await type(textBox(dialog, "email-password"), password);
                await submit(dialog);
                return dialog.querySelector(".email-check");
            };

            const refused = await saveWithPassword("wrong-password");
            expect(bodies(PUT_EMAIL)[0]).toEqual({
                signIn: {
                    method: "password", user: "alerts@example.com", password: "wrong-password"
                },
                expected: "installation1:2"
            });
            expect(refused?.textContent).toContain("notification_channels.outcomes.auth");
            expect(refused?.querySelector(".email-check-code")?.textContent).toBe("auth");
            expect(refused?.querySelector(".email-check-status")?.textContent)
                .toBe("notification_channels.test_status_smtp {\"status\":\"535 5.7.8\"}");

            expect((await saveWithPassword("second"))?.textContent)
                .toBe("notification_channels.email_check_limit");
            expect((await saveWithPassword("third"))?.textContent)
                .toBe("notification_channels.email_refusals.keyring-locked");
        });

    it("checks the sign-in after a change of the local network", async () => {
        const { dialog } = await openDialog(makeEmailChannel());
        await act(async () => checkbox(dialog, "email-allow-private")?.click());
        await act(async () => checkbox(dialog, "email-allow-loopback")?.click());
        await submit(dialog);

        expect(sentRoutes()).toEqual([ PUT_EMAIL, CHECK_EMAIL ]);
        expect(bodies(PUT_EMAIL)).toEqual([ {
            network: { allowPrivate: true, allowLoopback: true }, expected: "installation1:2"
        } ]);
    });

    it("explains a refused save, and reads the settings again when they changed elsewhere",
        async () => {
            const answers = [ refusal("rate-limit"), refusal("stale-revision") ];
            backend.state.routes[PUT_EMAIL] = () => answers.shift()?.();
            backend.state.routes["PATCH notification-channels/e1"] = refusal("rate-limit");
            const { dialog, onChanged } = await openDialog(makeEmailChannel());

            await type(textBox(dialog, "email-title"), "Pager");
            await submit(dialog);
            expect(sentRoutes()).toEqual([ "PATCH notification-channels/e1" ]);
            expect(notice(dialog)).toBe("notification_channels.refusals.rate-limit");
            await type(textBox(dialog, "email-title"), "Email");

            await type(textBox(dialog, "email-subject-line"), "Pager");
            await submit(dialog);
            expect(notice(dialog)).toBe("notification_channels.email_refusals.rate-limit");
            expect(onChanged).toHaveBeenCalled();

            backend.state.routes[GET_EMAIL] = makeEmailSettings({
                version: "installation1:4",
                message: {
                    fromAddress: "alerts@example.com", to: "me@example.org",
                    subjectLine: "Changed elsewhere"
                }
            });
            await submit(dialog);
            expect(notice(dialog)).toBe("notification_channels.refusals.stale-revision");
            expect(bodies(GET_EMAIL)).toHaveLength(2);
            expect(textBox(dialog, "email-subject-line")?.value).toBe("Changed elsewhere");
            expect(dialog.isConnected).toBe(true);
        });

    it("removes the mail settings with the version that it shows", async () => {
        const answers = [ refusal("keyring-locked"), () => UNSET ];
        backend.state.routes[`DELETE ${EMAIL_ROUTE}`] = () => answers.shift()?.();
        const { dialog, onChanged } = await openDialog(makeEmailChannel());

        await act(async () => button(dialog, "remove-email-settings")?.click());
        await settle();
        expect(notice(dialog)).toBe("notification_channels.email_refusals.keyring-locked");
        expect(bodies(GET_EMAIL)).toHaveLength(2);

        await act(async () => button(dialog, "remove-email-settings")?.click());
        await settle();
        expect(bodies(`DELETE ${EMAIL_ROUTE}`)).toEqual(
            [ { expected: "installation1:2" }, { expected: "installation1:2" } ]);
        expect(onChanged).toHaveBeenCalledTimes(1);
        expect(button(dialog, "remove-email-settings")).toBeNull();
        expect(textBox(dialog, "email-host")?.value).toBe("");
        expect(textBox(dialog, "email-password")?.required).toBe(true);
    });

    it("offers no sign-in only where the host names a relay, with a choice among them",
        async () => {
            const noRelay = await openDialog(makeEmailChannel());
            expect(select(noRelay.dialog, "email-method")).toBeNull();
            document.body.innerHTML = "";

            backend.state.routes[GET_EMAIL] = makeEmailSettings({ relays: RELAYS });
            const { dialog } = await openDialog(makeEmailChannel());
            expect(optionsOf(select(dialog, "email-method"))).toEqual([ "password", "none" ]);
            await choose(select(dialog, "email-method"), "none");

            expect(textBox(dialog, "email-host")).toBeNull();
            expect(textBox(dialog, "email-user")).toBeNull();
            expect(checkbox(dialog, "email-allow-private")).toBeNull();
            expect(dialog.querySelector(".email-credential-notes")).toBeNull();
            expect(optionsOf(select(dialog, "email-relay")))
                .toEqual([ "relay.lan:25", "[::1]:2525" ]);
            expect(optionsOf(select(dialog, "email-security")))
                .toEqual([ "tls", "starttls", "none" ]);
            await choose(select(dialog, "email-relay"), "[::1]:2525");
            await choose(select(dialog, "email-security"), "none");
            await submit(dialog);

            expect(bodies(PUT_EMAIL)).toEqual([ {
                server: { host: "::1", port: 2525, security: "none" },
                signIn: { method: "none" },
                message: {
                    fromAddress: "alerts@example.com", fromName: "", to: "me@example.org",
                    subjectLine: "Trilium Notes"
                },
                expected: "installation1:2"
            } ]);
            expect(dialog.querySelector(".email-check")?.textContent)
                .toContain("notification_channels.email_check_ok_relay");
        });

    it("asks for a relay that the host names when the stored one is not", async () => {
        backend.state.routes[GET_EMAIL] = makeEmailSettings({
            relays: RELAYS,
            server: { host: "old-relay.lan", port: 25, security: "none" },
            signIn: { method: "none" }
        });
        const { dialog } = await openDialog(makeEmailChannel());
        const relay = () => select(dialog, "email-relay");
        expect(optionsOf(relay())).toEqual([ "", "relay.lan:25", "[::1]:2525" ]);
        expect(relay()?.required).toBe(true);

        // Back to a password: encryption, and the usual port of its security.
        await choose(select(dialog, "email-method"), "password");
        expect(serverFields(dialog)).toEqual([ "old-relay.lan", "465" ]);
        await choose(select(dialog, "email-method"), "none");
        await choose(relay(), "");
        expect(optionsOf(relay())).toEqual([ "relay.lan:25", "[::1]:2525" ]);
    });

    it("says beside the password who else can read it", async () => {
        backend.state.routes[KEYRING_ROUTE] = keyringStatus("file");
        backend.state.routes[GET_EMAIL] = makeEmailSettings({
            runsBackendScripts: true, isAccepted: true
        });
        Object.defineProperty(window, "isSecureContext", { value: false, configurable: true });
        const exposed = (await openDialog(makeEmailChannel())).dialog;
        const notes = exposed.querySelector(".email-credential-notes");
        expect(notes?.textContent).toContain("notification_channels.email_password_advice");
        expect(notes?.querySelector(".email-key-unprotected")).not.toBeNull();
        expect(notes?.querySelector(".email-backend-scripts")).not.toBeNull();
        expect(exposed.textContent).toContain("notification_channels.email_password_accepted");
        expect(exposed.querySelector(".plain-http-secret-notice")).not.toBeNull();
        document.body.innerHTML = "";

        Object.defineProperty(window, "isSecureContext", { value: true, configurable: true });
        backend.state.routes[GET_EMAIL] = makeEmailSettings();
        for (const status of [ keyringStatus("os"), refusal("internal") ]) {
            backend.state.routes[KEYRING_ROUTE] = status;
            const { dialog } = await openDialog(makeEmailChannel());
            const quiet = dialog.querySelector(".email-credential-notes");
            expect(quiet?.textContent).toBe("notification_channels.email_password_advice");
            expect(dialog.querySelector(".plain-http-secret-notice")).toBeNull();
            document.body.innerHTML = "";
        }
    });

    it("shows a sample of the mail with the subject line", async () => {
        const { dialog } = await openDialog(makeEmailChannel());
        const sample = () => JSON.parse(sampleText(dialog).replace(/^[^{]*/, ""));
        expect(sampleText(dialog)).toMatch(/^notification_channels\.email_sample_text /);
        expect(sample()).toMatchObject({
            subject: "Trilium Notes - notification_channels.email_sample_title",
            title: "notification_channels.email_sample_title",
            description: "notification_channels.email_sample_description"
        });
        expect(sample().date).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2} \(UTC[+-]\d{2}:\d{2}\)$/);

        await type(textBox(dialog, "email-subject-line"), " Pager ");
        expect(sample().subject).toBe("Pager - notification_channels.email_sample_title");
        await type(textBox(dialog, "email-subject-line"), " ");
        expect(sample().subject).toBe("Trilium Notes - notification_channels.email_sample_title");
    });

    it("shows the title alone while the keyring is locked, and saves only the title",
        async () => {
            const channel = makeEmailChannel({ state: "enabled", activationId: "a1" });
            for (const opening of [
                () => openDialog(channel, { isKeyringLocked: true }),
                () => {
                    backend.state.routes[GET_EMAIL] = refusal("keyring-locked");
                    return openDialog(channel);
                }
            ]) {
                backend.state.calls = [];
                const { dialog } = await opening();
                expect(dialog.querySelector(".email-load-error")?.textContent)
                    .toBe("notification_channels.email_refusals.keyring-locked");
                expect(dialog.querySelector(".email-server")).toBeNull();
                expect(dialog.querySelector(".notification-channel-settings")).toBeNull();

                await type(textBox(dialog, "email-title"), "Pager");
                await submit(dialog);
                expect(sentRoutes()).toEqual([ "PATCH notification-channels/e1" ]);
            }
            expect(bodies(HOST_ROUTE)).toHaveLength(0);
        });

    it("says why the settings cannot be read, and keeps the settings of the channel",
        async () => {
            backend.state.routes[GET_EMAIL] = refusal("internal");
            const { dialog } = await openDialog(makeEmailChannel({
                state: "enabled", activationId: "a1"
            }));
            expect(dialog.querySelector(".email-load-error")?.textContent)
                .toBe("notification_channels.refusals.internal");
            expect(dialog.querySelector(".email-server")).toBeNull();
            expect(dialog.querySelector(".notification-channel-settings")).not.toBeNull();
        });
});

describe("an email channel on another instance", () => {
    it("says where the settings are kept, reads none of them, and saves its settings",
        async () => {
            Object.defineProperty(window, "isSecureContext", { value: false, configurable: true });
            for (const isAddressSet of [ true, false ]) {
                const { dialog } = await openDialog(makeEmailChannel({ isAddressSet }), {
                    isForwardingInstance: false
                });
                expect(dialog.querySelector(".email-elsewhere")?.textContent).toContain(isAddressSet
                    ? "notification_channels.email_set_elsewhere"
                    : "notification_channels.email_unset_elsewhere");
                expect(dialog.querySelector(".plain-http-secret-notice")).toBeNull();
                document.body.innerHTML = "";
            }
            expect(backend.state.calls.filter(({ route }) => /email|keyring/.test(route)))
                .toEqual([]);

            const { dialog } = await openDialog(makeEmailChannel({
                state: "enabled", activationId: "a1"
            }), { isForwardingInstance: false });
            await choose(select(dialog, "notification-channel-protected-notes"), "public");
            await submit(dialog);
            expect(sentRoutes()).toEqual([ "PATCH notification-channels/e1/settings" ]);
            expect(bodies("PATCH notification-channels/e1/settings")).toEqual([ {
                expected: { activationId: "a1", recordIds: [] }, protectedNotes: "public"
            } ]);
        });

    it("closes with its cancel button", async () => {
        const { dialog, onClosed } = await openDialog(makeEmailChannel(), {
            isForwardingInstance: false
        });
        expect(footerButtons(dialog)[0]).toBe("common.cancel");
        await act(async () => dialog.querySelector<HTMLButtonElement>(
            ".modal-footer button:not([name])")?.click());
        await settle();
        expect(onClosed).toHaveBeenCalled();
        expect(sentRoutes()).toEqual([]);
    });
});

/** Opens the dialog and returns its element, which `portal` puts on `document.body`. */
async function openDialog(
    channel: NotificationChannelView | undefined,
    forwarding: Partial<NotificationForwardingState> = {}
) {
    const onChanged = vi.fn();
    const onClosed = vi.fn();
    let container: HTMLElement | undefined;
    await act(async () => {
        container = renderInto(
            <EmailDialog
                channel={channel}
                forwarding={makeForwarding(forwarding)}
                onChanged={onChanged}
                onClosed={onClosed}
            />
        );
    });
    await settle();
    const dialog = document.querySelector<HTMLElement>(".modal.email-dialog");
    if (!container || !dialog || container.contains(dialog)) {
        throw new Error("The dialog was not rendered on the body");
    }
    return { dialog, onChanged, onClosed };
}

async function settle() {
    for (let round = 0; round < 3; round++) {
        await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    }
}

/** A promise that a test resolves with `release()`, for a request that is held back. */
function gate<T>(value: T) {
    let release = () => undefined as void;
    const promise = new Promise<T>((resolve) => {
        release = () => resolve(value);
    });
    return { promise, release: () => release() };
}

/** A route that refuses with a code: the server mock throws the JSON body of the refusal. */
function refusal(code: string) {
    return () => {
        throw JSON.stringify({ code });
    };
}

function keyringStatus(protector: "file" | "os"): KeyringStatusResponse {
    return {
        status: { state: "unlocked", store: "sealed-table", protector, installation: "i1" },
        itemCount: 1,
        authority: "native"
    };
}

/** The routes that changed something, in the order they were sent. */
function sentRoutes() {
    return backend.state.calls.map(({ route }) => route)
        .filter((route) => !route.startsWith("GET"));
}

function bodies(route: string) {
    return backend.state.calls.filter((call) => call.route === route).map(({ body }) => body);
}

function button(container: HTMLElement, name: string) {
    return container.querySelector<HTMLButtonElement>(`button[name="${name}"]`);
}

function footerButtons(container: HTMLElement) {
    return [ ...container.querySelectorAll(".modal-footer button") ].map(
        (footerButton) => footerButton.textContent?.trim());
}

function textBox(container: HTMLElement, name: string) {
    return container.querySelector<HTMLInputElement>(`input[id^="${name}-unique-"]`);
}

function select(container: HTMLElement, name: string) {
    return container.querySelector<HTMLSelectElement>(`select[id^="${name}-unique-"]`);
}

function checkbox(container: HTMLElement, name: string) {
    return container.querySelector<HTMLInputElement>(`input[type="checkbox"][id^="${name}-"]`);
}

function optionsOf(field: HTMLSelectElement | null) {
    return [ ...field?.options ?? [] ].map(({ value }) => value);
}

/** The host and the port of the mail server, as the fields show them. */
function serverFields(container: HTMLElement) {
    return [ textBox(container, "email-host")?.value, textBox(container, "email-port")?.value ];
}

function sampleText(container: HTMLElement) {
    return container.querySelector(".email-sample-text")?.textContent ?? "";
}

function notice(container: HTMLElement) {
    return [ ...container.querySelectorAll(".modal-body > .admonition.caution") ]
        .map(({ textContent }) => textContent).at(-1);
}

async function type(field: HTMLInputElement | null, value: string) {
    if (!field) {
        throw new Error("No field");
    }
    await act(async () => {
        field.value = value;
        field.dispatchEvent(new Event("input", { bubbles: true }));
    });
}

/** Types into each field by the name of its section. */
async function fill(container: HTMLElement, values: Record<string, string>) {
    for (const [ name, value ] of Object.entries(values)) {
        await type(textBox(container, name), value);
    }
}

async function choose(field: HTMLSelectElement | null, value: string) {
    if (!field) {
        throw new Error("No select");
    }
    await act(async () => {
        field.value = value;
        field.dispatchEvent(new Event("change", { bubbles: true }));
    });
}

async function submit(container: HTMLElement) {
    await act(async () => container.querySelector("form")?.requestSubmit());
    await settle();
}
