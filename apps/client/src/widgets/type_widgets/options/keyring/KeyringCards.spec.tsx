import type {
    KeyringConfirmationTicket, KeyringStatus, KeyringStatusResponse, ScriptSecretsOwnerView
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
const mocks = vi.hoisted(() => ({
    isStandalone: false,
    confirm: vi.fn(async (_message: unknown) => true),
    showError: vi.fn(),
    showMessage: vi.fn(),
    openHelp: vi.fn()
}));

vi.mock("../../../../services/i18n", () => ({
    t: (key: string, options?: object) => (options ? `${key} ${JSON.stringify(options)}` : key)
}));
vi.mock("../../../../services/server", () => ({
    default: {
        get: async (url: string) => backend.send("GET", url),
        getWithSilentErrors: async (url: string) => backend.send("GET", url),
        put: async (url: string, body?: unknown) => backend.send("PUT", url, body),
        remove: async (url: string, _componentId?: string, body?: unknown) =>
            backend.send("DELETE", url, body),
        postWithSilentErrors: async (url: string, body?: unknown) =>
            backend.send("POST", url, body),
        postWithTimeout: async (url: string, _timeoutMs: number, body?: unknown) =>
            backend.send("POST window", url, body),
        withCredentials: async (method: string, url: string, body: unknown, credentials: unknown) =>
            backend.send(`${method} with credentials`, url, { body, credentials })
    }
}));
vi.mock("../../../../services/utils", async (importOriginal) => ({
    ...await importOriginal<typeof import("../../../../services/utils")>(),
    get isStandalone() {
        return mocks.isStandalone;
    },
    openInAppHelpFromUrl: mocks.openHelp
}));
vi.mock("../../../../services/dialog", () => ({ default: { confirm: mocks.confirm } }));
vi.mock("../../../../services/toast", () => ({
    default: { showError: mocks.showError, showMessage: mocks.showMessage }
}));
vi.mock("../../../react/NoteLink", () => ({
    default: ({ title }: { title?: string }) => <span className="note-link-stub">{title}</span>
}));
// Renders on `document.body` for `portal`, as the real one does, and reports its closing.
vi.mock("../../../react/Modal", async () => {
    const { createPortal } = await import("preact");
    const { useEffect, useRef } = await import("preact/hooks");
    return {
        default: ({ className, show, portal, title, footer, onSubmit, onHidden, children }: {
            className?: string;
            show?: boolean;
            portal?: boolean;
            title?: preact.ComponentChildren;
            footer?: preact.ComponentChildren;
            onSubmit?: () => void;
            onHidden(): void;
            children?: preact.ComponentChildren;
        }) => {
            const wasShown = useRef(false);
            useEffect(() => {
                if (wasShown.current && !show) {
                    onHidden();
                }
                wasShown.current = !!show;
            }, [ show ]);
            if (!show) {
                return null;
            }
            const dialog = (
                <div className={`modal ${className ?? ""}`}>
                    <h5 className="modal-title">{title}</h5>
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
import ConfirmationDialog from "./ConfirmationDialog";
import KeyringCards from "./KeyringCards";
import SecretDialog, { toBinding, toBindingFields } from "./SecretDialog";

const BINDING = {
    origin: "https://api.example.com",
    placement: { header: "Authorization", prefix: "Bearer " },
    pathPrefix: "/v1"
};

beforeEach(() => {
    backend.state.calls = [];
    backend.state.routes = {};
    mocks.isStandalone = false;
});

afterEach(() => {
    vi.clearAllMocks();
    document.body.innerHTML = "";
});

describe("the keyring card", () => {
    it("shows the state, its reason, the store, the key, the items and the authority", async () => {
        backend.state.routes = {
            "GET keyring/status": statusOf({
                state: "locked", reason: "password-wrong", protector: "password", unreadable: 2
            }, { authority: "console" }),
            "GET script-secrets": { owners: [] }
        };
        const container = await renderCards();
        const card = container.querySelector(".keyring-card");

        expect(card?.querySelector(".keyring-state")?.textContent).toBe("keyring.states.locked");
        for (const text of [
            "keyring.reasons.password-wrong", "keyring.stores.sealed-table",
            "keyring.protectors.password", "keyring.item_count {\"count\":0}",
            "keyring.unreadable {\"count\":2}", "keyring.authorities.console"
        ]) {
            expect(card?.textContent, text).toContain(text);
        }
        expect(container.querySelector(".script-secrets-card")?.textContent)
            .toContain("keyring.no_scripts");
    });

    it("names no key before the first secret, and no unreadable item without one", async () => {
        backend.state.routes = {
            "GET keyring/status": statusOf({
                state: "uninitialized", protector: undefined, store: "memory", unreadable: undefined
            }, { authority: null }),
            "GET script-secrets": { owners: [] }
        };
        const card = (await renderCards()).querySelector(".keyring-card");
        expect(card?.textContent).toContain("keyring.no_key");
        expect(card?.textContent).toContain("memory");
        expect(card?.textContent).not.toContain("keyring.unreadable");
        expect(card?.textContent).not.toContain("keyring.reasons");
        expect(card?.querySelector(".keyring-authority")).toBeNull();
        expect(card?.querySelector(".keyring-state.uninitialized")).not.toBeNull();
    });

    it("opens the help page of each card, and of the key", async () => {
        backend.state.routes = {
            "GET keyring/status": statusOf({ state: "unlocked", protector: "file" }),
            "GET script-secrets": { owners: [] }
        };
        const container = await renderCards();
        const card = container.querySelector(".keyring-card");
        const keyRow = card?.querySelector(".keyring-key");
        expect(keyRow?.querySelector(".keyring-value")?.textContent)
            .toBe("keyring.protectors.file");

        await click(card?.querySelector(".tn-card-heading-actions .bx-help-circle") ?? null);
        await click(keyRow?.querySelector(".bx-help-circle") ?? null);
        await click(container.querySelector(".script-secrets-card .bx-help-circle"));
        expect(mocks.openHelp.mock.calls).toEqual([
            [ "d5QBXHlmyrSF" ], [ "d5QBXHlmyrSF" ], [ "e2SOG45X5ca2" ]
        ]);
    });

    it("resets the keyring once the device confirms it, and loads both cards again", async () => {
        backend.state.routes = {
            "GET keyring/status": statusOf({ state: "unlocked", protector: "file" }),
            "GET script-secrets": { owners: [] },
            "POST keyring/confirmations": ticketOf({
                ticketId: "T1", authority: "console", fileName: "keyring-confirm-T1.txt"
            }),
            "POST keyring/confirmations/T1": statusOf({ state: "uninitialized" })
        };
        const container = await renderCards();
        await click(container.querySelector("button[name='reset-keyring']"));

        const dialog = document.querySelector(".keyring-confirmation-dialog");
        expect(dialog?.querySelector(".modal-title")?.textContent)
            .toBe("keyring.confirm_reset_title");
        expect(dialog?.textContent).toContain(
            "keyring.confirm_console {\"fileName\":\"keyring-confirm-T1.txt\"}");
        expect(dialog?.textContent).toContain("keyring.confirm_ticket {\"ticketId\":\"T1\"}");
        expect(callsTo("POST keyring/confirmations")).toEqual([ { kind: "reset" } ]);

        await type(dialog?.querySelector("input") ?? null, "k4t9 px2m");
        await submit(dialog);
        expect(callsTo("POST keyring/confirmations/T1")).toEqual([ { code: "k4t9 px2m" } ]);
        expect(mocks.showMessage).toHaveBeenCalledWith("keyring.confirmed_reset");
        expect(document.querySelector(".keyring-confirmation-dialog")).toBeNull();
        expect(callsTo("GET keyring/status")).toHaveLength(2);
        expect(callsTo("GET script-secrets")).toHaveLength(2);
    });

    it("says that standalone, mobile and an unavailable store have no keyring", async () => {
        mocks.isStandalone = true;
        const standalone = await renderCards();
        const cards = [ ...standalone.querySelectorAll(".keyring-unavailable") ];
        expect(cards.map((card) => card.textContent)).toEqual([
            "keyring.titlekeyring.not_available", "keyring.scripts_titlekeyring.not_available"
        ]);
        expect(callsTo("GET keyring/status")).toEqual([]);

        mocks.isStandalone = false;
        backend.state.routes = {
            "GET keyring/status": statusOf({ state: "unavailable", store: "unavailable" }),
            "GET script-secrets": { owners: [] }
        };
        const server = await renderCards();
        expect(server.querySelector(".keyring-unavailable")?.textContent)
            .toContain("keyring.not_available");
        expect(server.querySelector(".keyring-card")).toBeNull();
    });

    it("shows why the status or the list could not be loaded", async () => {
        backend.state.routes = {
            "GET keyring/status": () => {
                throw JSON.stringify({ code: "failed" });
            },
            "GET script-secrets": () => {
                throw JSON.stringify({ code: "locked" });
            }
        };
        const container = await renderCards();
        expect(container.querySelector(".keyring-card")?.textContent)
            .toContain("keyring.refusals.failed");
        expect(container.querySelector(".script-secrets-card")?.textContent)
            .toContain("keyring.refusals.locked");
        expect(container.querySelector("button[name='reset-keyring']")).toBeNull();
    });
});

describe("the card of the secrets of scripts", () => {
    const mailer = ownerOf({
        noteId: "n1", title: "Mail <sender>", approval: "approved",
        secrets: [
            { name: "token", isSet: true, isDeclared: true, revision: 2, binding: BINDING },
            { name: "other", isSet: false, isDeclared: false, revision: 0 },
            {
                name: "key", isSet: true, isDeclared: true, revision: 1,
                binding: { origin: "https://maps.example.com", placement: { query: "key" } }
            },
            { name: "plain", isSet: true, isDeclared: true, revision: 1 }
        ]
    });
    const backup = ownerOf({
        noteId: "n2", title: "Backup", approval: "waiting", hasProtectedNote: true
    });
    const reader = ownerOf({ noteId: "n3", title: "Reader", approval: "waiting" });
    const changed = ownerOf({ noteId: "n4", title: "Changed", approval: "changed" });
    const broken = ownerOf({ noteId: "n5", title: "Broken", approval: "not-runnable" });

    it("shows each script with its approval, what can be done, and its secrets", async () => {
        backend.state.routes = {
            "GET keyring/status": statusOf({}, { authority: "console" }),
            "GET script-secrets": { owners: [ mailer, backup, changed, broken ] }
        };
        const container = await renderCards();
        const [ mailerRow, backupRow, changedRow, brokenRow ] = ownerRows(container);

        expect(mailerRow?.querySelector(".note-link-stub")?.textContent).toBe("Mail <sender>");
        expect(mailerRow?.querySelector(".script-secrets-approval.approved")?.textContent)
            .toBe("keyring.approval.approved");
        expect(actionsOf(mailerRow)).toEqual([ "bx-plus", "bx-show", "bx-shield-x" ]);
        expect(mailerRow?.querySelector(".script-secrets-approve")).toBeNull();

        expect(backupRow?.textContent).toContain("keyring.protected_console");
        expect(backupRow?.querySelector(".script-secrets-approve")).toBeNull();
        expect(actionsOf(backupRow)).toEqual([ "bx-plus", "bx-show" ]);
        expect(changedRow?.querySelector(".script-secrets-approve")).not.toBeNull();
        expect(actionsOf(changedRow)).toEqual([ "bx-plus", "bx-show", "bx-shield-x" ]);
        expect(actionsOf(brokenRow)).toEqual([ "bx-plus" ]);
        expect(brokenRow?.querySelector(".script-secrets-approve")).toBeNull();

        const [ token, other, key, plain ] = [ ...container.querySelectorAll(".script-secret") ];
        expect(key?.textContent).toContain("keyring.binding_query "
            + "{\"destination\":\"https://maps.example.com\",\"name\":\"key\"}");
        expect(plain?.querySelector(".tn-card-option-description")).toBeNull();
        expect(token?.querySelector(".script-secret-state.set")?.textContent)
            .toBe("keyring.secret_set");
        expect(token?.textContent).toContain("keyring.binding_header "
            + "{\"destination\":\"https://api.example.com/v1\",\"name\":\"Authorization\"}");
        expect(iconsOf(token)).toEqual([ "bx-edit", "bx-trash" ]);
        expect(other?.querySelector(".script-secret-state.not-set")).not.toBeNull();
        expect(other?.textContent).toContain("keyring.secret_undeclared");
        expect(iconsOf(other)).toEqual([ "bx-edit" ]);
    });

    it("says that a protected note shows only while the protected session is open", async () => {
        backend.state.routes = {
            "GET keyring/status": statusOf({}, { authority: "native" }),
            "GET script-secrets": { owners: [ backup ] }
        };
        const [ row ] = ownerRows(await renderCards());
        expect(row?.textContent).toContain("keyring.protected_note");
        expect(row?.querySelector(".script-secrets-approve")).not.toBeNull();
    });

    it("withdraws an approval at once, and removes a secret once the user agrees", async () => {
        backend.state.routes = {
            "GET keyring/status": statusOf({}),
            "GET script-secrets": { owners: [ mailer ] },
            "DELETE script-secrets/script/n1/approval": mailer,
            "DELETE script-secrets/script/n1/secrets/token": mailer
        };
        const container = await renderCards();
        await click(ownerRows(container)[0]?.querySelector("button.bx-shield-x") ?? null);
        expect(callsTo("DELETE script-secrets/script/n1/approval")).toHaveLength(1);
        expect(callsTo("GET script-secrets")).toHaveLength(2);

        mocks.confirm.mockResolvedValueOnce(false);
        await click(container.querySelector(".script-secret button.bx-trash"));
        expect(mocks.confirm).toHaveBeenLastCalledWith(
            "keyring.remove_confirm {\"name\":\"token\",\"title\":\"Mail &lt;sender&gt;\"}");
        expect(callsTo("DELETE script-secrets/script/n1/secrets/token")).toEqual([]);

        await click(container.querySelector(".script-secret button.bx-trash"));
        expect(callsTo("DELETE script-secrets/script/n1/secrets/token"))
            .toEqual([ { expected: 2 } ]);

        backend.state.routes["DELETE script-secrets/script/n1/approval"] = () => {
            throw JSON.stringify({ code: "stale" });
        };
        await click(ownerRows(container)[0]?.querySelector("button.bx-shield-x") ?? null);
        expect(mocks.showError).toHaveBeenCalledWith("keyring.refusals.stale");
    });

    it("approves a waiting script with the password where the page confirms", async () => {
        backend.state.routes = {
            "GET keyring/status": statusOf({}, { authority: "page" }),
            "GET script-secrets": { owners: [ reader ] },
            "POST keyring/confirmations": ticketOf({
                ticketId: "T2", authority: "page", text: "Approve the code of script:n3",
                isCodeAsked: true
            }),
            "POST with credentials keyring/confirmations/T2": statusOf({})
        };
        const container = await renderCards();
        await click(container.querySelector(".script-secrets-approve"));
        expect(callsTo("POST keyring/confirmations"))
            .toEqual([ { kind: "approve", noteId: "n3" } ]);

        const dialog = document.querySelector(".keyring-confirmation-dialog");
        expect(dialog?.querySelector(".modal-title")?.textContent)
            .toBe("keyring.confirm_approve_title {\"title\":\"Reader\"}");
        expect(dialog?.querySelector(".script-review-text code")?.textContent)
            .toBe("Approve the code of script:n3");
        const [ password, secondFactor ] = [ ...dialog?.querySelectorAll("input") ?? [] ];
        expect(password?.type).toBe("password");
        await type(password ?? null, "demo1234");
        await type(secondFactor ?? null, "123456");
        await submit(dialog);

        expect(callsTo("POST with credentials keyring/confirmations/T2")).toEqual([ {
            body: {}, credentials: { password: "demo1234", code: "123456" }
        } ]);
        expect(mocks.showMessage)
            .toHaveBeenCalledWith("keyring.confirmed_approve {\"title\":\"Reader\"}");
    });

    it("opens the review of a script, and shows why it could not be read", async () => {
        backend.state.routes = {
            "GET keyring/status": statusOf({}),
            "GET script-secrets": { owners: [ mailer, reader ] },
            "GET script-secrets/script/n1/review": {
                noteId: "n1", title: "Mail <sender>", digest: "D1g3st", reviewText: "api.log(1);",
                secretNames: [ "token", "other" ], hasProtectedNote: true
            },
            "GET script-secrets/script/n3/review": {
                noteId: "n3", title: "Reader", digest: "D", reviewText: "", secretNames: [],
                hasProtectedNote: false
            }
        };
        const container = await renderCards();
        await click(ownerRows(container)[0]?.querySelector("button.bx-show") ?? null);

        const dialog = document.querySelector(".keyring-review-dialog");
        expect(dialog?.querySelector(".modal-title")?.textContent)
            .toBe("keyring.review_title {\"title\":\"Mail <sender>\"}");
        expect(dialog?.textContent).toContain("keyring.protected_note");
        expect(dialog?.querySelector(".keyring-review-secrets")?.textContent)
            .toBe("keyring.review_secrets {\"names\":\"token, other\"}");
        expect(dialog?.querySelector(".keyring-review-digest")?.textContent)
            .toBe("keyring.review_digest {\"digest\":\"D1g3st\"}");
        expect(dialog?.querySelector(".script-review-text code")?.textContent).toBe("api.log(1);");
        await click(dialog?.querySelector(".modal-footer button") ?? null);
        expect(document.querySelector(".keyring-review-dialog")).toBeNull();

        await click(ownerRows(container)[1]?.querySelector("button.bx-show") ?? null);
        expect(document.querySelector(".keyring-review-secrets")?.textContent)
            .toBe("keyring.review_no_secrets");
        await click(document.querySelector(".keyring-review-dialog .modal-footer button"));

        backend.state.routes["GET script-secrets/script/n3/review"] = () => {
            throw JSON.stringify({ code: "not-runnable" });
        };
        await click(ownerRows(container)[1]?.querySelector("button.bx-show") ?? null);
        expect(document.querySelector(".keyring-review-dialog")?.textContent)
            .toContain("keyring.refusals.not-runnable");
    });

    it("opens the secret dialog to add or replace a secret, and loads the list after", async () => {
        backend.state.routes = {
            "GET keyring/status": statusOf({}),
            "GET script-secrets": { owners: [ mailer ] },
            "PUT script-secrets/script/n1/secrets/added": mailer
        };
        const container = await renderCards();
        await click(ownerRows(container)[0]?.querySelector("button.bx-plus") ?? null);
        const added = document.querySelector<HTMLInputElement>(".keyring-secret-dialog input");
        expect(added?.disabled).toBe(false);
        expect(added?.value).toBe("");
        await type(added, "added");
        await submit(document.querySelector(".keyring-secret-dialog"));
        expect(callsTo("PUT script-secrets/script/n1/secrets/added"))
            .toEqual([ { value: "", expected: 0 } ]);
        expect(callsTo("GET script-secrets")).toHaveLength(2);
        expect(document.querySelector(".keyring-secret-dialog")).toBeNull();

        await click(container.querySelector(".script-secret button.bx-edit"));
        const replaced = document.querySelector<HTMLInputElement>(".keyring-secret-dialog input");
        expect(replaced?.disabled).toBe(true);
        expect(replaced?.value).toBe("token");
        await click(document.querySelector(".keyring-secret-dialog .modal-footer button"));
        expect(document.querySelector(".keyring-secret-dialog")).toBeNull();
    });
});

describe("the confirmation dialog", () => {
    it("waits for the window of the desktop app, and shows why it did not confirm", async () => {
        backend.state.routes = {
            "POST keyring/confirmations": ticketOf({ ticketId: "T3", authority: "native" }),
            "POST window keyring/confirmations/T3": () => {
                throw JSON.stringify({ code: "refused" });
            }
        };
        const onConfirmed = vi.fn();
        await renderDialog(<ConfirmationDialog
            request={{ kind: "reset" }} onConfirmed={onConfirmed} onClosed={vi.fn()} />);

        const dialog = document.querySelector(".keyring-confirmation-dialog");
        expect(dialog?.textContent).toContain("keyring.confirm_native");
        expect(dialog?.textContent).toContain("keyring.refusals.refused");
        expect(dialog?.querySelector("button[name='confirm-keyring-change']")).toBeNull();
        expect(callsTo("POST window keyring/confirmations/T3")).toEqual([ {} ]);
        expect(onConfirmed).not.toHaveBeenCalled();

        // The window answers; the page has nothing to send.
        await submit(dialog);
        expect(callsTo("POST window keyring/confirmations/T3")).toHaveLength(1);
    });

    it("carries out an answer of the window that comes after the dialog went away", async () => {
        let answer: (status: KeyringStatusResponse) => void = () => {};
        backend.state.routes = {
            "POST keyring/confirmations": ticketOf({ ticketId: "T4", authority: "native" }),
            "POST window keyring/confirmations/T4": () => new Promise((resolve) => {
                answer = resolve;
            })
        };
        const onConfirmed = vi.fn();
        const onClosed = vi.fn();
        const container = await renderDialog(<ConfirmationDialog
            request={{ kind: "approve", noteId: "n1" }} title="Mailer"
            onConfirmed={onConfirmed} onClosed={onClosed} />);
        expect(document.querySelector(".keyring-confirmation-dialog .bx-loader")).not.toBeNull();

        await click(document.querySelector(".keyring-confirmation-dialog .modal-footer button"));
        expect(onClosed).toHaveBeenCalledOnce();
        await unmount(container);
        await act(async () => answer(statusOf({})));
        await settle();
        expect(onConfirmed).toHaveBeenCalledOnce();
        expect(mocks.showMessage).toHaveBeenCalledWith(
            "keyring.confirmed_approve {\"title\":\"Mailer\"}");
    });

    it("drops a ticket, a refusal or a failed answer that arrives after it went away", async () => {
        let giveTicket: (ticket: KeyringConfirmationTicket) => void = () => {};
        backend.state.routes = {
            "POST keyring/confirmations": () => new Promise((resolve) => {
                giveTicket = resolve;
            })
        };
        await unmount(await renderDialog(<ConfirmationDialog
            request={{ kind: "reset" }} onConfirmed={vi.fn()} onClosed={vi.fn()} />));
        await act(async () => giveTicket(ticketOf({ ticketId: "T6", authority: "native" })));
        await settle();
        expect(callsTo("POST window keyring/confirmations/T6")).toEqual([]);

        let refuse: (error: unknown) => void = () => {};
        backend.state.routes["POST keyring/confirmations"] = () =>
            new Promise((_resolve, reject) => {
                refuse = reject;
            });
        await unmount(await renderDialog(<ConfirmationDialog
            request={{ kind: "reset" }} onConfirmed={vi.fn()} onClosed={vi.fn()} />));
        await act(async () => refuse(JSON.stringify({ code: "busy" })));
        await settle();

        let fail: (error: unknown) => void = () => {};
        backend.state.routes = {
            "POST keyring/confirmations": ticketOf({ ticketId: "T7", authority: "native" }),
            "POST window keyring/confirmations/T7": () => new Promise((_resolve, reject) => {
                fail = reject;
            })
        };
        const onConfirmed = vi.fn();
        await unmount(await renderDialog(<ConfirmationDialog
            request={{ kind: "reset" }} onConfirmed={onConfirmed} onClosed={vi.fn()} />));
        await act(async () => fail(JSON.stringify({ code: "refused" })));
        await settle();
        expect(onConfirmed).not.toHaveBeenCalled();
        expect(document.querySelector(".keyring-confirmation-dialog")).toBeNull();
    });

    it("asks a page without a second factor for the password alone", async () => {
        backend.state.routes = {
            "POST keyring/confirmations": ticketOf({ ticketId: "T8", authority: "page" })
        };
        await renderDialog(<ConfirmationDialog
            request={{ kind: "reset" }} onConfirmed={vi.fn()} onClosed={vi.fn()} />);
        const dialog = document.querySelector(".keyring-confirmation-dialog");
        expect(dialog?.querySelectorAll("input")).toHaveLength(1);
        expect(dialog?.querySelector(".script-review-text code")?.textContent).toBe("");
    });

    it("stays open after a wrong code, and shows why a ticket could not be made", async () => {
        backend.state.routes = {
            "POST keyring/confirmations": ticketOf({
                ticketId: "T5", authority: "console", fileName: "keyring-confirm-T5.txt"
            }),
            "POST keyring/confirmations/T5": () => {
                throw JSON.stringify({ code: "wrong-code" });
            }
        };
        const onConfirmed = vi.fn();
        await renderDialog(<ConfirmationDialog
            request={{ kind: "reset" }} onConfirmed={onConfirmed} onClosed={vi.fn()} />);
        const dialog = document.querySelector(".keyring-confirmation-dialog");
        await submit(dialog);
        expect(dialog?.textContent).toContain("keyring.refusals.wrong-code");
        expect(document.querySelector(".keyring-confirmation-dialog")).not.toBeNull();
        expect(onConfirmed).not.toHaveBeenCalled();
        await click(dialog?.querySelector(".modal-footer button") ?? null);

        backend.state.routes["POST keyring/confirmations"] = () => {
            throw JSON.stringify({ code: "busy" });
        };
        await renderDialog(<ConfirmationDialog
            request={{ kind: "reset" }} onConfirmed={onConfirmed} onClosed={vi.fn()} />);
        expect(document.querySelector(".keyring-confirmation-dialog")?.textContent)
            .toContain("keyring.refusals.busy");
    });

    it("sends nothing for a ticket that it has not received", async () => {
        backend.state.routes = { "POST keyring/confirmations": () => new Promise(() => {}) };
        await renderDialog(<ConfirmationDialog
            request={{ kind: "reset" }} onConfirmed={vi.fn()} onClosed={vi.fn()} />);
        await submit(document.querySelector(".keyring-confirmation-dialog"));
        expect(backend.state.calls.map(({ route }) => route))
            .toEqual([ "POST keyring/confirmations" ]);
    });
});

describe("the secret dialog", () => {
    it("adds a secret with the destination of a token in the Authorization header", async () => {
        backend.state.routes = { "PUT script-secrets/script/n1/secrets/apiKey": ownerOf({}) };
        const onSaved = vi.fn();
        await renderDialog(<SecretDialog
            owner={ownerOf({ noteId: "n1" })} onSaved={onSaved} onClosed={vi.fn()} />);
        const dialog = document.querySelector(".keyring-secret-dialog");
        const [ name, value ] = [ ...dialog?.querySelectorAll("input") ?? [] ];
        await type(name ?? null, "apiKey");
        await type(value ?? null, "s3cret");
        await click(dialog?.querySelector("input[type='checkbox']") ?? null);
        const origin = dialog?.querySelector<HTMLInputElement>(".secret-binding-fields input");
        await type(origin ?? null, " https://api.example.com ");
        await submit(dialog);

        expect(callsTo("PUT script-secrets/script/n1/secrets/apiKey")).toEqual([ {
            value: "s3cret",
            binding: {
                origin: "https://api.example.com",
                placement: { header: "Authorization", prefix: "Bearer " }
            },
            expected: 0
        } ]);
        expect(onSaved).toHaveBeenCalledOnce();
        expect(document.querySelector(".keyring-secret-dialog")).toBeNull();
    });

    it("replaces a secret with its destination, at the revision that the card saw", async () => {
        backend.state.routes = { "PUT script-secrets/script/n1/secrets/token": ownerOf({}) };
        const secret = {
            name: "token", isSet: true, isDeclared: true, revision: 7,
            binding: {
                origin: "https://api.example.com", placement: { query: "key" },
                methods: [ "GET", "POST" ], network: { allowPrivate: false, allowLoopback: true }
            }
        };
        await renderDialog(<SecretDialog owner={ownerOf({ noteId: "n1", secrets: [ secret ] })}
            secret={secret} onSaved={vi.fn()} onClosed={vi.fn()} />);
        const dialog = document.querySelector(".keyring-secret-dialog");
        await type(dialog?.querySelectorAll("input")[1] ?? null, "new value");
        await submit(dialog);

        expect(callsTo("PUT script-secrets/script/n1/secrets/token"))
            .toEqual([ { value: "new value", binding: secret.binding, expected: 7 } ]);
    });

    it("leaves the destination out when it is off, and shows why the server refused", async () => {
        backend.state.routes = {
            "PUT script-secrets/script/n1/secrets/token": () => {
                throw JSON.stringify({ code: "invalid-input" });
            }
        };
        const secret = {
            name: "token", isSet: true, isDeclared: true, revision: 1, binding: BINDING
        };
        await renderDialog(<SecretDialog owner={ownerOf({ noteId: "n1", secrets: [ secret ] })}
            secret={secret} onSaved={vi.fn()} onClosed={vi.fn()} />);
        const dialog = document.querySelector(".keyring-secret-dialog");
        await click(dialog?.querySelector("input[type='checkbox']") ?? null);
        expect(dialog?.querySelector(".secret-binding-fields")).toBeNull();
        await submit(dialog);

        expect(callsTo("PUT script-secrets/script/n1/secrets/token"))
            .toEqual([ { value: "", expected: 1 } ]);
        expect(dialog?.textContent).toContain("keyring.refusals.invalid-input");
    });

    it("sends every field of a destination, with a header or a query parameter", async () => {
        let save: (owner: ScriptSecretsOwnerView) => void = () => {};
        backend.state.routes = {
            "PUT script-secrets/script/n1/secrets/token": () => new Promise((resolve) => {
                save = resolve;
            })
        };
        const secret = { name: "token", isSet: false, isDeclared: true, revision: 0 };
        await renderDialog(<SecretDialog owner={ownerOf({ noteId: "n1", secrets: [ secret ] })}
            secret={secret} onSaved={vi.fn()} onClosed={vi.fn()} />);
        const dialog = document.querySelector(".keyring-secret-dialog");
        await click(field(dialog, "secret-binding"));
        await type(field(dialog, "secret-origin"), "http://192.168.1.2:8080");
        await type(field(dialog, "secret-header"), "X-Api-Key");
        await type(field(dialog, "secret-prefix"), "");
        await type(field(dialog, "secret-path-prefix"), "/v2");
        await type(field(dialog, "secret-methods"), "get post");
        await click(field(dialog, "secret-allow-private"));
        await click(field(dialog, "secret-allow-loopback"));

        await choosePlacement(dialog, "query");
        expect(field(dialog, "secret-header")).toBeNull();
        await type(field(dialog, "secret-query"), "apikey");
        await choosePlacement(dialog, "header");
        expect(field(dialog, "secret-query")).toBeNull();
        expect(field(dialog, "secret-header")?.value).toBe("X-Api-Key");

        // A second submit while the first one waits sends nothing.
        await submit(dialog);
        await submit(dialog);
        expect(callsTo("PUT script-secrets/script/n1/secrets/token")).toEqual([ {
            value: "",
            binding: {
                origin: "http://192.168.1.2:8080",
                placement: { header: "X-Api-Key" },
                pathPrefix: "/v2",
                methods: [ "GET", "POST" ],
                network: { allowPrivate: true, allowLoopback: true }
            },
            expected: 0
        } ]);
        await act(async () => save(ownerOf({})));
        await settle();
        expect(document.querySelector(".keyring-secret-dialog")).toBeNull();
    });

    it("builds a binding from its fields, and the fields from a binding", () => {
        expect(toBinding({
            origin: " https://api.example.com ", placement: "header", header: " X-Key ",
            prefix: " Token ", query: "", pathPrefix: " /v1 ", methods: "get, post  put",
            allowPrivate: true, allowLoopback: false
        })).toEqual({
            origin: "https://api.example.com",
            placement: { header: "X-Key", prefix: " Token " },
            pathPrefix: "/v1",
            methods: [ "GET", "POST", "PUT" ],
            network: { allowPrivate: true, allowLoopback: false }
        });
        expect(toBinding({ ...toBindingFields(), origin: "https://a.example", prefix: "",
            placement: "query", query: " key " })).toEqual({
            origin: "https://a.example", placement: { query: "key" }
        });
        expect(toBinding({ ...toBindingFields(), origin: "https://a.example", prefix: "" }))
            .toEqual({ origin: "https://a.example", placement: { header: "Authorization" } });

        expect(toBindingFields()).toMatchObject({
            placement: "header", header: "Authorization", prefix: "Bearer ", query: ""
        });
        expect(toBindingFields({ origin: "https://a.example", placement: { query: "key" } }))
            .toMatchObject({ placement: "query", header: "", prefix: "", query: "key" });
        expect(toBindingFields({ origin: "https://a.example", placement: { header: "X-Key" } }))
            .toMatchObject({ placement: "header", header: "X-Key", prefix: "" });
        expect(toBindingFields(BINDING)).toMatchObject({ pathPrefix: "/v1", methods: "" });
    });
});

function statusOf(status: Partial<KeyringStatus>, response: Partial<KeyringStatusResponse> = {})
    : KeyringStatusResponse {
    return {
        status: {
            state: "unlocked", store: "sealed-table", protector: "file", unreadable: 0,
            installation: "installationA", ...status
        },
        itemCount: 0,
        authority: "console",
        ...response
    };
}

function ownerOf(fields: Partial<ScriptSecretsOwnerView>): ScriptSecretsOwnerView {
    return {
        noteId: "n0", title: "Script", approval: "waiting", hasProtectedNote: false, secrets: [],
        ...fields
    };
}

function ticketOf(fields: Partial<KeyringConfirmationTicket>): KeyringConfirmationTicket {
    return {
        ticketId: "T0", authority: "console", expiresAt: "2026-11-28T10:05:00.000Z", ...fields
    };
}

async function choosePlacement(dialog: Element | null, placement: "header" | "query") {
    const select = field<HTMLSelectElement>(dialog, "secret-placement");
    await act(async () => {
        if (select) {
            select.value = placement;
            select.dispatchEvent(new Event("change", { bubbles: true }));
        }
    });
}

function callsTo(route: string) {
    return backend.state.calls.filter((call) => call.route === route).map(({ body }) => body);
}

function ownerRows(container: HTMLElement) {
    return [ ...container.querySelectorAll(".script-secrets-owner") ];
}

/** The icons of the action buttons of a script's row, in their order. */
function actionsOf(row: Element | undefined) {
    return iconsOf(row?.querySelector(":scope > .tn-card-option-actions") ?? undefined);
}

/** The icons of the buttons in an element, in their order: an action button wears no words. */
function iconsOf(element: Element | undefined) {
    return [ ...element?.querySelectorAll("button") ?? [] ]
        .map((button) => [ ...button.classList ].find((name) => name.startsWith("bx-")));
}

async function renderCards() {
    let container = document.createElement("div");
    await act(async () => {
        container = renderInto(<KeyringCards />);
    });
    await settle();
    return container;
}

async function renderDialog(dialog: preact.ComponentChild) {
    let container = document.createElement("div");
    await act(async () => {
        container = renderInto(dialog);
    });
    await settle();
    return container;
}

async function unmount(container: HTMLElement) {
    await act(async () => render(null, container));
}

/** The control of a form group, whose ID starts with the name of the group. */
function field<T extends Element = HTMLInputElement>(dialog: Element | null, name: string) {
    return dialog?.querySelector<T>(`[id^='${name}-']`) ?? null;
}

async function click(element: Element | null) {
    if (!(element instanceof HTMLElement)) {
        throw new Error("Nothing to click");
    }
    await act(async () => element.click());
    await settle();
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

async function submit(dialog: Element | null | undefined) {
    await act(async () => dialog?.querySelector("form")?.requestSubmit());
    await settle();
}

async function settle() {
    await act(async () => {
        for (let round = 0; round < 5; round++) {
            await new Promise((resolve) => setTimeout(resolve, 0));
        }
    });
}
