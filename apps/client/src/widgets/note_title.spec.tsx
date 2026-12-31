import type { NoteType } from "@triliumnext/commons";
import clsx from "clsx";
import { render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import appContext, { type EventData } from "../components/app_context";
import Component from "../components/component";
import NoteContext from "../components/note_context";
import branches from "../services/branches";
import froca from "../services/froca";
import type { ViewMode } from "../services/link";
import LoadResults from "../services/load_results";
import protectedSessionHolder from "../services/protected_session_holder";
import server from "../services/server";
import { buildNote } from "../test/easy-froca";
import { renderInto } from "../test/render";
import NoteTitleWidget from "./note_title";
import { NoteContextContext, ParentComponent } from "./react/react_utils";

vi.stubGlobal("logError", vi.fn());

vi.mock("../services/i18n", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../services/i18n")>()),
    t: (key: string) => key
}));

describe("NoteTitleWidget", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    async function renderProtectedTitle(isUnlocked: boolean) {
        vi.spyOn(protectedSessionHolder, "isProtectedSessionAvailable").mockReturnValue(isUnlocked);
        const note = buildNote({ title: "R&D" });
        note.isProtected = true;
        const noteContext = new NoteContext("ntx-title");
        noteContext.noteId = note.noteId;
        noteContext.viewScope = { viewMode: "default" };

        let container: HTMLElement | undefined;
        await act(async () => {
            container = renderInto(
                <ParentComponent.Provider value={new Component()}>
                    <NoteContextContext.Provider value={noteContext}>
                        <NoteTitleWidget />
                    </NoteContextContext.Provider>
                </ParentComponent.Provider>
            );
        });

        const input = container?.querySelector("input.note-title");
        if (!(input instanceof HTMLInputElement)) {
            throw new Error("title input missing");
        }
        return input;
    }

    it("reads Protected in its own style while the protected session is locked", async () => {
        const input = await renderProtectedTitle(false);
        expect(input.value).toBe("protected_session.locked_note_title");
        expect(input.classList.contains("protected-title")).toBe(true);
        expect(input.readOnly).toBe(true);
    });

    it("reads the note's own title inside the protected session", async () => {
        const input = await renderProtectedTitle(true);
        expect(input.value).toBe("R&D");
        expect(input.classList.contains("protected-title")).toBe(false);
        expect(input.readOnly).toBe(false);
    });

    it("drops a title change to a note deleted before it saves", async () => {
        const put = vi.spyOn(server, "put").mockRejectedValue(new Error("Note not found"));
        const note = buildNote({ title: "Doomed" });
        const noteContext = new NoteContext("ntx-title");
        noteContext.noteId = note.noteId;
        noteContext.viewScope = { viewMode: "default" };
        const parent = new Component();

        let container: HTMLElement | undefined;
        await act(async () => {
            container = renderInto(
                <ParentComponent.Provider value={parent}>
                    <NoteContextContext.Provider value={noteContext}>
                        <NoteTitleWidget />
                    </NoteContextContext.Provider>
                </ParentComponent.Provider>
            );
        });
        const input = container?.querySelector<HTMLInputElement>("input.note-title");
        expect(input?.readOnly).toBe(false);

        act(() => {
            if (!input) return;
            input.value = "Renamed";
            input.dispatchEvent(new Event("input", { bubbles: true }));
        });
        delete froca.notes[note.noteId];
        await act(async () => {
            await parent.handleEvent("beforeNoteSwitch", { noteContext } as never);
        });
        expect(put).not.toHaveBeenCalled();
    });

    async function renderTitle(viewMode: ViewMode = "default") {
        const note = buildNote({ id: "titled", title: "Before" });
        const noteContext = new NoteContext("ntx-title");
        noteContext.noteId = note.noteId;
        noteContext.notePath = `root/${note.noteId}`;
        noteContext.viewScope = { viewMode };
        const parent = new Component();
        let container: HTMLElement | undefined;
        await act(async () => {
            container = renderInto(
                <ParentComponent.Provider value={parent}>
                    <NoteContextContext.Provider value={noteContext}>
                        <NoteTitleWidget />
                    </NoteContextContext.Provider>
                </ParentComponent.Provider>
            );
        });
        const input = container?.querySelector<HTMLInputElement>("input.note-title");
        if (!container || !input) throw new Error("title input missing");
        const type = (title: string) => act(() => {
            input.value = title;
            input.dispatchEvent(new Event("input", { bubbles: true }));
        });
        const press = (key: string, init: KeyboardEventInit = {}) => {
            const event = new KeyboardEvent("keydown",
                { key, bubbles: true, cancelable: true, ...init });
            act(() => { input.dispatchEvent(event); });
            return event;
        };
        return { container, note, noteContext, parent, input, type, press };
    }

    it("saves the typed title on blur, and before the pane leaves the note", async () => {
        const put = vi.spyOn(server, "put").mockResolvedValue(undefined);
        const { note, noteContext, parent, input, type } = await renderTitle();
        type("Draft");
        type("After");
        expect(put).not.toHaveBeenCalled();
        await act(async () => {
            input.dispatchEvent(new Event("focusout", { bubbles: true }));
        });
        expect(put).toHaveBeenCalledExactlyOnceWith(
            `notes/${note.noteId}/title`, { title: "After" }, parent.componentId);

        // A user types long after the first save has settled.
        await act(async () => { await new Promise((resolve) => setTimeout(resolve)); });
        type("Last");
        await act(async () => {
            await parent.handleEvent("beforeNoteSwitch", { noteContext });
        });
        await vi.waitFor(() => expect(put).toHaveBeenCalledTimes(2));
        expect(put.mock.calls[1][1]).toEqual({ title: "Last" });
        // Nothing changed since, so nothing is saved.
        await act(async () => {
            input.dispatchEvent(new Event("focusout", { bubbles: true }));
        });
        expect(put).toHaveBeenCalledTimes(2);

        // Closing the tab from the keyboard leaves the focus in the title.
        await act(async () => { await new Promise((resolve) => setTimeout(resolve)); });
        type("Before the tab closes");
        await act(async () => {
            await parent.handleEvent("beforeNoteContextRemove", { ntxIds: [ "ntx-title" ] });
        });
        await vi.waitFor(() => expect(put).toHaveBeenCalledTimes(3));
        expect(put.mock.calls[2][1]).toEqual({ title: "Before the tab closes" });
    });

    it("holds the window open for an unsaved title, only while it is mounted", async () => {
        vi.spyOn(server, "put").mockResolvedValue(undefined);
        const add = vi.spyOn(appContext, "addBeforeUnloadListener");
        const remove = vi.spyOn(appContext, "removeBeforeUnloadListener");
        const { type, container } = await renderTitle();
        const listener = add.mock.calls[0]?.[0] as () => boolean;
        expect(listener()).toBe(true);
        type("Unsaved");
        await act(async () => { expect(listener()).toBe(false); });
        act(() => render(null, container));
        expect(remove).toHaveBeenCalledExactlyOnceWith(listener);
    });

    it("moves to the content on Enter, but not on the Enter that ends a composition", async () => {
        const { parent, press } = await renderTitle();
        const triggerCommand = vi.spyOn(parent, "triggerCommand").mockReturnValue(undefined);
        expect(press("Enter", { isComposing: true }).defaultPrevented).toBe(false);
        expect(press("a").defaultPrevented).toBe(false);
        expect(triggerCommand).not.toHaveBeenCalled();
        expect(press("Enter").defaultPrevented).toBe(true);
        expect(triggerCommand).toHaveBeenCalledExactlyOnceWith("focusOnDetail",
            { ntxId: "ntx-title", insertNewlineAtTop: true });
    });

    it("discards a new note on Escape, until its title loses the focus", async () => {
        vi.spyOn(HTMLElement.prototype, "checkVisibility").mockReturnValue(true);
        const deleteNotes = vi.spyOn(branches, "deleteNotes").mockResolvedValue(true);
        const { note, noteContext, parent, input, press } = await renderTitle();
        vi.spyOn(noteContext, "isActive").mockReturnValue(true);
        note.parentToBranch = { root: "root_titled" };
        const focusTitle = (isNewNote: boolean, ntxId = noteContext.ntxId) => act(() => {
            void parent.handleEvent("focusAndSelectTitle", { isNewNote, ntxId });
        });

        focusTitle(true, "another");
        expect(document.activeElement).not.toBe(input);
        press("Escape");
        focusTitle(false);
        expect(document.activeElement).toBe(input);
        press("Escape");
        expect(deleteNotes).not.toHaveBeenCalled();

        focusTitle(true);
        // The user has moved on to another split.
        vi.mocked(noteContext.isActive).mockReturnValue(false);
        press("Escape");
        expect(deleteNotes).not.toHaveBeenCalled();
        vi.mocked(noteContext.isActive).mockReturnValue(true);
        press("Escape");
        expect(deleteNotes).toHaveBeenCalledExactlyOnceWith([ "root_titled" ]);

        await act(async () => {
            input.dispatchEvent(new Event("focusout", { bubbles: true }));
        });
        press("Escape");
        expect(deleteNotes).toHaveBeenCalledOnce();
    });

    it("focuses the title of the active pane when the event names none", async () => {
        vi.spyOn(HTMLElement.prototype, "checkVisibility").mockReturnValue(true);
        const { noteContext, parent, input } = await renderTitle();
        const isActive = vi.spyOn(noteContext, "isActive").mockReturnValue(false);
        const focusTitle = () => act(() => {
            void parent.handleEvent("focusOnTitle", {} as EventData<"focusOnTitle">);
        });
        focusTitle();
        expect(document.activeElement).not.toBe(input);
        isActive.mockReturnValue(true);
        focusTitle();
        expect(document.activeElement).toBe(input);
    });

    it("selects the title again when the server changes it, until the user types", async () => {
        vi.spyOn(HTMLElement.prototype, "checkVisibility").mockReturnValue(true);
        const { note, noteContext, parent, input, press } = await renderTitle();
        const select = vi.spyOn(input, "select");
        const requestSelection = () => act(() => {
            void parent.handleEvent("focusAndSelectTitle",
                { isNewNote: true, ntxId: noteContext.ntxId });
        });
        const rename = async (title: string) => {
            note.title = title;
            const loadResults = new LoadResults([]);
            loadResults.addNote(note.noteId, "server");
            await act(async () => {
                await parent.handleEvent("entitiesReloaded", { loadResults });
            });
            expect(input.value).toBe(title);
        };

        requestSelection();
        expect(select).toHaveBeenCalledTimes(1);
        await rename("From a template");
        expect(select).toHaveBeenCalledTimes(2);
        await rename("Again");
        expect(select).toHaveBeenCalledTimes(2);

        requestSelection();
        expect(select).toHaveBeenCalledTimes(3);
        press("a");
        await rename("While typing");
        expect(select).toHaveBeenCalledTimes(3);
    });

    it("names the view of a pane that does not show the note itself, read-only", async () => {
        const getNavigationTitle = vi.spyOn(NoteContext.prototype, "getNavigationTitle")
            .mockResolvedValue("Before (source)");
        const { input } = await renderTitle("source");
        expect(input.value).toBe("Before (source)");
        expect(input.readOnly).toBe(true);
        expect(getNavigationTitle).toHaveBeenCalled();
    });

    it("selects the title the split shows for a note created from a note of another type", async () => {
        vi.spyOn(HTMLElement.prototype, "checkVisibility").mockImplementation(function (this: HTMLElement) {
            return !this.closest(".hidden, .hide-title");
        });

        const fromCanvas = await createNoteInSplit("canvas", "text");
        expect(fromCanvas.focused?.closest(".title-row")).toBeNull();
        expect(fromCanvas.focused).toBe(fromCanvas.inlineInput);
        expect(fromCanvas.inlineInput?.value).toBe("New note");
        expect(fromCanvas.inlineInput?.selectionStart).toBe(0);
        expect(fromCanvas.inlineInput?.selectionEnd).toBe("New note".length);

        const fromText = await createNoteInSplit("text", "canvas");
        expect(fromText.focused).toBe(fromText.titleRowInput);
        expect(fromText.titleRowInput?.value).toBe("New note");
        expect(fromText.titleRowInput?.selectionStart).toBe(0);
        expect(fromText.titleRowInput?.selectionEnd).toBe("New note".length);
    });
});

