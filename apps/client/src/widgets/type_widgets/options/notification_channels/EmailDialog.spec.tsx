import type {
    KeyringStatusResponse, NotificationChannelView, NotificationForwardingState
} from "@triliumnext/commons";
import { render } from "preact";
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
// The help button names its page in `data-help-page`.
vi.mock("../../../react/Modal", async () => {
    const { createPortal } = await import("preact");
    const { useEffect, useRef } = await import("preact/hooks");
    return {
        default: ({ className, show, portal, helpPageId, footer, onSubmit, onHidden, children }: {
            className?: string;
            show?: boolean;
            portal?: boolean;
            helpPageId?: string;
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
                    {helpPageId && (
                        <button type="button" className="help-button" data-help-page={helpPageId} />
                    )}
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
    makeDeviceSignIn, makeEmailChannel, makeEmailHost, makeEmailSettings, makeForwarding,
    makeOAuthEmailSettings
} from "../../../../test/notification_channels";
import { renderInto } from "../../../../test/render";
import EmailDialog from "./EmailDialog";

const EMAIL_ROUTE = "notification-channels/e1/email";
const GET_EMAIL = `GET ${EMAIL_ROUTE}`;
const PUT_EMAIL = `PUT ${EMAIL_ROUTE}`;
const CHECK_EMAIL = `POST ${EMAIL_ROUTE}/check`;
const HOST_ROUTE = "GET notification-channels/email-host";
const KEYRING_ROUTE = "GET keyring/status";
const GET_SIGN_IN = `GET ${EMAIL_ROUTE}/oauth`;
const START_SIGN_IN = `POST ${EMAIL_ROUTE}/oauth`;
const CANCEL_SIGN_IN = `DELETE ${EMAIL_ROUTE}/oauth/pending`;
const SIGN_OUT = `DELETE ${EMAIL_ROUTE}/oauth`;
const SIGNED_IN_AT = "2026-11-29 10:00:00.000Z";
const BROWSER_SIGN_IN = { status: "pending", flow: "loopback", isChecking: false };
const AUTHORIZATION_URL = "https://accounts.google.com/o/oauth2/v2/auth?state=s1";
const REDIRECT_SIGN_IN = {
    status: "pending", flow: "redirect", isChecking: false, authorizationUrl: AUTHORIZATION_URL
};
/** An OAuth channel at Google that is not signed in. */
const SIGNED_OUT = makeOAuthEmailSettings({ isSignedIn: false, signedInAt: undefined },
    { isAccepted: false });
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
        expect(toggle(dialog, "email-allow-private")?.closest(".tn-card-section-nested"))
            .toBeInstanceOf(HTMLElement);
        expect(button(dialog, "remove-email-settings")).toBeNull();
        expect(textBox(dialog, "email-password")?.required).toBe(true);

        await choose(select(dialog, "email-preset"), "gmail");
        expect(textBox(dialog, "email-host")?.value).toBe("smtp.gmail.com");
        expect(textBox(dialog, "email-port")?.value).toBe("465");
        const fromAddress = () => textBox(dialog, "email-from-address");
        expect([ fromAddress()?.placeholder, fromAddress()?.required ]).toEqual([ "", true ]);
        await fill(dialog, {
            "email-user": "alerts@example.com",
            "email-password": "abcd efgh ijkl mnop",
            "email-to": "me@example.org"
        });
        // The user name is an email address, which an empty sender address takes.
        expect([ fromAddress()?.placeholder, fromAddress()?.required ])
            .toEqual([ "alerts@example.com", false ]);
        expect(textBox(dialog, "email-to")?.placeholder).toBe("alerts@example.com");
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
        // The check and its result are at the top of the dialog, in a sticky admonition.
        const bar = () => dialog.querySelector(".modal-body")?.firstElementChild;
        expect(bar()?.matches(".sticky-admonition")).toBe(true);
        expect(bar()?.querySelector(".email-check")?.textContent)
            .toContain("notification_channels.email_checking");
        expect(button(dialog, "save-email")?.disabled).toBe(true);
        await act(async () => check.release());
        await settle();
        const result = bar()?.querySelector(".email-check");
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
        expect(segmentsOf(dialog, "email-security")).toEqual([ "tls", "starttls" ]);

        await choose(preset(), "microsoft365");
        expect(serverFields(dialog)).toEqual([ "smtp.office365.com", "587" ]);
        expect(pressedSegment(dialog, "email-security")).toBe("starttls");
        await press(dialog, "email-security", "tls");
        expect(serverFields(dialog)).toEqual([ "smtp.office365.com", "465" ]);
        expect(pressedSegment(dialog, "email-security")).toBe("tls");
        await choose(preset(), "custom");
        expect(serverFields(dialog)).toEqual([ "", "465" ]);

        await type(textBox(dialog, "email-host"), "mail.example.com");
        await type(textBox(dialog, "email-port"), "2525");
        await press(dialog, "email-security", "starttls");
        expect(serverFields(dialog)).toEqual([ "mail.example.com", "2525" ]);
    });

    it("opens the User Guide page of email channels from its help button", async () => {
        const { dialog } = await openDialog(undefined);
        const help = dialog.querySelector<HTMLElement>(".help-button");
        expect(help).not.toBeNull();
        expect(help?.dataset.helpPage).toBe("gzVTUaahZ8bL");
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
        await act(async () => toggle(dialog, "email-allow-private")?.click());
        await act(async () => toggle(dialog, "email-allow-loopback")?.click());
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
        expect(textBox(dialog, "email-password")?.required).toBe(false);
        expect(dialog.textContent).not.toContain("notification_channels.email_password_set");
    });

    it("saves the title and the settings of a channel without mail settings alone",
        async () => {
            backend.state.routes[GET_EMAIL] = UNSET;
            const { dialog, onClosed } = await openDialog(makeEmailChannel({
                isAddressSet: false, state: "enabled", activationId: "a1"
            }));
            const required = () => [
                "email-host", "email-user", "email-password", "email-from-address", "email-to"
            ].map((name) => textBox(dialog, name)?.required);
            expect(required()).toEqual([ false, false, false, false, false ]);

            // Once a field is filled in, every field is required until it is empty again.
            await type(textBox(dialog, "email-host"), "smtp.example.com");
            expect(required()).toEqual([ true, true, true, true, true ]);
            await type(textBox(dialog, "email-host"), "");
            expect(required()).toEqual([ false, false, false, false, false ]);

            await type(textBox(dialog, "email-title"), "Pager");
            await choose(select(dialog, "notification-channel-protected-notes"), "public");
            await submit(dialog);
            expect(sentRoutes()).toEqual([
                "PATCH notification-channels/e1", "PATCH notification-channels/e1/settings"
            ]);
            expect(bodies("PATCH notification-channels/e1")).toEqual([ { title: "Pager" } ]);
            expect(onClosed).toHaveBeenCalled();
        });

    it("offers no sign-in only where the host names a relay, with a choice among them",
        async () => {
            const noRelay = await openDialog(makeEmailChannel());
            expect(segmentsOf(noRelay.dialog, "email-method")).toEqual([ "password", "oauth2" ]);
            document.body.innerHTML = "";

            backend.state.routes[GET_EMAIL] = makeEmailSettings({ relays: RELAYS });
            const { dialog } = await openDialog(makeEmailChannel());
            expect(segmentsOf(dialog, "email-method")).toEqual([ "password", "oauth2", "none" ]);
            expect(pressedSegment(dialog, "email-method")).toBe("password");
            await press(dialog, "email-method", "none");
            expect(pressedSegment(dialog, "email-method")).toBe("none");

            expect(textBox(dialog, "email-host")).toBeNull();
            expect(textBox(dialog, "email-user")).toBeNull();
            expect(toggle(dialog, "email-allow-private")).toBeNull();
            expect(dialog.querySelector(".email-credential-notes")).toBeNull();
            expect(optionsOf(select(dialog, "email-relay")))
                .toEqual([ "relay.lan:25", "[::1]:2525" ]);
            expect(segmentsOf(dialog, "email-security")).toEqual([ "tls", "starttls", "none" ]);
            await choose(select(dialog, "email-relay"), "[::1]:2525");
            await press(dialog, "email-security", "none");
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
        await press(dialog, "email-method", "password");
        expect(serverFields(dialog)).toEqual([ "old-relay.lan", "465" ]);
        await press(dialog, "email-method", "none");
        await choose(relay(), "");
        expect(optionsOf(relay())).toEqual([ "relay.lan:25", "[::1]:2525" ]);
    });

    it("says after the sign-in card who else can read the password", async () => {
        backend.state.routes[KEYRING_ROUTE] = keyringStatus("file");
        backend.state.routes[GET_EMAIL] = makeEmailSettings({
            runsBackendScripts: true, isAccepted: true
        });
        Object.defineProperty(window, "isSecureContext", { value: false, configurable: true });
        const exposed = (await openDialog(makeEmailChannel())).dialog;
        const notes = exposed.querySelector(".email-credential-notes");
        expect(notes?.closest(".tn-card")).toBeNull();
        expect(notes?.previousElementSibling?.matches(".tn-card.email-sign-in")).toBe(true);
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

describe("an email channel with OAuth 2.0", () => {
    beforeEach(() => {
        // Each spec advances the two-second reads of a sign-in in progress with `nextPoll()`.
        vi.useFakeTimers({ toFake: [ "setTimeout", "clearTimeout" ] });
        backend.state.routes[GET_EMAIL] = makeOAuthEmailSettings();
        backend.state.routes[GET_SIGN_IN] = { status: "signed-in", signedInAt: SIGNED_IN_AT };
    });

    afterEach(() => {
        vi.useRealTimers();
        delete (window as { electronApi?: unknown }).electronApi;
    });

    it("offers the mail servers of the provider alone, and saves without a check", async () => {
        backend.state.routes = {
            ...backend.state.routes,
            "POST notification-channels": {
                channel: makeEmailChannel({ channelId: "n1", isAddressSet: false })
            },
            "GET notification-channels/n1/email": UNSET,
            "PUT notification-channels/n1/email": makeOAuthEmailSettings({
                provider: "microsoft", isSignedIn: false, hasClientSecret: false
            }, { version: "installation1:1" }),
            "GET notification-channels/n1/email/oauth": { status: "none" }
        };
        const { dialog, onClosed } = await openDialog(undefined);
        await press(dialog, "email-method", "oauth2");

        for (const name of [ "email-host", "email-port", "email-password" ]) {
            expect(textBox(dialog, name), name).toBeNull();
        }
        expect(select(dialog, "email-preset")).toBeNull();
        expect(dialog.querySelector(".email-security")).toBeNull();
        expect(toggle(dialog, "email-allow-private")).toBeNull();
        expect(optionsOf(select(dialog, "email-provider"))).toEqual([ "google", "microsoft" ]);
        expect(optionsOf(select(dialog, "email-oauth-server")))
            .toEqual([ "smtp.gmail.com:465", "smtp.gmail.com:587" ]);
        expect(textBox(dialog, "email-tenant")).toBeNull();
        expect(textBox(dialog, "email-client-secret")?.type).toBe("password");
        expect(dialog.textContent).toContain(
            "notification_channels.email_client_secret_description");

        await choose(select(dialog, "email-provider"), "microsoft");
        expect(optionsOf(select(dialog, "email-oauth-server")))
            .toEqual([ "smtp.office365.com:587", "smtp-mail.outlook.com:587" ]);
        expect(select(dialog, "email-oauth-server")?.options[1].textContent).toBe(
            "notification_channels.email_oauth_server_choice {\"server\":"
            + "\"smtp-mail.outlook.com:587\",\"security\":"
            + "\"notification_channels.email_securities.starttls\"}");
        await choose(select(dialog, "email-oauth-server"), "smtp-mail.outlook.com:587");
        await fill(dialog, {
            "email-user": "alerts@outlook.com",
            "email-client-id": "app-1",
            "email-tenant": "consumers",
            "email-from-address": "alerts@outlook.com",
            "email-to": "me@example.org"
        });
        // Nothing is stored yet, so there is nothing to sign in with.
        expect(signInState(dialog)).toBe("notification_channels.email_sign_in_save_first");
        expect(button(dialog, "start-email-sign-in")).toBeNull();
        await submit(dialog);

        expect(sentRoutes()).toEqual([
            "POST notification-channels", "PUT notification-channels/n1/email"
        ]);
        expect(bodies("PUT notification-channels/n1/email")).toEqual([ {
            server: { host: "smtp-mail.outlook.com", port: 587, security: "starttls" },
            signIn: {
                method: "oauth2", provider: "microsoft", user: "alerts@outlook.com",
                clientId: "app-1", tenant: "consumers"
            },
            message: {
                fromAddress: "alerts@outlook.com", fromName: "", to: "me@example.org",
                subjectLine: "Trilium Notes"
            },
            expected: "installation1:0"
        } ]);
        // The dialog stays open for the sign-in.
        expect(dialog.isConnected).toBe(true);
        expect(onClosed).not.toHaveBeenCalled();
        expect(footerButtons(dialog)[0]).toBe("common.close");
        expect(bodies("GET notification-channels/n1/email/oauth")).toHaveLength(1);
        expect(signInState(dialog)).toContain("notification_channels.not_signed_in");
        expect(button(dialog, "start-email-sign-in")?.disabled).toBe(false);
        expect(button(dialog, "sign-out-email")).toBeNull();
    });

    it("signs in on the desktop through the browser, and follows the sign-in to its end",
        async () => {
            (window as { electronApi?: unknown }).electronApi = {};
            const refreshed = gate(makeOAuthEmailSettings());
            backend.state.routes[GET_EMAIL] = answersInTurn(SIGNED_OUT, () => refreshed.promise);
            backend.state.routes[GET_SIGN_IN] = answersInTurn(
                { status: "none" },
                { ...BROWSER_SIGN_IN, isChecking: true },
                { status: "signed-in", signedInAt: "2026-11-29 11:00:00.000Z" });
            backend.state.routes[START_SIGN_IN] = BROWSER_SIGN_IN;
            const { dialog, onChanged } = await openDialog(makeEmailChannel());
            expect(dialog.querySelector(".email-oauth-registration")?.textContent)
                .toBe("notification_channels.email_oauth_google_desktop");
            expect(signInState(dialog)).toContain("notification_channels.not_signed_in");
            expect(button(dialog, "sign-out-email")).toBeNull();

            await act(async () => button(dialog, "start-email-sign-in")?.click());
            await settle();
            expect(bodies(START_SIGN_IN)).toEqual([ { path: "" } ]);
            expect(signInState(dialog)).toContain("notification_channels.email_sign_in_browser");
            expect(button(dialog, "start-email-sign-in")).toBeNull();
            expect(button(dialog, "cancel-email-sign-in")).not.toBeNull();

            await nextPoll();
            expect(signInState(dialog)).toContain("notification_channels.email_sign_in_checking");

            await nextPoll();
            expect(onChanged).toHaveBeenCalledTimes(1);
            // The state is signed in before the view is read again.
            expect(signInState(dialog)).toContain(
                "notification_channels.email_signed_in {\"time\":");
            expect(button(dialog, "sign-out-email")).not.toBeNull();
            await act(async () => refreshed.release());
            await settle();
            expect(bodies(GET_EMAIL)).toHaveLength(2);
            expect(signInState(dialog)).toContain("notification_channels.email_signed_in");

            // No read follows a sign-in that ended.
            await nextPoll();
            expect(bodies(GET_SIGN_IN)).toHaveLength(3);
        });

    it("shows a device code on a server, and the failure of the sign-in", async () => {
        backend.state.routes[GET_EMAIL] = makeOAuthEmailSettings(
            { provider: "microsoft", isSignedIn: false, hasClientSecret: false },
            { server: { host: "smtp.office365.com", port: 587, security: "starttls" } });
        backend.state.routes[GET_SIGN_IN] = answersInTurn(
            { status: "none" },
            refusal("internal"),
            { status: "failed", failure: "account", smtpStatus: "535 5.7.139" });
        backend.state.routes[START_SIGN_IN] = makeDeviceSignIn();
        const { dialog } = await openDialog(makeEmailChannel());
        expect(dialog.querySelector(".email-oauth-registration")?.textContent)
            .toBe("notification_channels.email_oauth_public_client");
        expect(textBox(dialog, "email-tenant")?.placeholder).toBe("common");

        await act(async () => button(dialog, "start-email-sign-in")?.click());
        await settle();
        const link = dialog.querySelector<HTMLAnchorElement>("a.email-device-address");
        expect(link?.href).toBe("https://microsoft.com/devicelogin");
        expect(link?.target).toBe("_blank");
        expect(link?.rel).toBe("noopener noreferrer");
        expect(dialog.querySelector(".email-device-code")?.textContent).toBe("ABCD-EFGH");
        expect(dialog.querySelector(".email-device-expiry")?.textContent)
            .toContain("notification_channels.email_device_expires");

        // A read that fails is tried again.
        await nextPoll();
        expect(dialog.querySelector(".email-device-code")).not.toBeNull();
        await nextPoll();
        const failure = dialog.querySelector(".email-sign-in-failure");
        expect(failure?.textContent).toContain(
            "notification_channels.email_sign_in_failures.account");
        expect(failure?.querySelector(".email-sign-in-smtp-status")?.textContent)
            .toBe("notification_channels.test_status_smtp {\"status\":\"535 5.7.139\"}");
        expect(button(dialog, "start-email-sign-in")?.disabled).toBe(false);
        await nextPoll();
        expect(bodies(GET_SIGN_IN)).toHaveLength(3);
    });

    it("shows an address of the provider that is not https as text alone", async () => {
        backend.state.routes[GET_SIGN_IN] = makeDeviceSignIn({
            verificationUri: "javascript:alert(1)"
        });
        const { dialog } = await openDialog(makeEmailChannel());
        expect(dialog.querySelector("a.email-device-address")).toBeNull();
        expect(dialog.querySelector(".email-device-address")?.textContent)
            .toBe("javascript:alert(1)");
    });

    it("signs in by redirect on a server under a path: names the address to register, opens "
        + "the provider in a new tab, and follows the sign-in to its end", async () => {
        const open = vi.spyOn(window, "open").mockReturnValue(null);
        const page = location.href;
        setPageUrl("https://notes.example.com/trilium/#root/abc");
        try {
            backend.state.routes[GET_EMAIL] = answersInTurn(SIGNED_OUT, makeOAuthEmailSettings());
            backend.state.routes[GET_SIGN_IN] = answersInTurn(
                { status: "none" },
                REDIRECT_SIGN_IN,
                { status: "signed-in", signedInAt: "2026-11-29 11:00:00.000Z" });
            backend.state.routes[START_SIGN_IN] = REDIRECT_SIGN_IN;
            const { dialog, onChanged } = await openDialog(makeEmailChannel());
            expect(dialog.querySelector(".email-oauth-registration")?.textContent).toBe(
                "notification_channels.email_oauth_register_redirect {\"address\":\"https://"
                + "notes.example.com/trilium/api/notification-channels/oauth/callback\"}");

            await act(async () => button(dialog, "start-email-sign-in")?.click());
            await settle();
            expect(bodies(START_SIGN_IN)).toEqual([ { path: "/trilium" } ]);
            expect(open).toHaveBeenCalledWith(AUTHORIZATION_URL, "_blank", "noopener,noreferrer");
            expect(signInState(dialog)).toContain("notification_channels.email_sign_in_redirect");
            const link = dialog.querySelector<HTMLAnchorElement>("a.email-redirect-link");
            expect(link?.href).toBe(AUTHORIZATION_URL);
            expect(link?.target).toBe("_blank");
            expect(link?.rel).toBe("noopener noreferrer");
            expect(link?.textContent).toBe("notification_channels.email_sign_in_open_page");
            expect(button(dialog, "cancel-email-sign-in")).not.toBeNull();

            await nextPoll();
            expect(dialog.querySelector("a.email-redirect-link")).not.toBeNull();
            await nextPoll();
            expect(onChanged).toHaveBeenCalledTimes(1);
            expect(signInState(dialog)).toContain("notification_channels.email_signed_in");
            expect(open).toHaveBeenCalledTimes(1);
        } finally {
            setPageUrl(page);
        }
    });

    it("opens no provider's page that is not https, or for a start that failed", async () => {
        const open = vi.spyOn(window, "open").mockReturnValue(null);
        const unsafe = { ...REDIRECT_SIGN_IN, authorizationUrl: "javascript:alert(1)" };
        backend.state.routes[GET_EMAIL] = SIGNED_OUT;
        backend.state.routes[GET_SIGN_IN] = { status: "none" };
        backend.state.routes[START_SIGN_IN] = answersInTurn(
            { status: "failed", failure: "network" }, unsafe);
        const { dialog } = await openDialog(makeEmailChannel());
        await act(async () => button(dialog, "start-email-sign-in")?.click());
        await settle();
        expect(dialog.querySelector(".email-sign-in-failure")?.textContent)
            .toBe("notification_channels.email_sign_in_failures.network");

        await act(async () => button(dialog, "start-email-sign-in")?.click());
        await settle();
        expect(signInState(dialog)).toContain("notification_channels.email_sign_in_redirect");
        expect(dialog.querySelector(".email-redirect-link")).toBeNull();
        expect(open).not.toHaveBeenCalled();
    });

    it("signs out, cancels a sign-in, and explains a refused request", async () => {
        backend.state.routes[START_SIGN_IN] = answersInTurn(refusal("rate-limit"),
            BROWSER_SIGN_IN);
        backend.state.routes[CANCEL_SIGN_IN] = answersInTurn(refusal("not-found"),
            { status: "none" });
        backend.state.routes[SIGN_OUT] = SIGNED_OUT;
        const { dialog, onChanged } = await openDialog(makeEmailChannel());
        expect(signInState(dialog)).toContain("notification_channels.email_signed_in");

        await act(async () => button(dialog, "sign-out-email")?.click());
        await settle();
        expect(bodies(SIGN_OUT)).toEqual([ undefined ]);
        expect(onChanged).toHaveBeenCalledTimes(1);
        expect(signInState(dialog)).toContain("notification_channels.not_signed_in");
        expect(button(dialog, "sign-out-email")).toBeNull();

        await act(async () => button(dialog, "start-email-sign-in")?.click());
        await settle();
        expect(notice(dialog)).toBe("notification_channels.email_refusals.rate-limit");
        await act(async () => button(dialog, "start-email-sign-in")?.click());
        await settle();
        expect(notice(dialog)).toBeUndefined();
        expect(button(dialog, "cancel-email-sign-in")).not.toBeNull();

        await act(async () => button(dialog, "cancel-email-sign-in")?.click());
        await settle();
        expect(notice(dialog)).toBe("notification_channels.refusals.not-found");
        await act(async () => button(dialog, "cancel-email-sign-in")?.click());
        await settle();
        expect(signInState(dialog)).toContain("notification_channels.not_signed_in");
        // The sign-in sends no change of the settings.
        expect(sentRoutes()).toEqual([
            SIGN_OUT, START_SIGN_IN, START_SIGN_IN, CANCEL_SIGN_IN, CANCEL_SIGN_IN
        ]);
    });

    it("asks to save before a sign-in, and for a new sign-in after a replacement", async () => {
        const { dialog } = await openDialog(makeEmailChannel());
        expect(dialog.textContent).toContain("notification_channels.email_client_secret_set");
        expect(dialog.querySelector(".email-sign-in-again")).toBeNull();

        await type(textBox(dialog, "email-client-secret"), "new secret");
        expect(signInState(dialog)).toContain("notification_channels.email_sign_in_save_first");
        expect(button(dialog, "start-email-sign-in")?.disabled).toBe(true);
        expect(button(dialog, "sign-out-email")).toBeNull();
        await type(textBox(dialog, "email-client-secret"), "");

        await type(textBox(dialog, "email-to"), "other@example.net");
        expect(dialog.querySelector(".email-sign-in-again")?.textContent)
            .toBe("notification_channels.email_oauth_secret_again");
        expect(dialog.textContent).not.toContain("notification_channels.email_client_secret_set");
        expect(button(dialog, "start-email-sign-in")?.disabled).toBe(true);
        document.body.innerHTML = "";

        backend.state.routes[GET_EMAIL] = makeOAuthEmailSettings({ hasClientSecret: false });
        backend.state.routes[PUT_EMAIL] = SIGNED_OUT;
        const other = (await openDialog(makeEmailChannel())).dialog;
        await type(textBox(other, "email-client-id"), "client-2");
        expect(other.querySelector(".email-sign-in-again")?.textContent)
            .toBe("notification_channels.email_oauth_sign_in_again");
        await submit(other);
        expect(sentRoutes()).toEqual([ PUT_EMAIL ]);
        expect(bodies(PUT_EMAIL)).toEqual([ {
            server: { host: "smtp.gmail.com", port: 465, security: "tls" },
            signIn: {
                method: "oauth2", provider: "google", user: "alerts@example.com",
                clientId: "client-2"
            },
            message: {
                fromAddress: "alerts@example.com", fromName: "", to: "me@example.org",
                subjectLine: "Trilium Notes"
            },
            expected: "installation1:2"
        } ]);
        expect(other.isConnected).toBe(true);
    });

    it("says after the sign-in card what a Google token opens and who else can read it",
        async () => {
            backend.state.routes[KEYRING_ROUTE] = keyringStatus("file");
            backend.state.routes[GET_EMAIL] = makeOAuthEmailSettings({}, {
                runsBackendScripts: true
            });
            Object.defineProperty(window, "isSecureContext", { value: false, configurable: true });
            const google = (await openDialog(makeEmailChannel())).dialog;
            const notes = google.querySelector(".email-credential-notes");
            expect(notes?.previousElementSibling?.matches(".tn-card.email-sign-in")).toBe(true);
            expect([ ...notes?.querySelectorAll("p") ?? [] ].map(({ className }) => className))
                .toEqual([
                    "email-oauth-google", "email-key-unprotected", "email-backend-scripts"
                ]);
            expect(notes?.textContent)
                .toContain("notification_channels.email_oauth_key_unprotected");
            expect(google.querySelector(".plain-http-secret-notice")).not.toBeNull();
            // On a server, Google redirects to the callback of the server.
            expect(google.querySelector(".email-oauth-registration")?.textContent).toBe(
                "notification_channels.email_oauth_register_redirect {\"address\":"
                + `"${location.origin}/api/notification-channels/oauth/callback"}`);
            document.body.innerHTML = "";

            (window as { electronApi?: unknown }).electronApi = {};
            backend.state.routes[KEYRING_ROUTE] = keyringStatus("os");
            backend.state.routes[GET_EMAIL] = makeOAuthEmailSettings({ provider: "microsoft" },
                { server: { host: "smtp.office365.com", port: 587, security: "starttls" } });
            const microsoft = (await openDialog(makeEmailChannel())).dialog;
            expect(microsoft.querySelector(".email-credential-notes")).toBeNull();
            expect(microsoft.querySelector(".email-oauth-registration")?.textContent).toBe(
                "notification_channels.email_oauth_register_loopback "
                + "{\"address\":\"http://localhost\"}");
        });

    it("shows a refused sign-in, a failure kept from before, and a state it cannot read",
        async () => {
            backend.state.routes[GET_EMAIL] = makeOAuthEmailSettings(
                { isSignedIn: false, isRefused: true });
            backend.state.routes[GET_SIGN_IN] = { status: "none" };
            const refused = (await openDialog(makeEmailChannel())).dialog;
            expect(signInState(refused)).toContain("notification_channels.email_sign_in_refused");
            document.body.innerHTML = "";

            backend.state.routes[GET_SIGN_IN] = { status: "failed", failure: "unverified" };
            const failed = (await openDialog(makeEmailChannel())).dialog;
            expect(failed.querySelector(".email-sign-in-failure")?.textContent)
                .toBe("notification_channels.email_sign_in_failures.unverified");
            expect(failed.querySelector(".email-sign-in-smtp-status")).toBeNull();
            document.body.innerHTML = "";

            backend.state.routes[GET_EMAIL] = makeOAuthEmailSettings();
            backend.state.routes[GET_SIGN_IN] = refusal("internal");
            const unread = (await openDialog(makeEmailChannel())).dialog;
            expect(signInState(unread)).toContain("notification_channels.email_signed_in");
            expect(unread.querySelector(".email-sign-in-failure")).toBeNull();
        });

    it("stops following a sign-in once the dialog closes, without cancelling it", async () => {
        backend.state.routes[GET_SIGN_IN] = BROWSER_SIGN_IN;
        const opened = await openDialog(makeEmailChannel());
        await nextPoll();
        expect(bodies(GET_SIGN_IN)).toHaveLength(2);

        await close(opened);
        await nextPoll();
        await nextPoll();
        expect(bodies(GET_SIGN_IN)).toHaveLength(2);
        expect(sentRoutes()).toEqual([]);
    });

    it("drops a read of the sign-in that ends after the dialog closed", async () => {
        const first = gate({ status: "none" });
        backend.state.routes[GET_SIGN_IN] = () => first.promise;
        await close(await openDialog(makeEmailChannel()));
        await act(async () => first.release());
        await settle();

        const poll = gate(BROWSER_SIGN_IN);
        backend.state.routes[GET_SIGN_IN] = answersInTurn(BROWSER_SIGN_IN, () => poll.promise);
        const following = await openDialog(makeEmailChannel());
        await nextPoll();
        await close(following);
        await act(async () => poll.release());
        await nextPoll();
        expect(bodies(GET_SIGN_IN)).toHaveLength(3);
        expect(document.querySelector(".modal.email-dialog")).toBeNull();
    });

    it("drops a first read of the sign-in that ends after a sign-in started", async () => {
        const first = gate({ status: "none" });
        backend.state.routes[GET_EMAIL] = SIGNED_OUT;
        backend.state.routes[GET_SIGN_IN] = answersInTurn(() => first.promise,
            makeDeviceSignIn());
        backend.state.routes[START_SIGN_IN] = makeDeviceSignIn();
        const { dialog } = await openDialog(makeEmailChannel());
        await act(async () => button(dialog, "start-email-sign-in")?.click());
        await settle();
        expect(dialog.querySelector(".email-device-code")?.textContent).toBe("ABCD-EFGH");

        await act(async () => first.release());
        await settle();
        expect(dialog.querySelector(".email-device-code")?.textContent).toBe("ABCD-EFGH");
        expect(button(dialog, "cancel-email-sign-in")).not.toBeNull();
        // The dialog still follows the sign-in.
        await nextPoll();
        expect(bodies(GET_SIGN_IN)).toHaveLength(2);
    });

    it("says why the settings cannot be read again once a sign-in is done", async () => {
        backend.state.routes[GET_EMAIL] = answersInTurn(SIGNED_OUT, refusal("keyring-locked"));
        backend.state.routes[GET_SIGN_IN] = answersInTurn(BROWSER_SIGN_IN,
            { status: "signed-in", signedInAt: SIGNED_IN_AT });
        const { dialog } = await openDialog(makeEmailChannel());
        await nextPoll();
        expect(dialog.querySelector(".email-load-error")?.textContent)
            .toBe("notification_channels.email_refusals.keyring-locked");
        expect(dialog.querySelector(".email-server")).toBeNull();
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
    return { dialog, container, onChanged, onClosed };
}

/** Closes the dialog with its cancel button, then unmounts it, as the card does. */
async function close({ dialog, container, onClosed }: Awaited<ReturnType<typeof openDialog>>) {
    await act(async () => dialog.querySelector<HTMLButtonElement>(
        ".modal-footer button:not([name])")?.click());
    await settle();
    expect(onClosed).toHaveBeenCalled();
    act(() => render(null, container));
}

/** Moves the page to another address, as a server under a path of its host serves it. */
function setPageUrl(url: string) {
    (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(url);
}

/** Lets the requests and the renders in progress end, also under fake timers. */
async function settle() {
    for (let round = 0; round < 3; round++) {
        await act(async () => {
            if (vi.isFakeTimers()) {
                await vi.advanceTimersByTimeAsync(0);
            } else {
                await new Promise((resolve) => setTimeout(resolve, 0));
            }
        });
    }
}

/** Lets the dialog read the sign-in in progress once more, which it does every two seconds. */
async function nextPoll() {
    await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
    });
    await settle();
}

/** A route that returns its answers in order. An answer that is a function is called. */
function answersInTurn(...answers: unknown[]) {
    return () => {
        const answer = answers.shift();
        return typeof answer === "function" ? answer() : answer;
    };
}

/** The text of the state of the sign-in, with its buttons. */
function signInState(container: HTMLElement) {
    return container.querySelector(".email-sign-in-state")?.textContent ?? "";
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

function toggle(container: HTMLElement, name: string) {
    return container.querySelector<HTMLInputElement>(
        `input.switch-toggle[id^="${name}-unique-"]`);
}

function optionsOf(field: HTMLSelectElement | null) {
    return [ ...field?.options ?? [] ].map(({ value }) => value);
}

/** The values of a segmented choice, in their order. */
function segmentsOf(container: HTMLElement, className: string) {
    return segments(container, className).map(segmentValue);
}

/** The value of the pressed segment of a segmented choice. */
function pressedSegment(container: HTMLElement, className: string) {
    const pressed = segments(container, className)
        .find((segment) => segment.getAttribute("aria-pressed") === "true");
    return pressed && segmentValue(pressed);
}

async function press(container: HTMLElement, className: string, value: string) {
    const segment = segments(container, className)
        .find((candidate) => segmentValue(candidate) === value);
    if (!segment) {
        throw new Error(`No segment ${value}`);
    }
    await act(async () => segment.click());
}

function segments(container: HTMLElement, className: string) {
    return [ ...container.querySelectorAll<HTMLButtonElement>(`.${className} button`) ];
}

/** The last part of the translation key that labels a segment, which is its value. */
function segmentValue(segment: HTMLButtonElement) {
    return segment.textContent?.trim().split(".").at(-1);
}

/** The host and the port of the mail server, as the fields show them. */
function serverFields(container: HTMLElement) {
    return [ textBox(container, "email-host")?.value, textBox(container, "email-port")?.value ];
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
