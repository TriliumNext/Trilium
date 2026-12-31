import { beforeEach, describe, expect, it, vi } from "vitest";

import appContext from "../components/app_context";
import type NoteContext from "../components/note_context";
import type TabManager from "../components/tab_manager";
import type FNote from "../entities/fnote";
import { buildNote } from "../test/easy-froca";
import type BasicWidget from "./basic_widget";
import NoteContextAwareWidget from "./note_context_aware_widget";
import RightPanelWidget from "./right_panel_widget";

describe("NoteContextAwareWidget", () => {
    let widget: TestWidget;
    let context: NoteContext;

    beforeEach(() => {
        widget = new TestWidget();
        widget.render();
        context = buildContext("tab", "first");
        widget.setNoteContextEvent({ noteContext: context });
    });

    it("refreshes with the note it switches to, unless that note is left again", async () => {
        await widget.handleEvent("noteSwitched", { noteContext: context, notePath: "root/first" });
        expect(widget.shown).toEqual([ "first" ]);
        await widget.handleEvent("noteSwitched", { noteContext: context, notePath: "root/left" });
        expect(widget.shown).toEqual([ "first" ]);

        const other = buildContext("other", "second");
        await widget.handleEvent("noteSwitchedAndActivated",
            { noteContext: other, notePath: "root/left" });
        expect(widget.shown).toEqual([ "first" ]);
        expect(widget.ntxId).toBe("other");
        await widget.handleEvent("noteSwitchedAndActivated",
            { noteContext: other, notePath: "root/second" });
        await widget.handleEvent("activeContextChanged", { noteContext: context });
        expect(widget.shown).toEqual([ "first", "second", "first" ]);
    });

    it("refreshes again after froca reloads, or when its own note becomes another type",
        async () => {
            await widget.handleEvent("noteTypeMimeChanged", { noteId: "second" });
            expect(widget.shown).toEqual([]);
            await widget.handleEvent("noteTypeMimeChanged", { noteId: "first" });
            await widget.handleEvent("frocaReloaded", {});
            expect(widget.shown).toEqual([ "first", "first" ]);
        });

    it("hides itself without a note, and shows itself again with one", async () => {
        const empty = { ntxId: "empty", note: null, notePath: null } as unknown as NoteContext;
        await widget.handleEvent("activeContextChanged", { noteContext: empty });
        expect(widget.shown).toEqual([]);
        expect(widget.isHiddenInt()).toBe(true);
        await widget.handleEvent("activeContextChanged", { noteContext: context });
        expect(widget.isHiddenInt()).toBe(false);
    });

    it("fails a refresh with its error, but not with a request the browser canceled", async () => {
        widget.failure = "rejected by browser";
        await expect(widget.refresh()).resolves.toBeUndefined();
        widget.failure = new Error("broken widget");
        await expect(widget.refresh()).rejects.toThrow("broken widget");
    });

    it("tells its own note context from the others, and whether it is the active one", () => {
        expect(widget.isNoteContext("tab")).toBe(true);
        expect(widget.isNoteContext("other")).toBe(false);
        expect(widget.isNoteContext([ "other", "tab" ])).toBe(true);
        expect(widget.isNoteContext([ "other" ])).toBe(false);
        expect(new TestWidget().isNoteContext("tab")).toBeFalsy();

        let active = context;
        const tabManager = vi.spyOn(appContext, "tabManager", "get").mockReturnValue(
            { getActiveContext: () => active } as unknown as TabManager);
        expect(widget.isActiveNoteContext()).toBe(true);
        active = buildContext("other", "second");
        expect(widget.isActiveNoteContext()).toBe(false);
        tabManager.mockRestore();
    });
});

describe("RightPanelWidget", () => {
    it("draws a card with its title, its buttons and its body", async () => {
        const button = new NoteContextAwareWidget();
        button.doRender = () => { button.$widget = $("<button class='mine'>"); };
        const panel = new PanelWidget([ button ], async () => { panel.$body.text("The body"); });
        const card = panel.render()[0];
        await panel.initialized;

        expect(card.querySelector(".card-header-title")?.textContent).toBe("A <b>panel</b>");
        expect(card.querySelector(".card-header-buttons > button.mine")).not.toBeNull();
        expect(card.querySelector(`#${panel.componentId} > .card-body`)?.textContent)
            .toBe("The body");
    });

    it("reports a body that fails to draw, and keeps the card", async () => {
        const error = new Error("no body");
        const panel = new PanelWidget([], () => Promise.reject(error));
        const report = vi.spyOn(panel, "logRenderingError").mockReturnValue(undefined);
        const card = panel.render()[0];
        await panel.initialized;
        expect(report).toHaveBeenCalledExactlyOnceWith(error);
        expect(card.querySelector(".card-body")).not.toBeNull();
    });
});

class TestWidget extends NoteContextAwareWidget {
    shown: (string | undefined)[] = [];
    failure: unknown;

    doRender() {
        this.$widget = $("<div>");
    }

    async refreshWithNote(note: FNote | null | undefined) {
        if (this.failure) throw this.failure;
        this.shown.push(note?.noteId);
    }
}

class PanelWidget extends RightPanelWidget {
    constructor(buttons: BasicWidget[], private drawBody: () => Promise<void>) {
        super();
        this.child(...buttons);
    }

    get widgetTitle() {
        return "A <b>panel</b>";
    }

    doRenderBody() {
        return this.drawBody();
    }
}

function buildContext(ntxId: string, noteId: string) {
    const note = buildNote({ id: noteId, title: noteId });
    return { ntxId, note, notePath: `root/${noteId}` } as unknown as NoteContext;
}
