import { afterEach, describe, expect, it, vi } from "vitest";

import {
    applyNotePreset, applyTemplate, getNotePresetItems, getTemplateAttributes, notePresetOptions
} from "./note_presets.js";
import server from "./server.js";

vi.mock("./i18n.js", () => ({
    t: (key: string) => key
}));

afterEach(() => {
    vi.restoreAllMocks();
});

const BACKEND_MIME = "application/javascript;env=backend";

describe("notePresetOptions", () => {
    it("gives each preset its language and an owned label, and a widget its skeleton", () => {
        expect(notePresetOptions(undefined)).toEqual({});
        expect(notePresetOptions("appCss")).toEqual({
            type: "code",
            mime: "text/css",
            content: "",
            attributes: [ { type: "label", name: "appCss", value: "" } ]
        });
        expect(notePresetOptions("backendScript")).toEqual({
            type: "code", mime: BACKEND_MIME, content: "", attributes: []
        });

        const widget = notePresetOptions("widget");
        expect(widget).toMatchObject({
            type: "code",
            mime: "text/jsx",
            attributes: [ { type: "label", name: "widget", value: "" } ]
        });
        expect(widget.content).toContain(`import { defineWidget } from "trilium:preact";`);
        expect(widget.content).toContain(`parent: "center-pane"`);
        expect(widget.content).toContain("<span>note_types.widget-preset-sample</span>");
    });
});

describe("getNotePresetItems", () => {
    it("offers one row per preset, carrying the command and what the row creates", () => {
        const row = (notePreset: string, title: string, uiIcon: string, mime: string) =>
            ({ title, uiIcon, command: "insertChildNote", type: "code", mime, notePreset });

        expect(getNotePresetItems("insertChildNote")).toEqual([
            row("appCss", "active_content_badges.type_app_css", "bx bxs-file-css", "text/css"),
            row("widget", "active_content_badges.type_widget", "bx bxs-widget", "text/jsx"),
            row("backendScript", "active_content_badges.type_backend_script", "bx bx-server",
                BACKEND_MIME)
        ]);
    });
});

describe("applyNotePreset", () => {
    it("switches the type, then writes the content and the label, if any", async () => {
        const put = vi.spyOn(server, "put").mockResolvedValue({});

        await applyNotePreset("someNote", "widget");
        expect(put.mock.calls.map(([ url ]) => url)).toEqual([
            "notes/someNote/type", "notes/someNote/data", "notes/someNote/set-attribute"
        ]);
        expect(put.mock.calls[0][1]).toEqual({ type: "code", mime: "text/jsx" });
        expect(put.mock.calls[1][1]).toEqual({ content: expect.stringContaining("defineWidget") });
        expect(put.mock.calls[2][1]).toMatchObject({ type: "label", name: "widget", value: "" });

        put.mockClear();
        await applyNotePreset("someNote", "backendScript");
        expect(put).toHaveBeenCalledExactlyOnceWith(
            "notes/someNote/type", { type: "code", mime: BACKEND_MIME });
    });
});

describe("the attributes of a note made from a template", () => {
    const DUE = { type: "label", name: "due", value: "", isInheritable: true };
    const viewType = (value: string) => ({ type: "label", name: "viewType", value });

    it("give a collection its own view type, above an ancestor's inheritable one", () => {
        // A task list under a `#viewType(inheritable)=list` parent is still drawn as tasks,
        // and likewise for every other collection template.
        const collections: [ string, string ][] = [
            [ "_template_list_view", "list" ],
            [ "_template_grid_view", "grid" ],
            [ "_template_calendar", "calendar" ],
            [ "_template_table", "table" ],
            [ "_template_geo_map", "geoMap" ],
            [ "_template_board", "board" ],
            [ "_template_presentation", "presentation" ],
            [ "_template_dashboard", "dashboard" ]
        ];
        for (const [ templateNoteId, value ] of collections) {
            expect(getTemplateAttributes(templateNoteId), templateNoteId)
                .toEqual([ viewType(value) ]);
        }
        // A task list also notifies when its tasks are due.
        expect(getTemplateAttributes("_template_tasks")).toEqual([ viewType("tasks"), DUE ]);
        for (const templateNoteId of [ undefined, "", "_template_text_snippet", "toString" ]) {
            expect(getTemplateAttributes(templateNoteId), templateNoteId).toEqual([]);
        }
    });

    it("are written to an existing note before its template", async () => {
        const put = vi.spyOn(server, "put").mockResolvedValue({});
        const template = (value: string) =>
            ({ type: "relation", name: "template", value, isInheritable: false });

        await applyTemplate("someNote", "_template_tasks");
        await applyTemplate("someNote", "_template_calendar");
        expect(put.mock.calls.map(([ url, body ]) => [ url, body ])).toEqual(
            [ { ...viewType("tasks"), isInheritable: false }, DUE, template("_template_tasks"),
                { ...viewType("calendar"), isInheritable: false }, template("_template_calendar") ]
                .map((attribute) => [ "notes/someNote/set-attribute", attribute ]));
    });
});
