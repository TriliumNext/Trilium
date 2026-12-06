import type {
    EntityChange, NotificationChannelStatus, NotificationDeliveryErrorCode, WebSocketMessage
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
const mocks = vi.hoisted(() => ({
    confirm: vi.fn(async (_message: unknown) => true),
    showError: vi.fn(),
    showMessage: vi.fn(),
    handlers: new Set<(message: WebSocketMessage) => void>()
}));

vi.mock("../../../../services/i18n", () => ({
    t: (key: string, options?: object) => (options ? `${key} ${JSON.stringify(options)}` : key),
    translationsInitializedPromise: Promise.resolve()
}));
vi.mock("../../../../services/server", () => ({
    default: {
        get: async (url: string) => backend.send("GET", url),
        getWithSilentErrors: async (url: string) => backend.send("GET", url),
        getWithSilentNotFound: async (url: string) => backend.send("GET", url),
        post: async (url: string, body?: unknown) => backend.send("POST", url, body),
        postWithSilentErrors: async (url: string, body?: unknown) =>
            backend.send("POST", url, body),
        patch: async (url: string, body?: unknown) => backend.send("PATCH", url, body),
        put: async (url: string, body?: unknown) => backend.send("PUT", url, body),
        remove: async (url: string, _componentId?: string, body?: unknown) =>
            backend.send("DELETE", url, body),
        withCredentials: async (method: string, url: string, body: unknown) =>
            backend.send(`${method} with credentials`, url, body)
    }
}));
vi.mock("../../../../services/ws", () => {
    const ignore = () => {};
    const waitForMaxKnownEntityChangeId = async () => {};
    return {
        default: { subscribeToMessages: ignore, waitForMaxKnownEntityChangeId },
        subscribeToMessages: (handler: (message: WebSocketMessage) => void) => {
            mocks.handlers.add(handler);
        },
        unsubscribeToMessage: (handler: (message: WebSocketMessage) => void) => {
            mocks.handlers.delete(handler);
        },
        subscribeToReconnect: ignore,
        waitForMaxKnownEntityChangeId,
        logError: ignore
    };
});
vi.mock("../../../../services/dialog", () => ({ default: { confirm: mocks.confirm } }));
vi.mock("../../../../services/toast", () => ({
    default: { showError: mocks.showError, showMessage: mocks.showMessage }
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

import { renderInto } from "../../../../test/render";
import {
    makeChannel, makeEmailChannel, makeEmailHost, makeEmailSettings, makeList,
    makeOAuthEmailSettings, makeReview, makeSecret, makeType, makeWebhook
} from "../../../../test/notification_channels";
import NotificationChannelsCard from "./ChannelsCard";

const EMAIL_TYPE = { type: "email", title: "Email", icon: "bx bx-envelope" };
/** The routes that the email dialog reads as it opens. */
const EMAIL_DIALOG_ROUTES = {
    "GET notification-channels/email-host": makeEmailHost(),
    "GET keyring/status": {
        status: { state: "unlocked", store: "sealed-table", protector: "os", installation: "i1" },
        itemCount: 0,
        authority: "native"
    }
};

beforeEach(() => {
    backend.state.calls = [];
    backend.state.routes = {};
});

afterEach(() => {
    vi.clearAllMocks();
});

describe("the forwarding of this instance", () => {
    it("names why channels are off or paused, and an unreadable record", async () => {
        backend.state.routes = {
            "GET notification-channels": makeList([], {
                off: "safe-mode",
                pause: { causes: [ "restore", "rollback" ], since: "2026-11-27 10:00:00.000Z" },
                isRecordReadable: false
            })
        };
        const card = await open();
        const text = card.textContent ?? "";

        expect(text).toContain("notification_channels.off.safe-mode");
        expect(text).toContain("notification_channels.pause_causes.restore");
        expect(text).toContain("notification_channels.pause_causes.rollback");
        expect(text).not.toContain("notification_channels.pause_causes.move");
        expect(text).toContain("\"name\":\"notification-deliveries.json\"");

        await act(async () => button(card, "skip-due-notifications")?.click());
        await settle();
        expect(bodies("POST notification-channels/resume")).toEqual([ { sendDue: false } ]);
        expect(bodies("GET notification-channels")).toHaveLength(2);

        await act(async () => button(card, "send-due-notifications")?.click());
        await settle();
        expect(bodies("POST notification-channels/resume"))
            .toEqual([ { sendDue: false }, { sendDue: true } ]);
    });

    it("says on the forwarding instance that its keyring is locked, with a link", async () => {
        backend.state.routes = {
            "GET notification-channels": makeList([], { isKeyringLocked: true })
        };
        const card = await open();
        const line = card.querySelector(".notification-forwarding-keyring");
        expect(line?.textContent).toContain("notification_channels.keyring_locked");
        const link = line?.querySelector<HTMLAnchorElement>("a.tn-link");
        expect(link?.getAttribute("href")).toBe("#root/_hidden/_options/_optionsAdvanced");
        expect(link?.textContent).toBe("notification_channels.keyring_locked_link");

        for (const forwarding of [
            { isKeyringLocked: false },
            { isKeyringLocked: true, isForwardingInstance: false }
        ]) {
            backend.state.routes = { "GET notification-channels": makeList([], forwarding) };
            const other = await open();
            expect(other.querySelector(".notification-forwarding-keyring"),
                JSON.stringify(forwarding)).toBeNull();
        }
    });
});

describe("a channel", () => {
    it("shows its type, its state, its status and the actions that apply to it", async () => {
        backend.state.routes = {
            "GET notification-channels": makeList([
                makeChannel({
                    channelId: "s1",
                    status: {
                        counts: {
                            sent: 3, sentPublic: 1, skipped: 0, failed: 1, expired: 0,
                            waitingForBudget: 2
                        },
                        lastErrorCode: "http",
                        lastHttpStatus: 502,
                        runsBackendScripts: false,
                        recordHoldsActivation: true,
                        recordSequence: 1
                    }
                }),
                makeChannel({
                    channelId: "s2", runsOn: "frontend", state: "changed",
                    localCounts: {
                        sent: 1, sentPublic: 0, skipped: 0, failed: 0, expired: 0,
                        waitingForBudget: 0
                    }
                }),
                makeChannel({ channelId: "s3", runsOn: "frontend" }),
                makeWebhook({ isAddressSet: false }),
                makeEmailChannel()
            ], { isForwardingInstance: false })
        };
        const card = await open();
        const [ backendScript, frontendScript, enabledFrontendScript, webhook ] = rows(card);

        expect(rows(card).map(firstLineOf)).toEqual([
            typeLine("active_content_badges.type_backend_script", "backend"),
            typeLine("active_content_badges.type_frontend_script", "frontend"),
            typeLine("active_content_badges.type_frontend_script", "frontend"),
            typeLine("notification_channels.types.webhook", "backend"),
            typeLine("notification_channels.types.email", "backend")
        ]);
        expect(rows(card).map(badgeOf)).toEqual(
            [ undefined, "notification_channels.states.changed", undefined, undefined, undefined ]);
        expect(rows(card).map(isSwitchedOn)).toEqual([ true, true, true, false, false ]);
        expect(backendScript.textContent).toContain("notification_channels.counts");
        expect(backendScript.textContent).toContain("notification_channels.waiting_for_budget");
        expect(backendScript.textContent).toContain("notification_channels.last_error_http");
        expect(backendScript.textContent).toContain("\"status\":502");
        expect(backendScript.textContent)
            .toContain("notification_channels.status_backend_scripting_off");
        expect(actionsOf(backendScript)).toEqual([ "bx-paper-plane", "bx-edit" ]);

        // A frontend channel shows what this device delivered, and a changed one offers no action.
        expect(frontendScript.textContent).toContain("notification_channels.local_counts");
        expect(actionsOf(frontendScript)).toEqual([]);
        expect(button(card, "review-channel")).not.toBeNull();
        expect(actionsOf(enabledFrontendScript)).toEqual([ "bx-paper-plane", "bx-edit" ]);

        expect(webhook.textContent).toContain("notification_channels.address_unset_elsewhere");
        expect(actionsOf(webhook)).toEqual([ "bx-edit", "bx-trash" ]);
    });

    it("is disabled at once, and enabled only through its review", async () => {
        backend.state.routes = {
            "GET notification-channels": makeList([
                makeChannel({ channelId: "s1" }),
                makeChannel({ channelId: "s2", state: "found", activationId: undefined })
            ]),
            "DELETE notification-channels/s1/enable": {
                channel: makeChannel({ channelId: "s1", state: "found" }), isRecorded: false
            },
            "GET notification-channels/s2/review": makeReview()
        };
        const card = await open();
        const [ enabled, found ] = card.querySelectorAll<HTMLInputElement>("input.switch-toggle");
        expect(enabled.checked).toBe(true);
        expect(found.checked).toBe(false);

        await flip(enabled);
        expect(bodies("DELETE notification-channels/s1/enable")).toHaveLength(1);
        expect(mocks.showMessage)
            .toHaveBeenCalledWith("notification_channels.disable_not_recorded");

        await flip(found);
        expect(bodies("GET notification-channels/s2/review")).toHaveLength(1);
        expect(isOnBody(card, ".modal.notification-channel-dialog")).toBe(true);
        expect(bodies("POST notification-channels/s2/enable")).toHaveLength(0);
    });

    it("loads the list again after an enabling in its review, which then closes", async () => {
        backend.state.routes = {
            "GET notification-channels": makeList([
                makeChannel({ channelId: "s2", state: "found", activationId: undefined })
            ]),
            "GET notification-channels/s2/review": makeReview(),
            "POST notification-channels/s2/enable": {
                channel: makeChannel({ channelId: "s2" }), isRecorded: true
            }
        };
        const card = await open();
        const [ toggle ] = card.querySelectorAll<HTMLInputElement>("input.switch-toggle");
        await flip(toggle);
        await act(async () => document.querySelector<HTMLFormElement>(
            ".modal.notification-channel-dialog form")?.requestSubmit());
        await settle();

        expect(bodies("POST notification-channels/s2/enable")).toHaveLength(1);
        expect(bodies("GET notification-channels")).toHaveLength(2);
        expect(document.querySelector(".modal.notification-channel-dialog")).toBeNull();
    });

    it("shows the outcome of a test send, with the message of a script as text", async () => {
        backend.state.routes = {
            "GET notification-channels": makeList([ makeChannel() ]),
            "POST notification-channels/c1/test": {
                code: "script-error", diagnostic: "<b>Refused</b> by the receiver"
            }
        };
        const card = await open();
        await act(async () => card.querySelector<HTMLButtonElement>(".bx-paper-plane")?.click());
        await settle();

        const result = card.querySelector(".notification-channel-test-result");
        expect(result?.textContent).toContain("notification_channels.outcomes.script-error");
        expect(result?.querySelector(".notification-channel-test-code")?.textContent)
            .toBe("script-error");
        const diagnostic = result?.querySelector(".notification-channel-diagnostic");
        expect(diagnostic?.textContent).toBe("<b>Refused</b> by the receiver");
        expect(diagnostic?.querySelector("b")).toBeNull();
        expect(result?.querySelector(".notification-channel-test-status")).toBeNull();
    });

    it("shows the HTTP or SMTP status of a failed test send", async () => {
        const answers = [
            { code: "http", httpStatus: 500 },
            { code: "auth", smtpStatus: "535 5.7.8" },
            { code: "sent" }
        ];
        backend.state.routes = {
            "GET notification-channels": makeList([ makeChannel() ]),
            "POST notification-channels/c1/test": () => answers.shift()
        };
        const card = await open();
        const testAndReadStatus = async () => {
            await act(async () =>
                card.querySelector<HTMLButtonElement>(".bx-paper-plane")?.click());
            await settle();
            const result = card.querySelector(".notification-channel-test-result");
            expect(result).not.toBeNull();
            return result?.querySelector(".notification-channel-test-status")?.textContent;
        };

        expect(await testAndReadStatus())
            .toBe("notification_channels.test_status_http {\"status\":500}");
        expect(await testAndReadStatus())
            .toBe("notification_channels.test_status_smtp {\"status\":\"535 5.7.8\"}");
        expect(await testAndReadStatus()).toBeUndefined();
    });

    it("names the status of a refused sign-in or of a mail server's last error", async () => {
        backend.state.routes = {
            "GET notification-channels": makeList([
                makeChannel({ channelId: "s1", status: statusOf("auth", "535 5.7.8") }),
                makeChannel({ channelId: "s2", status: statusOf("smtp", "550 5.1.1") }),
                makeChannel({ channelId: "s3", status: statusOf("limit") }),
                makeChannel({ channelId: "s4", status: statusOf("auth") })
            ])
        };
        const card = await open();
        const [ auth, smtp, limit, bare ] = rows(card).map((row) => row.textContent ?? "");

        expect(auth).toContain("notification_channels.last_error_auth {\"status\":\"535 5.7.8\"}");
        expect(smtp).toContain("notification_channels.last_error_smtp {\"status\":\"550 5.1.1\"}");
        const lastError = (code: string) =>
            `notification_channels.last_error {"error":"notification_channels.outcomes.${code}"}`;
        expect(limit).toContain(lastError("limit"));
        expect(bare).toContain(lastError("auth"));
    });

    it("says what the record holds, that a bundle cannot run, and since when it sends",
        async () => {
            backend.state.routes = {
                "GET notification-channels": makeList([
                    makeChannel({
                        channelId: "s1", state: "found", activationId: undefined,
                        recordHold: "pending", status: statusOf()
                    }),
                    makeChannel({ channelId: "s2", recordHold: "pending" }),
                    makeChannel({
                        channelId: "s3", recordHold: "full", isNotRunnable: true,
                        status: { ...statusOf(), runningSince: "2026-11-27 10:00:00.000Z" }
                    }),
                    makeWebhook({ channelId: "w1", isAddressSet: false })
                ])
            };
            const card = await open();
            const [ disabling, enabling, full, webhook ] =
                rows(card).map((row) => row.textContent ?? "");

            expect(disabling).toContain("notification_channels.record_pending_disable");
            expect(disabling).toContain("notification_channels.counts");
            expect(disabling).not.toContain("notification_channels.last_error");
            expect(enabling).toContain("notification_channels.record_pending_enable");
            expect(full).toContain("notification_channels.record_full");
            expect(full).toContain("notification_channels.not_runnable");
            expect(full).toContain("notification_channels.running_since");
            // On the forwarding instance, the line of a webhook without an address is its type's.
            expect(webhook).toContain("notification_channels.address_unset");
            expect(webhook).not.toContain("notification_channels.address_unset_elsewhere");
        });

    it("opens the dialog of each kind of channel, and again once it closed", async () => {
        backend.state.routes = {
            "GET notification-channels": makeList([
                makeChannel({ channelId: "s1" }),
                makeChannel({ channelId: "s2", state: "changed" }),
                makeWebhook()
            ]),
            "GET notification-channels/s1/review": makeReview(),
            "GET notification-channels/s2/review": makeReview(),
            "GET notification-channels/w1/secret": makeSecret()
        };
        const card = await open();
        const [ script, , webhook ] = rows(card);
        const click = async (target: HTMLElement | null | undefined) => {
            await act(async () => target?.click());
            await settle();
        };

        await click(script.querySelector<HTMLButtonElement>(".bx-edit"));
        expect(bodies("GET notification-channels/s1/review")).toHaveLength(1);
        expect(isOnBody(card, ".modal.notification-channel-dialog")).toBe(true);
        await click(button(card, "review-channel"));
        expect(bodies("GET notification-channels/s2/review")).toHaveLength(1);

        // A save loads the list again, and the closed dialog of the webhook opens once more.
        await click(webhook.querySelector<HTMLButtonElement>(".bx-edit"));
        await act(async () => document.querySelector<HTMLFormElement>(
            ".modal.webhook-dialog form")?.requestSubmit());
        await settle();
        expect(document.querySelector(".modal.webhook-dialog")).toBeNull();
        expect(bodies("GET notification-channels")).toHaveLength(2);
        await click(webhook.querySelector<HTMLButtonElement>(".bx-edit"));
        expect(isOnBody(card, ".modal.webhook-dialog")).toBe(true);
    });

    it("explains a refused request, and says when the list cannot be loaded", async () => {
        backend.state.routes = {
            "GET notification-channels": makeList([ makeChannel({ channelId: "s1" }) ]),
            "DELETE notification-channels/s1/enable": () => {
                throw JSON.stringify({ code: "rate-limit" });
            }
        };
        const card = await open();
        const [ enabled ] = card.querySelectorAll<HTMLInputElement>("input.switch-toggle");
        await flip(enabled);
        expect(mocks.showError).toHaveBeenCalledWith("notification_channels.refusals.rate-limit");
        expect(card.textContent).not.toContain("notification_channels.load_failed");

        backend.state.routes["GET notification-channels"] = () => {
            throw JSON.stringify({ code: "internal" });
        };
        const failed = await open();
        expect(failed.textContent).toContain("notification_channels.load_failed");
    });

    it("keeps a channel of a type that this version lacks, with no edit and no test", async () => {
        backend.state.routes = {
            "GET notification-channels": makeList([
                makeWebhook({ channelId: "w1" }),
                makeWebhook({ channelId: "w2" }),
                makeChannel({
                    channelId: "p1", kind: "built-in", type: "pager", title: "Pager",
                    state: "enabled", isAddressSet: true
                }),
                makeChannel({ channelId: "u1", kind: "built-in", title: "Untyped" })
            ], {}, [ makeType(), makeType({ type: "pager", title: "Pager" }) ]),
            "GET notification-channels/w1/secret": makeSecret(),
            "GET notification-channels/w2/secret": () => {
                throw JSON.stringify({ code: "keyring-locked" });
            }
        };
        const card = await open();
        const [ readable, unreadable, unknown, untyped ] = rows(card);

        expect(rows(card).map(firstLineOf)).toEqual([
            typeLine("notification_channels.types.webhook", "backend"),
            typeLine("notification_channels.types.webhook", "backend"),
            "notification_channels.status_runs_on_backend",
            "notification_channels.status_runs_on_backend"
        ]);
        expect(unknown.textContent).toContain("notification_channels.type_unknown");
        expect(unknown.textContent).not.toContain("notification_channels.address");
        expect(unknown.querySelector<HTMLInputElement>("input.switch-toggle")?.checked).toBe(true);
        expect(actionsOf(unknown)).toEqual([ "bx-trash" ]);
        expect(untyped.textContent).toContain("notification_channels.type_unknown");
        expect(actionsOf(untyped)).toEqual([ "bx-trash" ]);
        expect(creationButtons(card)).toEqual([ "add-webhook" ]);

        // The time of an address comes from its type, and a type that the card lacks has none.
        expect(readable.textContent).toContain("notification_channels.address_changed");
        expect(unreadable.textContent).not.toContain("notification_channels.address_changed");
        expect(bodies("GET notification-channels/w2/secret")).toHaveLength(1);
        expect(bodies("GET notification-channels/p1/secret")).toHaveLength(0);

        await act(async () => unknown.querySelector<HTMLButtonElement>(".bx-trash")?.click());
        await settle();
        expect(bodies("DELETE notification-channels/p1")).toHaveLength(1);

        await act(async () => readable.querySelector<HTMLButtonElement>(".bx-edit")?.click());
        await settle();
        expect(isOnBody(card, ".modal.webhook-dialog")).toBe(true);
    });

    it("is deleted after a confirmation that shows its title as text", async () => {
        backend.state.routes = {
            "GET notification-channels": makeList([ makeWebhook({ title: "<i>Pager</i>" }) ])
        };
        mocks.confirm.mockResolvedValueOnce(false);
        const card = await open();
        const trash = () => card.querySelector<HTMLButtonElement>(".bx-trash");

        await act(async () => trash()?.click());
        expect(mocks.confirm.mock.calls[0][0]).toContain("&lt;i&gt;Pager");
        expect(mocks.confirm.mock.calls[0][0]).not.toContain("<i>");
        expect(bodies("DELETE notification-channels/w1")).toHaveLength(0);

        await act(async () => trash()?.click());
        await settle();
        expect(bodies("DELETE notification-channels/w1")).toHaveLength(1);
    });

    it("offers what to do about a missing activation and an unbound template", async () => {
        backend.state.routes = {
            "GET notification-channels": makeList([
                makeChannel({ channelId: "s1", recordHold: "missing" }),
                makeWebhook({ state: "enabled", activationId: "a2", isTemplateBound: false })
            ]),
            "GET notification-channels/w1/secret": makeSecret(),
            "DELETE notification-channels/s1/enable": {
                channel: makeChannel({ channelId: "s1", state: "found" }), isRecorded: true
            }
        };
        const card = await open();
        // On the forwarding instance, the time of the last change comes from the secret route.
        expect(rows(card)[1].textContent).toContain("notification_channels.address_changed");

        expect(button(card, "enable-channel-again")).not.toBeNull();
        await act(async () => button(card, "disable-channel")?.click());
        await settle();
        expect(bodies("DELETE notification-channels/s1/enable")).toHaveLength(1);

        await act(async () => button(card, "bind-webhook-template")?.click());
        await settle();
        expect(isOnBody(card, ".modal.webhook-dialog")).toBe(true);
    });
});

describe("the list", () => {
    it("offers to add each type that it knows and that runs here, else its hint", async () => {
        backend.state.routes = {
            ...EMAIL_DIALOG_ROUTES,
            "GET notification-channels": makeList([], {}, [
                makeType(), makeType(EMAIL_TYPE), makeType({ type: "pager", title: "Pager" })
            ])
        };
        const card = await open();
        expect(card.textContent).toContain("notification_channels.no_channels");
        expect(creationButtons(card)).toEqual([ "add-webhook", "add-email" ]);
        expect(card.querySelector(".notification-type-unavailable")).toBeNull();

        await act(async () => button(card, "add-webhook")?.click());
        await settle();
        expect(isOnBody(card, ".modal.webhook-dialog")).toBe(true);
        await act(async () => button(card, "add-email")?.click());
        await settle();
        expect(isOnBody(card, ".modal.email-dialog")).toBe(true);
        expect(document.querySelector(".modal.webhook-dialog")).toBeNull();
        expect(bodies("GET notification-channels/email-host")).toHaveLength(1);

        backend.state.routes = {
            "GET notification-channels": makeList([], {}, [
                makeType({ isAvailable: false }), makeType({ ...EMAIL_TYPE, isAvailable: false }),
                makeType({ type: "pager", isAvailable: false })
            ])
        };
        const standalone = await open();
        expect(creationButtons(standalone)).toEqual([]);
        expect([ ...standalone.querySelectorAll(".notification-type-unavailable") ]
            .map(({ textContent }) => textContent))
            .toEqual([
                "notification_channels.webhooks_need_sync_server",
                "notification_channels.email_needs_sync_server"
            ]);
    });

    it("shows the lines of an email channel, the time of its recipient, and its dialog",
        async () => {
            backend.state.routes = {
                ...EMAIL_DIALOG_ROUTES,
                "GET notification-channels": makeList([
                    makeEmailChannel(),
                    makeEmailChannel({ channelId: "e2", isAddressSet: false })
                ], {}, [ makeType(), makeType(EMAIL_TYPE) ]),
                "GET notification-channels/e1/email": makeEmailSettings()
            };
            const card = await open();
            const [ set, unset ] = rows(card);
            expect(set.textContent).toContain("notification_channels.address_changed");
            expect(unset.textContent).toContain("notification_channels.email_unset");
            expect(unset.textContent).not.toContain("notification_channels.email_unset_elsewhere");
            expect(bodies("GET notification-channels/e2/email")).toHaveLength(0);
            expect(actionsOf(set)).toEqual([ "bx-edit", "bx-trash" ]);

            await act(async () => set.querySelector<HTMLButtonElement>(".bx-edit")?.click());
            await settle();
            expect(isOnBody(card, ".modal.email-dialog")).toBe(true);
            // The card read the time of the recipient, then the dialog read the settings.
            expect(bodies("GET notification-channels/e1/email")).toHaveLength(2);

            backend.state.routes["GET notification-channels"] = makeList(
                [ makeEmailChannel({ isAddressSet: false }) ], { isForwardingInstance: false },
                [ makeType(), makeType(EMAIL_TYPE) ]);
            const other = await open();
            expect(rows(other)[0].textContent)
                .toContain("notification_channels.email_unset_elsewhere");
        });

    it("says which email channels with OAuth 2.0 are not signed in", async () => {
        backend.state.routes = {
            "GET notification-channels": makeList([
                makeEmailChannel({ channelId: "e1" }),
                makeEmailChannel({ channelId: "e2" }),
                makeEmailChannel({ channelId: "e3" }),
                makeEmailChannel({ channelId: "e4" })
            ], {}, [ makeType(), makeType(EMAIL_TYPE) ]),
            "GET notification-channels/e1/email": makeOAuthEmailSettings(),
            "GET notification-channels/e2/email": makeOAuthEmailSettings(
                { isSignedIn: false, signedInAt: undefined }),
            "GET notification-channels/e3/email": makeOAuthEmailSettings(
                { isSignedIn: false, isRefused: true }),
            "GET notification-channels/e4/email": makeEmailSettings()
        };
        const card = await open();
        expect(rows(card).map((row) => row.textContent?.includes(
            "notification_channels.not_signed_in"))).toEqual([ false, true, true, false ]);
        // One read gives the time of the recipient and the sign-in.
        expect(rows(card).every((row) => row.textContent?.includes(
            "notification_channels.address_changed"))).toBe(true);

        // An instance that does not forward reads no mail settings.
        backend.state.calls = [];
        backend.state.routes["GET notification-channels"] = makeList(
            [ makeEmailChannel({ channelId: "e2" }) ], { isForwardingInstance: false },
            [ makeType(), makeType(EMAIL_TYPE) ]);
        const other = await open();
        expect(rows(other)[0].textContent).not.toContain("notification_channels.not_signed_in");
        expect(bodies("GET notification-channels/e2/email")).toHaveLength(0);
    });

    it("drops a read of the settings that a reload of the list overtook", async () => {
        let release = () => undefined as void;
        const late = new Promise((resolve) => {
            release = () => resolve(makeOAuthEmailSettings({ isSignedIn: false }));
        });
        const reads: unknown[] = [ late, makeOAuthEmailSettings() ];
        backend.state.routes = {
            // A new list at each load, so that the card reads the settings again.
            "GET notification-channels": () => makeList([ makeEmailChannel() ], {},
                [ makeType(), makeType(EMAIL_TYPE) ]),
            "GET notification-channels/e1/email": () => reads.shift()
        };
        const card = await open();
        await act(async () => {
            dispatch(entityChange("notification_channel_records", "r1"));
            await wait(600);
        });
        await settle();
        await act(async () => release());
        await settle();
        expect(bodies("GET notification-channels/e1/email")).toHaveLength(2);
        expect(rows(card)[0].textContent).not.toContain("notification_channels.not_signed_in");
    });

    it("loads again once after changes that concern channels, and not after others", async () => {
        backend.state.routes = {
            "GET notification-channels": makeList([ makeChannel({ channelId: "s1" }) ])
        };
        await open();
        const loads = () => bodies("GET notification-channels").length;
        expect(loads()).toBe(1);

        await act(async () => {
            dispatch(entityChange("notes", "unrelated"),
                entityChange("attributes", "a1", { noteId: "unrelated", name: "iconClass" }),
                entityChange("attributes", "a0"), entityChange("branches", "b1"));
            await wait(600);
        });
        expect(loads()).toBe(1);

        await act(async () => {
            dispatch(entityChange("notification_channel_records", "r1"));
            dispatch(entityChange("attributes", "a2", { noteId: "s1", name: "iconClass" }),
                entityChange("attributes", "a3", { noteId: "n9", name: "notificationChannel" }));
            await wait(600);
        });
        expect(loads()).toBe(2);
    });

    it("shows the newest load, whatever an older one answers after it", async () => {
        const fresh = makeList([ makeChannel({ channelId: "s1", title: "Fresh" }) ]);
        let answerOld = (_answer: unknown) => undefined as void;
        let refuseOld = () => undefined as void;
        const answers: (() => unknown)[] = [
            () => fresh,
            () => new Promise((resolve) => {
                answerOld = resolve;
            }),
            () => fresh,
            () => new Promise((_resolve, reject) => {
                refuseOld = () => reject(JSON.stringify({ code: "internal" }));
            }),
            () => fresh
        ];
        backend.state.routes = { "GET notification-channels": () => answers.shift()?.() };
        const card = await open();
        const reloadTwice = async () => {
            for (let load = 0; load < 2; load++) {
                await act(async () => {
                    dispatch(entityChange("notification_channel_records", `r${load}`));
                    await wait(600);
                });
            }
            await settle();
        };

        await reloadTwice();
        const old = makeList([ makeChannel({ channelId: "s1", title: "Old" }) ]);
        await act(async () => answerOld(old));
        await settle();
        expect(rows(card)[0].textContent).toContain("Fresh");

        await reloadTwice();
        await act(async () => refuseOld());
        await settle();
        expect(bodies("GET notification-channels")).toHaveLength(5);
        expect(card.textContent).not.toContain("notification_channels.load_failed");
    });
});

async function open() {
    let container: HTMLElement | undefined;
    await act(async () => {
        container = renderInto(<NotificationChannelsCard />);
    });
    await settle();
    if (!container) {
        throw new Error("The card was not rendered");
    }
    return container;
}

async function settle() {
    for (let round = 0; round < 3; round++) {
        await act(() => wait(0));
    }
}

function wait(ms: number) {
    return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

/** The bodies of the requests sent to a route, by its method and URL. */
function bodies(route: string) {
    return backend.state.calls.filter((call) => call.route === route).map(({ body }) => body);
}

function button(container: HTMLElement, name: string) {
    return container.querySelector<HTMLButtonElement>(`button[name="${name}"]`);
}

/** The names of the buttons of the row that adds a channel, in their order. */
function creationButtons(container: HTMLElement) {
    return [ ...container.querySelectorAll<HTMLButtonElement>(".tn-card-adders button") ]
        .map((adder) => adder.name);
}

/** The status of a backend channel, by default one whose last attempt did not fail. */
function statusOf(
    lastErrorCode?: NotificationDeliveryErrorCode,
    lastSmtpStatus?: string
): NotificationChannelStatus {
    return {
        counts: { sent: 0, sentPublic: 0, skipped: 0, failed: 1, expired: 0, waitingForBudget: 0 },
        lastErrorCode,
        lastSmtpStatus,
        runsBackendScripts: true,
        recordHoldsActivation: true,
        recordSequence: 1
    };
}

/** Whether a dialog that the card opened is on `document.body`, where `portal` puts it. */
function isOnBody(card: HTMLElement, selector: string) {
    const dialog = document.querySelector(selector);
    return !!dialog && !card.contains(dialog);
}

function rows(container: HTMLElement) {
    return [ ...container.querySelectorAll<HTMLElement>(".tn-card-option.notification-channel") ];
}

function firstLineOf(row: HTMLElement) {
    return row.querySelector(".tn-card-option-description")?.textContent?.split("\n")[0];
}

/** The first status line of a channel of a known type, as the mock of `t()` shows it. */
function typeLine(typeKey: string, runsOn: "backend" | "frontend") {
    return `${typeKey} • notification_channels.status_runs_on_${runsOn}`;
}

function badgeOf(row: HTMLElement) {
    return row.querySelector(".notification-channel-title .ext-badge")?.textContent;
}

function isSwitchedOn(row: HTMLElement) {
    return row.querySelector<HTMLInputElement>("input.switch-toggle")?.checked;
}

/** The icons of the action buttons of a row, in their order. */
function actionsOf(row: HTMLElement) {
    const icons = [ "bx-paper-plane", "bx-edit", "bx-trash" ];
    return [ ...row.querySelectorAll(".tn-card-option-actions button") ].map((action) =>
        icons.find((icon) => action.classList.contains(icon)));
}

async function flip(input: HTMLInputElement) {
    await act(async () => {
        input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await settle();
}

function entityChange(entityName: string, entityId: string, entity?: object): EntityChange {
    return { entityName, entityId, entity, hash: "h", isSynced: true, isErased: false };
}

function dispatch(...entityChanges: EntityChange[]) {
    for (const handler of mocks.handlers) {
        handler({ type: "frontend-update", data: { lastSyncedPush: 0, entityChanges } });
    }
}
