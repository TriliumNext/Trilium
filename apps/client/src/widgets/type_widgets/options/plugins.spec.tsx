import type { PluginManagementResponse } from "@triliumnext/commons";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
    const response: { current: unknown } = { current: { pluginsEnabled: true, plugins: [] } };

    return {
        response,
        get: vi.fn(async (url: string) => {
            if (url === "plugins/management") return response.current;
            if (url === "keyboard-actions") return [];
            return {};
        }),
        patch: vi.fn(async () => undefined),
        remove: vi.fn(async () => undefined),
        upload: vi.fn(async () => ({ id: "music_sheet", name: "Music Sheet", version: "2.0.0" })),
        confirm: vi.fn(async () => true),
        showMessage: vi.fn(),
        showError: vi.fn(),
        reloadFrontendApp: vi.fn(),
        triggerCommand: vi.fn(),
        electron: false
    };
});

vi.mock("../../../services/server", () => ({
    default: { get: mocks.get, patch: mocks.patch, remove: mocks.remove, upload: mocks.upload }
}));
vi.mock("../../../services/dialog", () => ({ default: { confirm: mocks.confirm } }));
vi.mock("../../../services/toast", () => ({ default: { showMessage: mocks.showMessage, showError: mocks.showError } }));
vi.mock("../../../services/utils", async (importOriginal) => ({
    ...(await importOriginal<object>()),
    reloadFrontendApp: mocks.reloadFrontendApp,
    isElectron: () => mocks.electron
}));
vi.mock("../../../components/app_context", () => ({ default: { triggerCommand: mocks.triggerCommand } }));
vi.mock("../../../services/i18n", () => ({
    t: (key: string, options?: Record<string, unknown>) => options ? `${key} ${JSON.stringify(options)}` : key
}));
vi.mock("./components/OptionsPageHeader", () => ({
    default: ({ below }: { below?: preact.ComponentChildren }) => <div className="header-stub">{below}</div>
}));

import PluginSettings from "./plugins";

let host: HTMLElement;

beforeEach(() => {
    mocks.response.current = { pluginsEnabled: true, plugins: [] };
    mocks.electron = false;
    host = document.body.appendChild(document.createElement("div"));
});

afterEach(() => {
    render(null, host);
    document.body.innerHTML = "";
    vi.clearAllMocks();
});

async function open() {
    await act(async () => {
        render(<PluginSettings />, host);
    });
}

const rows = () => [ ...host.querySelectorAll(".tn-card-option") ];
const fileInput = () => host.querySelector<HTMLInputElement>(".header-stub input[type='file']");

async function chooseFile(file: File) {
    const input = fileInput();
    expect(input).not.toBeNull();
    if (!input) return;
    Object.defineProperty(input, "files", { value: [ file ], configurable: true });
    await act(async () => {
        input.dispatchEvent(new Event("change", { bubbles: true }));
    });
}

describe("the plugin settings", () => {
    it("explains how to enable plugins in a placeholder, and offers nothing else, while the config disables them", async () => {
        mocks.response.current = { pluginsEnabled: false, plugins: [] } satisfies PluginManagementResponse;
        await open();

        expect(host.querySelector(".no-items")?.textContent).toBe("plugin_settings.disabled_in_config");
        expect(host.querySelector("button[name='install-plugin-button']")).toBeNull();
        expect(host.querySelector(".tn-card")).toBeNull();
    });

    it("points to the security settings on the desktop, where plugins are enabled with a switch", async () => {
        mocks.response.current = { pluginsEnabled: false, plugins: [] } satisfies PluginManagementResponse;
        mocks.electron = true;
        await open();

        const placeholder = host.querySelector(".no-items");
        expect(placeholder?.textContent).toContain("plugin_settings.disabled_on_desktop");
        const button = placeholder?.querySelector("button");
        expect(button?.textContent).toContain("plugin_settings.open_security_settings");
        await act(async () => button?.click());
        expect(mocks.triggerCommand).toHaveBeenCalledWith("showOptions", { section: "_optionsSecurity" });
    });

    it("says that no plugin is installed, and installs one from a chosen file", async () => {
        await open();
        expect(host.querySelector(".no-items")).not.toBeNull();
        expect(fileInput()?.accept).toBe(".triliumplugin");

        const file = new File([ "zip" ], "music.triliumplugin");
        await chooseFile(file);

        expect(mocks.upload).toHaveBeenCalledWith("plugins", file, undefined, "POST");
        expect(mocks.showMessage).toHaveBeenCalledWith(expect.stringContaining("\"version\":\"2.0.0\""));
        expect(host.querySelector(".admonition.plugin-settings-reload")).not.toBeNull();
    });

    it("shows the message of the server when a package is refused", async () => {
        mocks.upload.mockRejectedValueOnce({ status: 400, responseText: JSON.stringify({ message: "no 'index.js'" }) });
        await open();

        await chooseFile(new File([ "zip" ], "broken.triliumplugin"));

        expect(mocks.showError).toHaveBeenCalledWith(expect.stringContaining("no 'index.js'"));
    });

    it("lists each plugin with its state, and disables, enables and removes the one acted on", async () => {
        mocks.response.current = {
            pluginsEnabled: true,
            plugins: [
                { manifest: { id: "drawio", name: "Draw.io", version: "1.0.0", apiVersion: 1 }, disabled: false },
                {
                    manifest: {
                        id: "music_sheet", name: "Music Sheet", version: "0.1.0", apiVersion: 1,
                        noteTypes: [ { mime: "text/vnd.abc", title: "Music Sheet" } ]
                    },
                    disabled: true
                }
            ]
        } satisfies PluginManagementResponse;
        await open();

        expect(rows().map((row) => row.querySelector(".tn-card-option-title")?.textContent)).toEqual([ "Draw.io", "Music Sheet" ]);
        expect(rows()[1].querySelector(".tn-card-option-description")?.textContent).toContain("Music Sheet");
        expect(rows()[1].classList.contains("plugin-disabled")).toBe(true);
        const toggles = rows().map((row) => row.querySelector<HTMLInputElement>("input.switch-toggle"));
        expect(toggles.map((toggle) => toggle?.checked)).toEqual([ true, false ]);
        expect(host.querySelector(".admonition.plugin-settings-reload")).toBeNull();

        await act(async () => {
            toggles[0]?.dispatchEvent(new Event("input", { bubbles: true }));
        });
        expect(mocks.patch).toHaveBeenCalledWith("plugins/drawio", { disabled: true });
        await act(async () => {
            toggles[1]?.dispatchEvent(new Event("input", { bubbles: true }));
        });
        expect(mocks.patch).toHaveBeenCalledWith("plugins/music_sheet", { disabled: false });

        const reload = host.querySelector<HTMLButtonElement>(".admonition.plugin-settings-reload button");
        await act(async () => reload?.click());
        expect(mocks.reloadFrontendApp).toHaveBeenCalled();

        mocks.confirm.mockResolvedValueOnce(false);
        const remove = rows()[1].querySelector<HTMLButtonElement>("button.destructive-action-icon");
        await act(async () => remove?.click());
        expect(mocks.remove).not.toHaveBeenCalled();

        await act(async () => remove?.click());
        expect(mocks.confirm).toHaveBeenLastCalledWith(expect.stringContaining("Music Sheet"));
        expect(mocks.remove).toHaveBeenCalledWith("plugins/music_sheet");
    });
});
