import type { RefObject } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const noteContent = vi.hoisted(() => ({ rendered: [] as string[] }));
const autocomplete = vi.hoisted(() => ({
    onTextChange: undefined as ((text: string) => void) | undefined,
    onChange: undefined as ((suggestion: Suggestion | null) => void) | undefined,
    showRecentNotes: vi.fn(),
    showAllCommands: vi.fn()
}));

vi.mock("../react/NoteAutocomplete", () => ({
    default: ({ handleRef, inputRef, onChange, onTextChange, text }: AutocompleteProps) => {
        autocomplete.onTextChange = onTextChange;
        autocomplete.onChange = onChange;
        handleRef.current = autocomplete;
        return <input ref={inputRef} className="stub-input" value={text} />;
    }
}));
vi.mock("../react/Modal", () => ({
    default: ({ children, className, onHidden, onShown, show, title }: ModalProps) => (show
        ? (
            <div className={className}>
                <button className="stub-shown" onClick={() => onShown?.()} />
                <button className="stub-hidden" onClick={onHidden} />
                {title}
                {children}
            </div>
        )
        : null)
}));

vi.mock("../collections/legacy/NoteContent", () => ({
    NoteContent: ({ note }: { note: { noteId: string } }) => {
        noteContent.rendered.push(note.noteId);
        return <div className="stub-content">{`content of ${note.noteId}`}</div>;
    }
}));
vi.mock("../collections/legacy/ListOrGridView", () => ({
    NoteAttributes: () => <span className="stub-attributes" />
}));

import appContext from "../../components/app_context";
import Component from "../../components/component";
import type FNote from "../../entities/fnote";
import commandRegistry from "../../services/command_registry";
import froca from "../../services/froca";
import type { Suggestion } from "../../services/note_autocomplete";
import { buildNote } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import type { ModalProps } from "../react/Modal";
import { ParentComponent } from "../react/react_utils";
import JumpToNoteDialog, { JumpToNotePreview, PREVIEW_DELAY_MS } from "./jump_to_note";

interface AutocompleteProps {
    handleRef: RefObject<unknown>;
    inputRef: RefObject<HTMLInputElement>;
    onChange: (suggestion: Suggestion | null) => void;
    onTextChange: (text: string) => void;
    text: string;
}

