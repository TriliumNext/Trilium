import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import appContext from "../components/app_context";
import Component from "../components/component";
import NoteContext from "../components/note_context";
import type TabManager from "../components/tab_manager";
import type FNote from "../entities/fnote";
import linkContextMenu from "../menus/link_context_menu";
import froca from "../services/froca";
import { buildNote } from "../test/easy-froca";
import { renderInto } from "../test/render";
import {
    EmbeddedNoteScope, MaximizeAction, MaximizeToQuickEditAction, OpenNoteActions,
    OTHER_WAYS_TO_OPEN, SelectTitleOnFirstOpen, useEmbeddedNoteContext
} from "./EmbeddedNotePane";
import { ParentComponent } from "./react/react_utils";

let hoistedNoteId: string | undefined;

beforeEach(() => {
    hoistedNoteId = undefined;
    vi.spyOn(appContext, "tabManager", "get").mockReturnValue({
        getActiveContext: () => (hoistedNoteId ? { hoistedNoteId } : null),
        registerDetachedContext: () => {},
        unregisterDetachedContext: () => {}
    } as unknown as TabManager);
    buildNote({ id: "root", title: "root", children: [ {
        id: "workspace", title: "Workspace", children: [ { id: "shown", title: "Shown" } ]
    } ] });
});

afterEach(() => {
    document.body.replaceChildren();
    vi.restoreAllMocks();
});

describe("OpenNoteActions", () => {
    it("opens the path of the note as a link does, in the hoisting of the active tab", async () => {
        const handleItem = vi.spyOn(linkContextMenu, "handleLinkContextMenuItem")
            .mockReturnValue(true);
        const pick = async (index: number) => {
            const container = renderInto(<OpenNoteActions note={shownNote()} />);
            await act(async () => container
                .querySelector<HTMLElement>(".tn-embedded-note-more button")?.click());
            const items = () => document.querySelectorAll<HTMLElement>("li.dropdown-item");
            await vi.waitFor(() => expect(items()).toHaveLength(OTHER_WAYS_TO_OPEN.length));
            await act(async () => items()[index]?.click());
            await vi.waitFor(() => expect(items()).toHaveLength(0));
            const [ command, , notePath, , hoisting ] = handleItem.mock.lastCall ?? [];
            return [ command, notePath, hoisting ];
        };

        expect(await pick(0))
            .toEqual([ OTHER_WAYS_TO_OPEN[0].command, "root/workspace/shown", null ]);
        hoistedNoteId = "workspace";
        expect(await pick(1))
            .toEqual([ OTHER_WAYS_TO_OPEN[1].command, "root/workspace/shown", "workspace" ]);
    });

    it("opens nothing for a note that hangs nowhere", () => {
        const container = renderInto(<OpenNoteActions
            note={buildNote({ id: "loose", title: "Loose" })} />);
        const buttons = [ ...container.querySelectorAll("button") ];
        expect(buttons.length).toBeGreaterThan(1);
        expect(buttons.every((button) => button.disabled)).toBe(true);
    });
});

describe("the note context of a pane", () => {
    let container: HTMLElement;
    const close = () => act(() => render(null, container));

    // The pane unregisters its context, so it closes before the tab manager is restored.
    afterEach(close);

    async function openPane(note: FNote) {
        const setNote = vi.spyOn(NoteContext.prototype, "setNote").mockResolvedValue(undefined);
        const host = new Component();
        let pane: ReturnType<typeof useEmbeddedNoteContext> | undefined;
        function Pane({ shown }: { shown: FNote }) {
            pane = useEmbeddedNoteContext(shown, "_pane");
            return (
                <EmbeddedNoteScope component={pane.component} noteContext={pane.noteContext}>
                    <SelectTitleOnFirstOpen />
                </EmbeddedNoteScope>
            );
        }
        container = renderInto(null);
        const show = (shown: FNote) => act(async () => render(
            <ParentComponent.Provider value={host}>
                <Pane shown={shown} />
            </ParentComponent.Provider>, container));
        await show(note);
        if (!pane) throw new Error("The pane was not rendered.");
        return { ...pane, host, setNote, show };
    }

    it("shows the note without closing a dialog, and unlocks one that its size locks", async () => {
        hoistedNoteId = "workspace";
        const { setNote, show } = await openPane(shownNote());
        expect(setNote).toHaveBeenLastCalledWith("root/workspace/shown", {
            keepActiveDialog: true, skipRecentNotes: false,
            viewScope: { readOnlyTemporarilyDisabled: true, floatingToolbar: true }
        });
        await show(buildNote({ id: "locked", title: "Locked", "#readOnly": "" }));
        expect(setNote.mock.lastCall?.[1]).toMatchObject({
            viewScope: { readOnlyTemporarilyDisabled: false, floatingToolbar: true }
        });
    });

    it("hears the events of its host until it closes", async () => {
        const { component, host } = await openPane(shownNote());
        const handleEvent = vi.spyOn(component, "handleEvent");
        await host.handleEventInChildren("frocaReloaded", {});
        expect(handleEvent).toHaveBeenCalledOnce();
        close();
        await host.handleEventInChildren("frocaReloaded", {});
        expect(handleEvent).toHaveBeenCalledOnce();
    });

    it("selects the title once, not for the next note it shows", async () => {
        const { component, noteContext, ntxId } = await openPane(shownNote());
        const handleEventInChildren = vi.spyOn(component, "handleEventInChildren");
        const announce = async (note: FNote) => {
            Object.assign(noteContext, { noteId: note.noteId });
            await act(async () => {
                await component.handleEvent("noteSwitched", { noteContext, notePath: null });
            });
        };
        const titleSelections = () => handleEventInChildren.mock.calls
            .filter(([ name ]) => name === "focusAndSelectTitle").map(([ , data ]) => data);
        await announce(shownNote());
        expect(titleSelections()).toEqual([ { isNewNote: true, ntxId } ]);
        await announce(buildNote({ id: "next", title: "Next" }));
        expect(titleSelections()).toHaveLength(1);
    });
});

describe("the maximize of a pane", () => {
    it("hands the note over to the quick editor, by its path if it has one", () => {
        const triggerCommand = vi.spyOn(appContext, "triggerCommand").mockReturnValue(undefined);
        const onClose = vi.fn();
        const maximize = (note: FNote) => renderInto(
            <MaximizeToQuickEditAction note={note} onClose={onClose} />
        ).querySelector("button")?.click();

        maximize(shownNote());
        expect(triggerCommand)
            .toHaveBeenLastCalledWith("openInPopup", { noteIdOrPath: "root/workspace/shown" });
        maximize(buildNote({ id: "loose", title: "Loose" }));
        expect(triggerCommand)
            .toHaveBeenLastCalledWith("openInPopup", { noteIdOrPath: "loose" });
        expect(onClose).toHaveBeenCalledTimes(2);
    });

    it("shows the icon of its host in place of its own", () => {
        const iconOf = (icon?: string) => renderInto(
            <MaximizeAction text="grow" onClick={() => {}} {...(icon && { icon })} />
        ).querySelector("button")?.className;
        expect(iconOf()).toContain("bx-expand-alt");
        expect(iconOf("bx bx-collapse-alt")).toContain("bx-collapse-alt");
        expect(iconOf("bx bx-collapse-alt")).not.toContain("bx-expand-alt");
    });
});

function shownNote() {
    return froca.getNoteFromCache("shown") as FNote;
}
