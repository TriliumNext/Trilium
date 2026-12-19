import type { PluginManagementResponse } from "@triliumnext/commons";
import { strToU8, zipSync } from "fflate";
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
        electron: false,
        standalone: false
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
    isElectron: () => mocks.electron,
    get isStandalone() { return mocks.standalone; }
}));
vi.mock("../../../components/app_context", () => ({ default: { triggerCommand: mocks.triggerCommand } }));
vi.mock("../../../services/i18n", () => ({
    t: (key: string, options?: Record<string, unknown>) => options ? `${key} ${JSON.stringify(options)}` : key
}));
// The real one opens through jQuery and Bootstrap, which happy-dom cannot carry.
vi.mock("../../react/Modal", () => ({
    default: ({ className, show, footer, children }: {
        className?: string;
        show?: boolean;
        footer?: preact.ComponentChildren;
        children?: preact.ComponentChildren;
    }) => (show
        ? <div className={`modal ${className ?? ""}`}>
            <div className="modal-body">{children}</div>
            <div className="modal-footer">{footer}</div>
        </div>
        : null)
}));
vi.mock("./components/OptionsPageHeader", () => ({
    default: ({ below }: { below?: preact.ComponentChildren }) => <div className="header-stub">{below}</div>
}));

import PluginSettings from "./plugins";

let host: HTMLElement;