describe("JumpToNotePreview", () => {
    beforeEach(() => {
        vi.useFakeTimers();
        noteContent.rendered = [];
        buildNote({ id: "parent", title: "Projects", children: [ { id: "plan", title: "Quarterly plan" } ] });
        buildNote({ id: "other", title: "Other" });
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    async function show(suggestion: Suggestion | undefined, container?: HTMLElement) {
        const host = container ?? document.createElement("div");
        await act(async () => {
            const { render } = await import("preact");
            render(<JumpToNotePreview suggestion={suggestion} />, host);
        });
        return host;
    }

    async function wait(ms: number) {
        await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    }

    it("shows the highlighted note once the highlight settles, with its path, title and content", async () => {
        const host = renderInto(<div />);
        await show({ notePath: "root/parent/plan", noteTitle: "Quarterly plan", highlightedParentPathTitle: "Projects" }, host);
        expect(host.querySelector(".jump-to-note-preview-title")).toBeNull();

        await wait(PREVIEW_DELAY_MS);
        expect(host.querySelector(".jump-to-note-preview-path")?.textContent).toBe("Projects");
        expect(host.querySelector(".jump-to-note-preview-title")?.textContent).toBe("Quarterly plan");
        expect(host.querySelector(".stub-content")?.textContent).toBe("content of plan");
    });

    it("shows the path the row carries, prefixes and ancestors froca does not hold included", async () => {
        const host = renderInto(<div />);
        await show({
            notePath: "root/uncached/parent/plan",
            highlightedParentPathTitle: "Unloaded › Work: <b>Pro</b>jects &amp; more"
        }, host);
        await wait(PREVIEW_DELAY_MS);
        expect(host.querySelector(".jump-to-note-preview-path")?.textContent).toBe("Unloaded › Work: Projects & more");
    });

    it("keeps the path of the note it shows until the next one has loaded", async () => {
        const host = renderInto(<div />);
        await show({ notePath: "root/parent/plan", highlightedParentPathTitle: "Projects" }, host);
        await wait(PREVIEW_DELAY_MS);

        await show({ notePath: "root/other", highlightedParentPathTitle: "Elsewhere" }, host);
        expect(host.querySelector(".jump-to-note-preview-title")?.textContent).toBe("Quarterly plan");
        expect(host.querySelector(".jump-to-note-preview-path")?.textContent).toBe("Projects");

        await wait(PREVIEW_DELAY_MS);
        expect(host.querySelector(".jump-to-note-preview-title")?.textContent).toBe("Other");
        expect(host.querySelector(".jump-to-note-preview-path")?.textContent).toBe("Elsewhere");
    });

    it("drops a note that loads once the highlight has left it, or that is gone", async () => {
        const host = renderInto(<div />);
        const titleOf = () => host.querySelector(".jump-to-note-preview-title")?.textContent;
        let answer: (note: FNote | null) => void = () => {};
        const getNote = vi.spyOn(froca, "getNote").mockReturnValueOnce(new Promise((resolve) => {
            answer = resolve;
        }));
        await show({ notePath: "root/other" }, host);
        await wait(PREVIEW_DELAY_MS);
        await show({ notePath: "root/parent/plan" }, host);
        await wait(PREVIEW_DELAY_MS);
        expect(titleOf()).toBe("Quarterly plan");
        await act(async () => answer(froca.notes["other"]));
        expect(titleOf()).toBe("Quarterly plan");

        getNote.mockResolvedValueOnce(null);
        await show({ notePath: "root/gone" }, host);
        await wait(PREVIEW_DELAY_MS);
        expect(getNote).toHaveBeenLastCalledWith("gone", true);
        expect(titleOf()).toBeUndefined();
        getNote.mockRestore();
    });

    it("renders only the note the keys stop on, and nothing for a row that is no note", async () => {
        const host = renderInto(<div />);
        await show({ notePath: "root/other" }, host);
        await wait(PREVIEW_DELAY_MS / 2);
        await show({ notePath: "root/parent/plan" }, host);
        await wait(PREVIEW_DELAY_MS);
        expect(noteContent.rendered).toEqual([ "plan" ]);

        for (const row of [ { action: "create-note", noteTitle: "New" }, { action: "command", commandId: "x" }, undefined ]) {
            await show(row as Suggestion | undefined, host);
            await wait(PREVIEW_DELAY_MS);
            expect(host.querySelector(".jump-to-note-preview-title")).toBeNull();
            expect(host.querySelector(".jump-to-note-preview")).not.toBeNull();
        }
    });
});

describe("JumpToNoteDialog's preview", () => {
    it("is left out for the command palette, and back once the query names notes again, the dialog keeping its width", async () => {
        vi.spyOn(window, "matchMedia").mockReturnValue({
            matches: true, addEventListener() {}, removeEventListener() {}
        } as unknown as MediaQueryList);
        const host = new Component();
        const container = renderInto(
            <ParentComponent.Provider value={host}><JumpToNoteDialog /></ParentComponent.Provider>
        );
        await act(async () => { void host.handleEventInChildren("commandPalette", {}); });
        await act(async () => { autocomplete.onTextChange?.(">"); });

        const dialog = () => container.querySelector(".jump-to-note-dialog");
        expect(container.querySelector(".jump-to-note-preview")).toBeNull();
        expect(dialog()?.classList.contains("with-preview")).toBe(false);
        expect(dialog()?.classList.contains("wide")).toBe(true);

        await act(async () => { autocomplete.onTextChange?.("plan"); });
        expect(container.querySelector(".jump-to-note-preview")).not.toBeNull();
        expect(dialog()?.classList.contains("with-preview")).toBe(true);
        expect(dialog()?.classList.contains("wide")).toBe(true);
        vi.restoreAllMocks();
    });
});

describe("JumpToNoteDialog", () => {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: [ "Date" ], now: new Date("2026-06-18T12:00:00") });
        autocomplete.showRecentNotes.mockClear();
        autocomplete.showAllCommands.mockClear();
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it("shows the recent notes, or the last search when opened again soon after", async () => {
        const { container, open } = renderDialog();
        await open("jumpToNote");
        expect(inputOf(container)?.value).toBe("");
        expect(autocomplete.showRecentNotes).toHaveBeenCalledOnce();

        // Nothing was looked for.
        await press(container, ".stub-hidden");
        await open("jumpToNote");
        expect(autocomplete.showRecentNotes).toHaveBeenCalledTimes(2);
        autocomplete.showRecentNotes.mockClear();

        await act(async () => autocomplete.onTextChange?.("plan"));
        await press(container, ".stub-hidden");
        expect(inputOf(container)).toBeNull();

        // The time runs from the last opening.
        vi.setSystemTime(new Date("2026-06-18T12:02:00"));
        await open("jumpToNote");
        expect(inputOf(container)?.value).toBe("plan");
        expect(autocomplete.showRecentNotes).not.toHaveBeenCalled();
        // The search is selected, so typing replaces it.
        expect([ inputOf(container)?.selectionStart, inputOf(container)?.selectionEnd ])
            .toEqual([ 0, 4 ]);

        await press(container, ".stub-hidden");
        vi.setSystemTime(new Date("2026-06-18T12:04:01"));
        await open("jumpToNote");
        expect(inputOf(container)?.value).toBe("");
        expect(autocomplete.showRecentNotes).toHaveBeenCalledOnce();
    });

    it("lists the commands with the caret after the prefix", async () => {
        const { container, open } = renderDialog();
        await open("commandPalette");
        const input = inputOf(container);
        expect(input?.value).toBe(">");
        expect(autocomplete.showAllCommands).toHaveBeenCalledOnce();
        expect(autocomplete.showRecentNotes).not.toHaveBeenCalled();
        expect([ input?.selectionStart, input?.selectionEnd ]).toEqual([ 1, 1 ]);
    });

    it("opens the picked note or runs the picked command, and closes", async () => {
        const setNote = vi.fn();
        appContext.tabManager =
            { getActiveContext: () => ({ setNote }) } as unknown as typeof appContext.tabManager;
        const executeCommand =
            vi.spyOn(commandRegistry, "executeCommand").mockResolvedValue(undefined);
        const { container, open } = renderDialog();

        await open("jumpToNote");
        await act(async () => autocomplete.onChange?.(null));
        expect(inputOf(container)).not.toBeNull();
        await act(async () => autocomplete.onChange?.({ notePath: "root/plan" }));
        expect(setNote).toHaveBeenCalledExactlyOnceWith("root/plan");
        expect(executeCommand).not.toHaveBeenCalled();
        expect(inputOf(container)).toBeNull();

        await open("commandPalette");
        await act(async () => autocomplete.onChange?.({ commandId: "reload" }));
        expect(executeCommand).toHaveBeenCalledExactlyOnceWith("reload");
        expect(setNote).toHaveBeenCalledOnce();
        expect(inputOf(container)).toBeNull();
    });

    function renderDialog() {
        const component = new Component();
        const container = renderInto(
            <ParentComponent.Provider value={component}>
                <JumpToNoteDialog />
            </ParentComponent.Provider>
        );
        const open = async (event: "jumpToNote" | "commandPalette") => {
            await act(async () => {
                await component.handleEvent(event, {});
            });
            await press(container, ".stub-shown");
        };
        return { container, open };
    }

    async function press(container: Element, selector: string) {
        const button = container.querySelector<HTMLElement>(selector);
        if (!button) throw new Error(`The dialog has no ${selector}.`);
        await act(async () => button.click());
    }

    function inputOf(container: Element) {
        return container.querySelector<HTMLInputElement>(".stub-input");
    }
});
