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