/**
 * Renders a split on a note of type `fromType`, then switches it to a new note of type `toType` the
 * way `note_create` does: `focusAndSelectTitle` arrives before the split has rendered the new note.
 */
async function createNoteInSplit(fromType: NoteType, toType: NoteType) {
    const previous = buildNote({ title: "Previous", type: fromType });
    const created = buildNote({ title: "New note", type: toType });
    const noteContext = new NoteContext("ntx-title");
    noteContext.noteId = previous.noteId;
    noteContext.notePath = `root/${previous.noteId}`;
    noteContext.viewScope = { viewMode: "default" };
    const parent = new Component();
    let showInlineTitle: (shown: boolean) => void = () => {};

    // Stands in for the note split: `InlineTitle` shows its copy of the title for a text note and
    // hides the title row's with `hide-title`, a render after the note switch.
    function Pane() {
        const [ inlineShown, setInlineShown ] = useState(fromType === "text");
        showInlineTitle = setInlineShown;
        return (
            <>
                <div className={clsx("title-row", inlineShown && "hide-title")}>
                    <NoteTitleWidget placement="split" />
                </div>
                <div className={clsx("inline-title", !inlineShown && "hidden")}>
                    <NoteTitleWidget placement="inline" />
                </div>
            </>
        );
    }

    let container: HTMLElement | undefined;
    await act(async () => {
        container = renderInto(
            <ParentComponent.Provider value={parent}>
                <NoteContextContext.Provider value={noteContext}>
                    <Pane />
                </NoteContextContext.Provider>
            </ParentComponent.Provider>
        );
    });

    act(() => {
        noteContext.noteId = created.noteId;
        noteContext.notePath = `root/${created.noteId}`;
        void parent.handleEvent("noteSwitched", { noteContext, notePath: noteContext.notePath });
        void parent.handleEvent("focusAndSelectTitle", { isNewNote: true, ntxId: noteContext.ntxId });
    });
    act(() => showInlineTitle(toType === "text"));
    await act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));

    return {
        focused: document.activeElement,
        titleRowInput: container?.querySelector<HTMLInputElement>(".title-row input.note-title"),
        inlineInput: container?.querySelector<HTMLInputElement>(".inline-title input.note-title")
    };
}