beforeEach(() => {
    mocks.response.current = { pluginsEnabled: true, plugins: [] };
    mocks.electron = false;
    mocks.standalone = false;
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

const MUSIC_SHEET = {
    id: "music_sheet", name: "Music Sheet", version: "2.0.0", apiVersion: 1,
    noteTypes: [ { mime: "text/vnd.abc", title: "Music Sheet", extensions: [ "abc" ], editor: "split", print: "src/print.ts" } ],
    permissions: [ "downloads" ],
    resources: [
        { id: "soundfont", file: "vendor/soundfont.zip" },
        {
            id: "editor", title: "Editor", description: "Edits offline.", license: "Apache-2.0", work: "Example",
            author: "Example Ltd", homepage: "https://example.com/", url: "https://cdn.example.com/editor.zip",
            size: 2048, sha256: "a".repeat(64)
        }
    ]
};

function pluginPackage(manifest: object) {
    return new File([ zipSync({ "manifest.json": strToU8(JSON.stringify(manifest)), "index.js": strToU8("") }) ], "music.triliumplugin");
}

const dialog = () => host.querySelector(".modal.plugin-install-dialog");
const confirmButton = () => host.querySelector<HTMLButtonElement>("button[name='confirm-plugin-install']");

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

    it("points to the security settings on the desktop and in a browser, where plugins are enabled with a switch", async () => {
        mocks.response.current = { pluginsEnabled: false, plugins: [] } satisfies PluginManagementResponse;
        for (const build of [ "electron", "standalone" ] as const) {
            mocks.electron = build === "electron";
            mocks.standalone = build === "standalone";
            await open();

            const placeholder = host.querySelector(".no-items");
            expect(placeholder?.textContent).toContain("plugin_settings.disabled_in_settings");
            const button = placeholder?.querySelector("button");
            expect(button?.textContent).toContain("plugin_settings.open_security_settings");
            await act(async () => button?.click());
            expect(mocks.triggerCommand).toHaveBeenLastCalledWith("showOptions", { section: "_optionsSecurity" });
            await act(async () => render(null, host));
        }
    });

    it("says that no plugin is installed, and installs a chosen package only once its manifest is confirmed", async () => {
        await open();
        expect(host.querySelector(".no-items")).not.toBeNull();
        expect(fileInput()?.accept).toBe(".triliumplugin");

        const file = pluginPackage(MUSIC_SHEET);
        await chooseFile(file);
        await vi.waitFor(() => expect(dialog()).not.toBeNull());

        const text = dialog()?.textContent ?? "";
        for (const expected of [ "Music Sheet", "music_sheet", "text/vnd.abc", ".abc", "install_dialog.split_editor",
            "install_dialog.permission_downloads_title", "install_dialog.permission_downloads",
            "install_dialog.bundled_resource", "vendor/soundfont.zip", "Edits offline.", "cdn.example.com" ]) {
            expect(text).toContain(expected);
        }
        expect(dialog()?.querySelector(".plugin-install-notice-warning")).toBeNull();
        expect(dialog()?.querySelector(".plugin-install-item .bx-download")).not.toBeNull();
        expect(dialog()?.querySelector(".plugin-install-notice-note")).not.toBeNull();
        expect(text).toContain("install_dialog.offline");
        expect(text).not.toContain("install_dialog.online");
        expect(confirmButton()?.textContent).toContain("install_dialog.install");
        expect(mocks.upload).not.toHaveBeenCalled();

        await act(async () => confirmButton()?.click());
        expect(dialog()).toBeNull();
        expect(mocks.upload).toHaveBeenCalledWith("plugins", file, undefined, "POST");
        expect(mocks.showMessage).toHaveBeenCalledWith(expect.stringContaining("\"version\":\"2.0.0\""));
        await vi.waitFor(() => expect(host.querySelector(".admonition.plugin-settings-reload")).not.toBeNull());
    });

    it("warns that an installed plugin is replaced, and uploads nothing when canceled", async () => {
        mocks.response.current = {
            pluginsEnabled: true,
            plugins: [ { manifest: { ...MUSIC_SHEET, version: "1.0.0" } as never, disabled: true } ]
        } satisfies PluginManagementResponse;
        await open();

        await chooseFile(pluginPackage({ ...MUSIC_SHEET, permissions: [ "network" ] }));
        await vi.waitFor(() => expect(dialog()).not.toBeNull());

        // Internet access has an entry of its own, so the list of permissions leaves it out.
        const notices = [ ...(dialog()?.querySelectorAll(".plugin-install-notice") ?? []) ].map((notice) => notice.textContent);
        expect(notices).toContain("plugin_settings.install_dialog.online");
        expect(notices).toContain("plugin_settings.install_dialog.no_other_permissions");
        expect(dialog()?.querySelector(".plugin-install-item .bx-download")).toBeNull();

        const warning = [ ...(dialog()?.querySelectorAll(".plugin-install-notice-warning") ?? []) ]
            .find((notice) => notice.textContent?.includes("install_dialog.replace_version"))?.textContent;
        expect(warning).toContain("install_dialog.replace_version");
        expect(warning).toContain("\"installedVersion\":\"1.0.0\"");
        expect(warning).toContain("install_dialog.stays_disabled");
        expect(confirmButton()?.textContent).toContain("install_dialog.replace");

        const cancel = [ ...(dialog()?.querySelectorAll(".modal-footer button") ?? []) ]
            .find((button) => button.textContent?.includes("install_dialog.cancel"));
        await act(async () => (cancel as HTMLButtonElement | undefined)?.click());
        expect(dialog()).toBeNull();
        expect(mocks.upload).not.toHaveBeenCalled();
    });

    it("refuses a file that is no plugin package before uploading it, and shows the server's refusal after", async () => {
        await open();

        await chooseFile(new File([ "not a zip" ], "broken.triliumplugin"));
        await vi.waitFor(() => expect(mocks.showError).toHaveBeenCalledWith(expect.stringContaining("install_dialog.not_a_package")));
        expect(dialog()).toBeNull();

        await chooseFile(pluginPackage({ ...MUSIC_SHEET, apiVersion: 99 }));
        await vi.waitFor(() => expect(mocks.showError).toHaveBeenCalledWith(expect.stringContaining("apiVersion")));
        expect(dialog()).toBeNull();

        mocks.upload.mockRejectedValueOnce({ status: 400, responseText: JSON.stringify({ message: "no 'index.js'" }) });
        await chooseFile(pluginPackage(MUSIC_SHEET));
        await vi.waitFor(() => expect(dialog()).not.toBeNull());
        await act(async () => confirmButton()?.click());
        expect(mocks.showError).toHaveBeenCalledWith(expect.stringContaining("no 'index.js'"));
        expect(mocks.upload).toHaveBeenCalledTimes(1);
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
