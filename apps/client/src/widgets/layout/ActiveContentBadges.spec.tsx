import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import FNote from "../../entities/fnote";

const shownNote = vi.hoisted(() => ({ current: null as FNote | null }));
vi.mock("../react/hooks/note_context", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../react/hooks/note_context")>()),
    useNoteContext: () => ({ note: shownNote.current })
}));

// i18next is not initialized under test, where t() answers with an empty string; echoing the key
// back lets the assertions name the menu item. The translations are loaded after this module is, as
// a layout that imports the badges statically loads it before `initLocale()` has run.
const i18n = vi.hoisted(() => ({ isLoaded: false }));
vi.mock("../../services/i18n", () => ({
    t: (key: string) => (i18n.isLoaded ? key : "")
}));

vi.mock("../../services/utils", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../services/utils")>()),
    isElectron: () => true
}));

import Component from "../../components/component";
import attributes from "../../services/attributes";
import LoadResults from "../../services/load_results";
import { buildNote } from "../../test/easy-froca";
import * as helpButton from "../react/HelpButton";
import { ParentComponent } from "../react/react_utils";
import { ActiveContentBadges } from "./ActiveContentBadges";

const TRILIUM_API_DOCS = "code_buttons.trilium_api_docs_button_title";
const ELECTRON_API_DOCS = "code_buttons.electron_api_docs_button_title";

