import VanillaCodeMirror from "@triliumnext/codemirror";
import type { NotificationChannelView } from "@triliumnext/commons";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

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
    t: (key: string, options?: object) => (options ? `${key} ${JSON.stringify(options)}` : key),
    translationsInitializedPromise: Promise.resolve()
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
// Renders on `document.body` for `portal`, as the real one does.
vi.mock("../../../react/Modal", async () => {
    const { createPortal } = await import("preact");
    return {
        default: ({ className, show, portal, footer, onSubmit, children }: {
            className?: string;
            show?: boolean;
            portal?: boolean;
            footer?: preact.ComponentChildren;
            onSubmit?: () => void;
            children?: preact.ComponentChildren;
        }) => {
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

import options from "../../../../services/options";
import {
    makeForwarding, makeSecret, makeWebhook
} from "../../../../test/notification_channels";
import { renderInto } from "../../../../test/render";
import WebhookDialog, { getSecretChange } from "./WebhookDialog";

const SECRET_ROUTE = "notification-channels/w1/secret";
const PUT_SECRET = `PUT ${SECRET_ROUTE}`;

// Loads the module of the lazy template editor once, so a test waits only for the editor to render.
beforeAll(async () => {
    await import("../../code/Code");
});

beforeEach(() => {
    backend.state.calls = [];
    backend.state.routes = {
        [`GET ${SECRET_ROUTE}`]: makeSecret()
    };
    options.set("isPasswordSet", "true");
    Object.defineProperty(window, "isSecureContext", { value: true, configurable: true });
});

afterEach(() => {
    vi.clearAllMocks();
    document.body.innerHTML = "";
});

describe("a webhook on the forwarding instance", () => {
    it("asks for the address again with a new template, then binds them together", async () => {
        const dialog = await openDialog(makeWebhook({ config: { template: "{}" } }));
        const template = "{\n    \"message\": \"{{title}}\"\n}";
        expect(dialog.textContent).not.toContain("notification_channels.template_needs_address");
        await typeTemplate(dialog, template);
        expect(dialog.textContent).toContain("notification_channels.template_needs_address");
        await submit(dialog);

        expect(sentRoutes()).toEqual([]);
        expect(dialog.textContent).toContain("notification_channels.refusals.address-required");

        await type(textBox(dialog, "webhook-url"), "https://ntfy.example/alerts");
        expect(dialog.textContent).not.toContain("notification_channels.template_needs_address");
        await submit(dialog);
        expect(credentialsBoxes()).toHaveLength(0);
        expect(sentRoutes()).toEqual([ "PATCH notification-channels/w1", PUT_SECRET ]);
        expect(bodies("PATCH notification-channels/w1")).toEqual([
            { title: "Webhook", config: { template } }
        ]);
        expect(bodies(PUT_SECRET)).toEqual([ {
            url: "https://ntfy.example/alerts",
            label: "ntfy on the NAS",
            network: { allowPrivate: false, allowLoopback: false },
            headers: {},
            values: {},
            template,
            expected: "installation1:3"
        } ]);
    });

    it("says that a template changed elsewhere needs the address, and saves the rest", async () => {
        const dialog = await openDialog(makeWebhook({ isTemplateBound: false }));
        expect(dialog.textContent).toContain("notification_channels.template_needs_address");

        await type(textBox(dialog, "webhook-title"), "Pager");
        await type(textBox(dialog, "webhook-address-label"), "Phone");
        await submit(dialog);
        expect(sentRoutes()).toEqual([ "PATCH notification-channels/w1", PUT_SECRET ]);
        expect(bodies("PATCH notification-channels/w1")).toEqual([ { title: "Pager" } ]);
        expect(bodies(PUT_SECRET)).toEqual([ { label: "Phone", expected: "installation1:3" } ]);
    });

    it("saves an address without a password set, and explains a locked keyring", async () => {
        options.set("isPasswordSet", "false");
        const dialog = await openDialog(makeWebhook());
        await type(textBox(dialog, "webhook-address-label"), "Phone");
        await submit(dialog);
        expect(sentRoutes()).toEqual([ PUT_SECRET ]);
        expect(document.querySelector(".modal.webhook-dialog")).toBeNull();

        backend.state.routes[PUT_SECRET] = () => {
            throw JSON.stringify({ code: "keyring-locked" });
        };
        const locked = await openDialog(makeWebhook());
        await type(textBox(locked, "webhook-address-label"), "Pager");
        await submit(locked);
        expect(locked.isConnected).toBe(true);
        expect(locked.textContent).toContain("notification_channels.refusals.keyring-locked");
    });

    it("removes the address with the version that it shows", async () => {
        const dialog = await openDialog(makeWebhook());
        await act(async () => button(dialog, "remove-webhook-address")?.click());
        await settle();

        expect(credentialsBoxes()).toHaveLength(0);
        expect(sentRoutes()).toEqual([ `DELETE ${SECRET_ROUTE}` ]);
        expect(bodies(`DELETE ${SECRET_ROUTE}`)).toEqual([ { expected: "installation1:3" } ]);
    });

    it("says beside the secrets that a page without HTTPS sends them in clear text", async () => {
        Object.defineProperty(window, "isSecureContext", { value: false, configurable: true });
        const dialog = await openDialog(makeWebhook());
        expect(dialog.querySelector(".plain-http-secret-notice")?.textContent)
            .toBe("keyring.plain_http_notice");
        document.body.innerHTML = "";

        Object.defineProperty(window, "isSecureContext", { value: true, configurable: true });
        expect((await openDialog(makeWebhook())).querySelector(".plain-http-secret-notice"))
            .toBeNull();
    });

    it("sends a new address without the credentials of the old one, and says so", async () => {
        const dialog = await openDialog(makeWebhook());
        expect(entryNames(dialog, "webhook-headers")).toEqual([ "Authorization" ]);

        await type(textBox(dialog, "webhook-url"), "https://ntfy.example/alerts");
        expect(entryNames(dialog, "webhook-headers")).toEqual([]);
        expect(dialog.textContent).toContain("notification_channels.new_address");
        await type(dialog.querySelector("input[name=\"webhook-headers-name\"]"), "X-Priority");
        await type(dialog.querySelector("input[name=\"webhook-headers-value\"]"), "high");
        await act(async () => button(dialog, "webhook-headers-add")?.click());
        await submit(dialog);

        expect(sentRoutes()).toEqual([ PUT_SECRET ]);
        expect(bodies(PUT_SECRET)).toEqual([ {
            url: "https://ntfy.example/alerts",
            label: "ntfy on the NAS",
            network: { allowPrivate: false, allowLoopback: false },
            headers: { "X-Priority": "high" },
            values: {},
            template: "",
            expected: "installation1:3"
        } ]);
    });

    it("deletes a stored header on save, and drops one added in the dialog", async () => {
        const dialog = await openDialog(makeWebhook());
        await type(dialog.querySelector("input[name=\"webhook-headers-name\"]"), "X-Priority");
        await type(dialog.querySelector("input[name=\"webhook-headers-value\"]"), "high");
        await act(async () => button(dialog, "webhook-headers-add")?.click());
        const lastSection = nestedSections(dialog, "webhook-headers").at(-1);
        expect(lastSection?.querySelector("input[name=\"webhook-headers-name\"]"))
            .toBeInstanceOf(HTMLInputElement);
        expect(entryNames(dialog, "webhook-headers")).toEqual([ "Authorization", "X-Priority" ]);

        for (const entryName of [ "X-Priority", "Authorization" ]) {
            const deleteButton = entryRow(dialog, "webhook-headers", entryName)
                ?.querySelector<HTMLButtonElement>("button.bx-x");
            expect(deleteButton, entryName).toBeTruthy();
            await act(async () => deleteButton?.click());
        }
        expect(entryNames(dialog, "webhook-headers")).toEqual([]);

        await submit(dialog);
        expect(bodies(PUT_SECRET)).toEqual([
            { headers: { Authorization: null }, expected: "installation1:3" }
        ]);
    });

    it("offers each range of the local network as a nested switch, and saves them", async () => {
        const dialog = await openDialog(makeWebhook());
        expect(toggle(dialog, "webhook-allow-private")?.closest(".tn-card-section-nested"))
            .toBeInstanceOf(HTMLElement);

        await act(async () => toggle(dialog, "webhook-allow-private")?.click());
        await act(async () => toggle(dialog, "webhook-allow-loopback")?.click());
        await submit(dialog);
        expect(bodies(PUT_SECRET)).toEqual([ {
            network: { allowPrivate: true, allowLoopback: true }, expected: "installation1:3"
        } ]);
    });

    it("offers templates while the box is empty, and names the values one lacks", async () => {
        const dialog = await openDialog(makeWebhook());
        const editor = await templateEditor(dialog);
        await vi.waitFor(() => expect(editor.contentDOM.dataset.language).toBe("json"));
        expect(starters(dialog)).toBeInstanceOf(HTMLElement);

        await act(async () => button(dialog, "webhook-template-pushover")?.click());
        expect(editor.state.doc.toString()).toContain("\"token\": \"{{secret.token}}\"");
        expect(editor.state.doc.toString()).toContain("\"user\": \"{{secret.user}}\"");
        expect(dialog.querySelector(".webhook-template-missing")?.textContent)
            .toContain("\"names\":\"user\"");
        expect(starters(dialog)).toBeNull();

        await typeTemplate(dialog, "");
        expect(starters(dialog)).toBeInstanceOf(HTMLElement);
    });

    it("adds a webhook, then enters its address under the new ID", async () => {
        backend.state.routes = {
            ...backend.state.routes,
            "POST notification-channels": { channel: makeWebhook({ channelId: "n1" }) },
            "GET notification-channels/n1/secret": makeSecret({
                isSet: false, version: "installation1:0", headers: [], values: []
            })
        };
        const dialog = await openDialog(undefined);
        expect(toggle(dialog, "webhook-allow-private")).toBeNull();

        await type(textBox(dialog, "webhook-url"), "https://hooks.example/abc");
        await submit(dialog);

        expect(bodies("POST notification-channels")).toEqual([ {
            type: "webhook",
            title: "notification_channels.webhook_default_title",
            config: { template: "" }
        } ]);
        expect(bodies("PUT notification-channels/n1/secret")).toEqual([ {
            url: "https://hooks.example/abc",
            label: "",
            network: { allowPrivate: false, allowLoopback: false },
            headers: {},
            values: {},
            template: "",
            expected: "installation1:0"
        } ]);
    });

    it("saves nothing without a title or with a template that is not JSON, and closes on "
        + "cancel", async () => {
        const dialog = await openDialog(makeWebhook());
        await type(textBox(dialog, "webhook-title"), "   ");
        await submit(dialog);
        expect(sentRoutes()).toEqual([]);
        expect(notice(dialog)).toBeUndefined();

        await type(textBox(dialog, "webhook-title"), "Pager");
        await typeTemplate(dialog, "{ \"message\": ");
        await submit(dialog);
        expect(sentRoutes()).toEqual([]);
        expect(notice(dialog)).toBe("notification_channels.refusals.invalid-template");

        await act(async () => dialog.querySelector<HTMLButtonElement>(
            ".modal-footer button:not([name])")?.click());
        await settle();
        expect(document.querySelector(".modal.webhook-dialog")).toBeNull();
        expect(sentRoutes()).toEqual([]);
    });

    it("reads the address again when another device changed it meanwhile", async () => {
        backend.state.routes[PUT_SECRET] = refusal("stale-revision");
        const dialog = await openDialog(makeWebhook());
        backend.state.routes[`GET ${SECRET_ROUTE}`] = makeSecret({
            version: "installation1:4", label: "Changed elsewhere"
        });
        await type(textBox(dialog, "webhook-address-label"), "Phone");
        await submit(dialog);

        expect(notice(dialog)).toBe("notification_channels.refusals.stale-revision");
        expect(bodies(`GET ${SECRET_ROUTE}`)).toHaveLength(2);
        expect(textBox(dialog, "webhook-address-label")?.value).toBe("Changed elsewhere");
        expect(dialog.isConnected).toBe(true);
    });

    it("explains a refused removal, and drops the address that it cannot read again",
        async () => {
            const dialog = await openDialog(makeWebhook());
            backend.state.routes[`DELETE ${SECRET_ROUTE}`] = refusal("keyring-locked");
            backend.state.routes[`GET ${SECRET_ROUTE}`] = refusal("keyring-locked");
            await act(async () => button(dialog, "remove-webhook-address")?.click());
            await settle();

            expect(notice(dialog)).toBe("notification_channels.refusals.keyring-locked");
            expect(bodies(`GET ${SECRET_ROUTE}`)).toHaveLength(2);
            expect(button(dialog, "remove-webhook-address")).toBeNull();
            expect(entryNames(dialog, "webhook-headers")).toEqual([]);
        });

    it("sends a signing secret typed in, and none once its box is emptied", async () => {
        const dialog = await openDialog(makeWebhook());
        expect(dialog.textContent).toContain("notification_channels.signing_secret_unset");
        expect(checkbox(dialog, "webhook-remove-signing-secret")).toBeNull();
        await type(textBox(dialog, "webhook-signing-secret"), "s3cret");
        await submit(dialog);
        expect(bodies(PUT_SECRET)).toEqual([
            { signingSecret: "s3cret", expected: "installation1:3" }
        ]);

        const emptied = await openDialog(makeWebhook());
        await type(textBox(emptied, "webhook-address-label"), "Phone");
        await type(textBox(emptied, "webhook-signing-secret"), "s3cret");
        await type(textBox(emptied, "webhook-signing-secret"), "");
        await submit(emptied);
        expect(bodies(PUT_SECRET).at(-1)).toEqual({ label: "Phone", expected: "installation1:3" });
    });

    it("removes the stored signing secret with its checkbox, and keeps it once unchecked",
        async () => {
            backend.state.routes[`GET ${SECRET_ROUTE}`] = makeSecret({ hasSigningSecret: true });
            const dialog = await openDialog(makeWebhook());
            const field = () => textBox(dialog, "webhook-signing-secret");
            const removal = () => checkbox(dialog, "webhook-remove-signing-secret");
            expect(dialog.textContent).toContain("notification_channels.signing_secret_set");

            await type(field(), "new-secret");
            await act(async () => removal()?.click());
            expect([ field()?.disabled, field()?.value ]).toEqual([ true, "" ]);
            await act(async () => removal()?.click());
            expect([ field()?.disabled, removal()?.checked ]).toEqual([ false, false ]);
            await act(async () => removal()?.click());
            await submit(dialog);
            expect(bodies(PUT_SECRET)).toEqual([
                { signingSecret: null, expected: "installation1:3" }
            ]);
        });

    it("adds an entry with Enter once it has a name and a value, without saving", async () => {
        const dialog = await openDialog(makeWebhook());
        const field = (part: string) => dialog.querySelector<HTMLInputElement>(
            `input[name="webhook-values-${part}"]`);
        await type(field("name"), "user");
        expect((await pressKey(field("name"), "Enter")).defaultPrevented).toBe(true);
        expect(entryNames(dialog, "webhook-values")).toEqual([ "token" ]);
        expect(field("name")?.value).toBe("user");

        await type(field("value"), "u1");
        expect((await pressKey(field("value"), "a")).defaultPrevented).toBe(false);
        expect(entryNames(dialog, "webhook-values")).toEqual([ "token" ]);
        await pressKey(field("value"), "Enter");
        expect(entryNames(dialog, "webhook-values")).toEqual([ "token", "user" ]);
        expect([ field("name")?.value, field("value")?.value ]).toEqual([ "", "" ]);

        // A name that the address has takes the new value, and is listed once.
        await type(field("name"), "token");
        await type(field("value"), "t2");
        await pressKey(field("name"), "Enter");
        expect(entryNames(dialog, "webhook-values")).toEqual([ "token", "user" ]);
        expect(entryState(dialog, "webhook-values", "token"))
            .toBe("notification_channels.entry_new_value");
        expect(entryState(dialog, "webhook-values", "user"))
            .toBe("notification_channels.entry_new");
        expect(sentRoutes()).toEqual([]);

        await submit(dialog);
        expect(bodies(PUT_SECRET)).toEqual([
            { values: { user: "u1", token: "t2" }, expected: "installation1:3" }
        ]);
    });

    it("names the secret values that the template lacks, as entries are added and deleted",
        async () => {
            const template = "{\"token\": \"{{secret.token}}\", \"user\": \"{{secret.user}}\"}";
            const dialog = await openDialog(makeWebhook({ config: { template } }));
            const missing = () => dialog.querySelector(".webhook-template-missing")?.textContent;
            expect(missing())
                .toBe("notification_channels.template_missing_values {\"names\":\"user\"}");

            await type(dialog.querySelector("input[name=\"webhook-values-name\"]"), "user");
            await type(dialog.querySelector("input[name=\"webhook-values-value\"]"), "u1");
            await act(async () => button(dialog, "webhook-values-add")?.click());
            expect(missing()).toBeUndefined();

            const deleteButton = entryRow(dialog, "webhook-values", "token")
                ?.querySelector<HTMLButtonElement>("button.bx-x");
            expect(deleteButton).toBeTruthy();
            await act(async () => deleteButton?.click());
            expect(missing())
                .toBe("notification_channels.template_missing_values {\"names\":\"token\"}");
        });
});

describe("a webhook on another instance", () => {
    it("shows the template read-only, says where the address is set, asks nothing", async () => {
        Object.defineProperty(window, "isSecureContext", { value: false, configurable: true });
        const template = "{\"message\": \"{{title}}\"}";
        const dialog = await openDialog(makeWebhook({ config: { template } }), false);

        expect(dialog.querySelector(".webhook-template-box")).toBeNull();
        expect(dialog.querySelector(".webhook-template-text code")?.textContent).toBe(template);
        expect(dialog.textContent).toContain("notification_channels.address_set_elsewhere");
        // No field of this dialog takes a secret here.
        expect(dialog.querySelector(".plain-http-secret-notice")).toBeNull();

        await type(textBox(dialog, "webhook-title"), "Pager");
        await submit(dialog);
        expect(credentialsBoxes()).toHaveLength(0);
        expect(sentRoutes()).toEqual([ "PATCH notification-channels/w1" ]);
        expect(bodies("PATCH notification-channels/w1")).toEqual([ { title: "Pager" } ]);
    });

    it("says that no address is set and that the default template applies, and saves the "
        + "settings of an enabled webhook", async () => {
        const dialog = await openDialog(makeWebhook({
            isAddressSet: false, state: "enabled", activationId: "a1"
        }), false);
        expect(dialog.textContent).toContain("notification_channels.address_unset_elsewhere");
        expect(dialog.textContent).toContain("notification_channels.template_default");
        expect(dialog.querySelector(".webhook-template-text")).toBeNull();

        await choose(select(dialog, "notification-channel-protected-notes"), "public");
        await submit(dialog);
        expect(sentRoutes()).toEqual([ "PATCH notification-channels/w1/settings" ]);
        expect(bodies("PATCH notification-channels/w1/settings")).toEqual([ {
            expected: { activationId: "a1", recordIds: [] }, protectedNotes: "public"
        } ]);
    });
});

describe("getSecretChange", () => {
    it("sends what changed, the template only with a URL, and nothing for no change", () => {
        const secret = makeSecret();
        const edit = {
            url: "", label: "ntfy on the NAS", headers: {}, values: {},
            network: { allowPrivate: false, allowLoopback: false }
        };

        expect(getSecretChange(edit, secret, "{}")).toBeNull();
        expect(getSecretChange({ ...edit, label: "Phone", values: { token: null } }, secret, "{}"))
            .toEqual({ label: "Phone", values: { token: null } });
        expect(getSecretChange({ ...edit, url: " https://hooks.example/a " }, secret, "{}"))
            .toEqual({
                url: "https://hooks.example/a", label: "ntfy on the NAS",
                network: { allowPrivate: false, allowLoopback: false }, headers: {}, values: {},
                template: "{}"
            });
        // Without an address, only a URL makes one.
        expect(getSecretChange({ ...edit, label: "Phone" }, makeSecret({ isSet: false }), "{}"))
            .toBeNull();
    });

    it("sends a signing secret and its removal, and leaves removals out of a new address", () => {
        const secret = makeSecret();
        const edit = {
            url: "", label: "ntfy on the NAS", headers: {}, values: {},
            network: { allowPrivate: false, allowLoopback: false }
        };

        expect(getSecretChange({ ...edit, signingSecret: null }, secret, "{}"))
            .toEqual({ signingSecret: null });
        expect(getSecretChange({
            ...edit, url: "https://hooks.example/a", signingSecret: "s3cret",
            headers: { Authorization: null, "X-Priority": "high" }, values: { token: null }
        }, secret, "{}")).toEqual({
            url: "https://hooks.example/a", label: "ntfy on the NAS",
            network: { allowPrivate: false, allowLoopback: false },
            headers: { "X-Priority": "high" }, values: {}, template: "{}",
            signingSecret: "s3cret"
        });
        // A secret without a label compares as an empty label.
        expect(getSecretChange({ ...edit, label: "" }, makeSecret({ label: undefined }), "{}"))
            .toBeNull();
    });
});

/** Opens the dialog and returns its element, which `portal` puts on `document.body`. */
async function openDialog(channel: NotificationChannelView | undefined, isForwarding = true) {
    let container: HTMLElement | undefined;
    await act(async () => {
        container = renderInto(
            <WebhookDialog
                channel={channel}
                forwarding={makeForwarding({ isForwardingInstance: isForwarding })}
                onChanged={vi.fn()}
                onClosed={vi.fn()}
            />
        );
    });
    await settle();
    const dialog = document.querySelector<HTMLElement>(".modal.webhook-dialog");
    if (!container || !dialog || container.contains(dialog)) {
        throw new Error("The dialog was not rendered on the body");
    }
    return dialog;
}

async function settle() {
    for (let round = 0; round < 3; round++) {
        await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    }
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

function textBox(container: HTMLElement, name: string) {
    return container.querySelector<HTMLInputElement>(`input[id^="${name}"]`);
}

function toggle(container: HTMLElement, name: string) {
    return container.querySelector<HTMLInputElement>(
        `input.switch-toggle[id^="${name}-unique-"]`);
}

/** The editor of the body template, once its module has loaded. */
async function templateEditor(container: HTMLElement) {
    return await vi.waitFor(() => {
        const element = container.querySelector<HTMLElement>(".webhook-template-box .cm-editor");
        const editor = element && VanillaCodeMirror.findFromDOM(element);
        if (!editor) {
            throw new Error("The template editor has not loaded");
        }
        return editor;
    });
}

async function typeTemplate(container: HTMLElement, template: string) {
    const editor = await templateEditor(container);
    await act(async () => editor.dispatch({
        changes: { from: 0, to: editor.state.doc.length, insert: template }
    }));
}

/** The templates to start from, inside the box of the template. */
function starters(container: HTMLElement) {
    return container.querySelector(".webhook-template-box > .webhook-template-starters");
}

/** The nested sections under the option row of `name`: one per entry, then the one adding one. */
function nestedSections(container: HTMLElement, name: string) {
    const sections: Element[] = [];
    let section = container.querySelector(`.${name}`)?.nextElementSibling;
    while (section?.classList.contains("tn-card-section-nested")) {
        sections.push(section);
        section = section.nextElementSibling;
    }
    return sections;
}

function entryNames(container: HTMLElement, name: string) {
    return nestedSections(container, name).flatMap((section) => {
        const code = section.querySelector("code");
        return code ? [ code.textContent ] : [];
    });
}

function entryRow(container: HTMLElement, name: string, entryName: string) {
    return nestedSections(container, name)
        .find((section) => section.querySelector("code")?.textContent === entryName);
}

function credentialsBoxes() {
    return [ ...document.querySelectorAll<HTMLInputElement>(".credentials-modal input") ];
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

async function submit(container: HTMLElement) {
    await act(async () => container.querySelector("form")?.requestSubmit());
    await settle();
}

/** A route that refuses with a code: the server mock throws the JSON body of the refusal. */
function refusal(code: string) {
    return () => {
        throw JSON.stringify({ code });
    };
}

function notice(container: HTMLElement) {
    return [ ...container.querySelectorAll(".modal-body > .admonition.caution") ]
        .map(({ textContent }) => textContent).at(-1);
}

function select(container: HTMLElement, name: string) {
    return container.querySelector<HTMLSelectElement>(`select[id^="${name}-unique-"]`);
}

function checkbox(container: HTMLElement, name: string) {
    return container.querySelector<HTMLInputElement>(
        `input.form-check-input[id^="${name}-unique-"]`);
}

function entryState(container: HTMLElement, name: string, entryName: string) {
    return entryRow(container, name, entryName)
        ?.querySelector(".webhook-secret-entry-state")?.textContent;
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

/** Presses a key in a field, and returns the event, which the field can cancel. */
async function pressKey(field: HTMLInputElement | null, key: string) {
    if (!field) {
        throw new Error("No field");
    }
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
    await act(async () => {
        field.dispatchEvent(event);
    });
    return event;
}