describe("ActiveContentBadges", () => {
    beforeAll(() => {
        i18n.isLoaded = true;
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("words the badge and its menu in the translations loaded after its module", async () => {
        const { title, items } = await openBadge({});
        expect(title).toBe("active_content_badges.type_frontend_script");
        expect(items).toEqual(expect.arrayContaining([
            "active_content_badges.menu_execute_now",
            "active_content_badges.menu_run",
            "active_content_badges.menu_change_to_widget"
        ]));
    });

    it("links the API docs from every script that runs in the frontend, widgets included", async () => {
        expect(await menuItems({})).toEqual(expect.arrayContaining([ TRILIUM_API_DOCS, ELECTRON_API_DOCS ]));
        expect(await menuItems({ "#widget": "" })).toEqual(expect.arrayContaining([ TRILIUM_API_DOCS, ELECTRON_API_DOCS ]));

        const backendItems = await menuItems({}, "backend");
        expect(backendItems).toContain(TRILIUM_API_DOCS);
        expect(backendItems).not.toContain(ELECTRON_API_DOCS);
    });

    it("switches the code of a script note and leaves the labels of a reminder alone", async () => {
        const toggle = vi.spyOn(attributes, "toggleDangerousAttribute")
            .mockResolvedValue(undefined);
        const cases: { labels: Record<string, string>; willEnable: boolean }[] = [
            {
                labels: { "#run": "frontendStartup", "#reminder": "",
                    "#reminder:description": "Call", "#notificationGroup": "Work" },
                willEnable: false
            },
            {
                labels: { "#disabled:run": "frontendStartup", "#disabled:reminder": "",
                    "#disabled:notificationGroup": "Work" },
                willEnable: true
            }
        ];
        for (const { labels, willEnable } of cases) {
            toggle.mockClear();
            shownNote.current = buildNote({
                title: "Script", type: "code", mime: "application/javascript;env=frontend",
                ...labels
            });
            const host = document.createElement("div");
            document.body.appendChild(host);
            act(() => render(<ActiveContentBadges />, host));

            const input = host.querySelector<HTMLInputElement>(".switch-toggle");
            if (!input) throw new Error("expected the switch of the script to render");
            act(() => input.click());

            await vi.waitFor(() => expect(toggle).toHaveBeenCalled());
            expect(toggle.mock.calls.map(([ , type, name, isOn ]) => [ type, name, isOn ]))
                .toEqual([ [ "label", "run", willEnable ] ]);
            act(() => render(null, host));
            host.remove();
        }
        toggle.mockRestore();
    });

    it("names each kind of active content, disabled where its label is", async () => {
        const js = (env: string) => `application/javascript;env=${env}`;
        const cases: [ Partial<Parameters<typeof buildNote>[0]>, string, boolean | null ][] = [
            // The note, its badge, and whether its switch is on, or `null` without a switch.
            [ { type: "render", "~renderNote": "any" }, "render_note", null ],
            [ { type: "webView" }, "web_view", null ],
            [ { type: "code", mime: js("backend"), "#run": "daily" }, "backend_script", true ],
            [ { type: "code", mime: js("backend") }, "backend_script", null ],
            [ { type: "code", mime: js("backend"), "#customRequestHandler": "x" },
                "custom_request_handler", true ],
            [ { type: "code", mime: js("backend"), "#disabled:customRequestHandler": "x" },
                "custom_request_handler", false ],
            [ { type: "code", mime: js("frontend"), "#disabled:run": "frontendStartup" },
                "frontend_script", false ],
            [ { type: "code", mime: "text/css", "#appCss": "" }, "app_css", true ],
            [ { type: "code", mime: "text/css", "#disabled:appTheme": "x" }, "app_theme", false ],
            [ { type: "file", "#iconPack": "x" }, "icon_pack", true ]
        ];
        for (const [ def, kind, isEnabled ] of cases) {
            shownNote.current = buildNote({ title: kind, ...def });
            const host = document.createElement("div");
            act(() => render(<ActiveContentBadges />, host));
            const badge = host.querySelector(".active-content-badge");
            expect(badge?.textContent, kind).toContain(`active_content_badges.type_${kind}`);
            const toggle = host.querySelector<HTMLInputElement>(".switch-toggle");
            expect(toggle?.checked ?? null, kind).toBe(isEnabled);
            if (toggle) expect(badge?.classList.contains("disabled"), kind).toBe(!isEnabled);
            act(() => render(null, host));
        }

        shownNote.current = buildNote({ title: "Plain", type: "text" });
        const host = document.createElement("div");
        act(() => render(<ActiveContentBadges />, host));
        expect(host.querySelector(".active-content-badge")).toBeNull();
        act(() => render(null, host));
    });

    it("turns a script into a widget and back, and opens the pages of its docs", async () => {
        const setLabel = vi.spyOn(attributes, "setLabel").mockResolvedValue(undefined);
        const removeLabel = vi.spyOn(attributes, "removeOwnedLabelByName").mockResolvedValue(true);
        const openHelp = vi.spyOn(helpButton, "openHelpPageFor").mockReturnValue(undefined);

        await openBadge({}, "frontend", "active_content_badges.menu_change_to_widget");
        expect(setLabel).toHaveBeenCalledWith(shownNote.current?.noteId, "widget");

        await openBadge({ "#widget": "" }, "frontend",
            "active_content_badges.menu_change_to_frontend_script");
        expect(removeLabel.mock.calls.map(([ , name ]) => name))
            .toEqual([ "widget", "disabled:widget" ]);

        const pages: string[] = [];
        const docs = [ "active_content_badges.menu_docs", TRILIUM_API_DOCS, ELECTRON_API_DOCS ];
        for (const row of docs) {
            await openBadge({}, "frontend", row);
            pages.push(openHelp.mock.lastCall?.[0] ?? "");
        }
        expect(new Set(pages).size).toBe(3);
        expect(pages.every((page) => /^\w{12}$/.test(page))).toBe(true);
    });

    it("follows a label added to the note it stands on", async () => {
        const note = buildNote({ title: "Style", type: "code", mime: "text/css" });
        shownNote.current = note;
        const parent = new Component();
        const host = document.createElement("div");
        act(() => render(
            <ParentComponent.Provider value={parent}>
                <ActiveContentBadges />
            </ParentComponent.Provider>,
            host
        ));
        expect(host.querySelector(".active-content-badge")).toBeNull();

        vi.spyOn(note, "hasLabel").mockImplementation((name) => name === "appCss");
        const reload = (noteId: string) => act(async () => {
            const loadResults = new LoadResults([ {
                entityName: "attributes", entityId: "css",
                entity: { attributeId: "css", noteId, type: "label", name: "appCss" }
            } as never ]);
            loadResults.addAttribute("css", "cid");
            await parent.handleEvent("entitiesReloaded", { loadResults });
        });
        await reload(buildNote({ title: "Another" }).noteId);
        expect(host.querySelector(".active-content-badge")).toBeNull();
        await reload(note.noteId);
        expect(host.querySelector(".active-content-badge")).not.toBeNull();
        act(() => render(null, host));
    });

    async function menuItems(...args: Parameters<typeof openBadge>) {
        return (await openBadge(...args)).items;
    }

    async function openBadge(
        labels: Record<`#${string}`, string>, env: "frontend" | "backend" = "frontend",
        rowToPress?: string
    ) {
        shownNote.current = buildNote({ title: "Script", type: "code", mime: `application/javascript;env=${env}`, ...labels });
        const host = document.createElement("div");
        document.body.appendChild(host);
        act(() => render(
            <ParentComponent.Provider value={new Component()}>
                <ActiveContentBadges />
            </ParentComponent.Provider>, host));

        const toggle = host.querySelector<HTMLButtonElement>(".dropdown-active-content-badge button");
        if (!toggle) throw new Error("expected the badge's toggle to render");
        const title = toggle.textContent?.trim();
        act(() => {
            toggle.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
            toggle.click();
        });
        // The items of the type itself load on demand, above the links to the docs.
        const items = await vi.waitFor(() => {
            const items = [ ...document.querySelectorAll(".tn-popup .dropdown-item") ].map((item) => item.textContent?.trim());
            expect(items.indexOf("active_content_badges.menu_docs")).toBeGreaterThan(0);
            return items;
        });

        if (rowToPress) {
            const row = [ ...document.querySelectorAll<HTMLElement>(".tn-popup .dropdown-item") ]
                .find((item) => item.textContent?.trim() === rowToPress);
            if (!row) throw new Error(`No row "${rowToPress}"`);
            act(() => row.click());
        }

        act(() => render(null, host));
        host.remove();
        return { title, items };
    }
});
