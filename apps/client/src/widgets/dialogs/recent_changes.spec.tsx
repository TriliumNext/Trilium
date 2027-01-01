import type { RecentChangeRow } from "@triliumnext/commons";
import type { ComponentChildren } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import appContext from "../../components/app_context";
import Component from "../../components/component";
import dateNoteService from "../../services/date_notes";
import dialog from "../../services/dialog";
import froca from "../../services/froca";
import hoistedNote from "../../services/hoisted_note";
import link from "../../services/link";
import options from "../../services/options";
import server from "../../services/server";
import toast from "../../services/toast";
import ws from "../../services/ws";
import { buildNote } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import { useTimeZone } from "../../test/time_zone";
import type { ModalProps } from "../react/Modal";
import { ParentComponent } from "../react/react_utils";
import RecentChangesDialog, { toTimelineGroups } from "./recent_changes";

vi.mock("../../services/i18n", () => ({
    t: (key: string, values: Record<string, unknown> = {}) =>
        [ key, ...Object.entries(values).map(([ name, value ]) => `${name}=${value}`) ].join(" ")
}));
vi.mock("../react/Modal", () => ({
    default: ({ bodyRef, children, header, onHidden, show, title }: ModalProps) => (show
        ? (
            <div className="modal-stub" ref={bodyRef}>
                <h5>{title}</h5>
                <button className="modal-close" onClick={onHidden} />
                {header}
                {children}
            </div>
        )
        : null)
}));
vi.mock("../react/Dropdown", () => ({
    default: ({ children }: { children: ComponentChildren }) => (
        <div className="menu-stub">{children}</div>
    )
}));

describe("the timeline of recent changes", () => {
    useTimeZone("America/New_York");
    beforeAll(() => {
        options.set("formattingLocale", "en-US");
    });

    it("groups by the days of the browser's zone, as the times show, with keys that differ", () => {
        // Changes at 00:30, 00:15 and 00:00 UTC on December 20, made at +0200, -0500 and +0200.
        const groups = toTimelineGroups([
            change("a", "2026-12-20 02:30:00.000+0200"),
            change("b", "2026-12-19 19:15:00.000-0500"),
            change("c", "2026-12-20 02:00:00.000+0200")
        ], "day");
        expect(summarize(groups)).toEqual([
            [ "2026-12-19", "Saturday, December 19, 2026", [ "7:30 PM", "7:15 PM", "7:00 PM" ] ]
        ]);
        const keys = groups.flatMap((group) => group.items.map((item) => item.key));
        expect(new Set(keys).size).toBe(3);
    });

    it("groups by the months or years of the browser's zone, with the date beside the time", () => {
        // Changes at 06:00, 00:30 and 00:15 UTC on January 1, made at +0200, +0200 and -0500.
        const rows = [
            change("a", "2027-01-01 08:00:00.000+0200"),
            change("b", "2027-01-01 02:30:00.000+0200"),
            change("c", "2026-12-31 19:15:00.000-0500"),
            change("d", "2026-11-30 10:00:00.000+0200")
        ];
        expect(summarize(toTimelineGroups(rows, "month"))).toEqual([
            [ "2027-01", "January 2027", [ "01/01/2027, 1:00 AM" ] ],
            [ "2026-12", "December 2026", [ "12/31/2026, 7:30 PM", "12/31/2026, 7:15 PM" ] ],
            [ "2026-11", "November 2026", [ "11/30/2026, 3:00 AM" ] ]
        ]);
        expect(summarize(toTimelineGroups(rows, "year"))).toEqual([
            [ "2027", "2027", [ "01/01/2027, 1:00 AM" ] ],
            [ "2026", "2026",
                [ "12/31/2026, 7:30 PM", "12/31/2026, 7:15 PM", "11/30/2026, 3:00 AM" ] ]
        ]);
    });

    it("keys apart two changes of a note at the same date", () => {
        const date = "2026-12-20 10:00:00.000+0200";
        const [ group ] = toTimelineGroups([ change("a", date), change("a", date) ], "day");
        expect(group.items.map((item) => item.key)).toEqual([ `a:${date}`, `a:${date}:1` ]);
        expect(group.items[0].timeTitle).toBe(date);
    });

    it("marks the row of a deleted note, which has no path to open", () => {
        const [ group ] = toTimelineGroups([
            { ...change("a", "2026-12-20 10:00:00.000+0200"), current_isDeleted: true }
        ], "day");
        expect(group.items[0].className).toBe("deleted-note");
        expect(group.items[0].data.notePath).toBeUndefined();
    });
});

describe("RecentChangesDialog", () => {
    const setNote = vi.fn();
    let toasts: { error: string[]; message: string[] };

    beforeEach(() => {
        setNote.mockClear();
        appContext.tabManager =
            { getActiveContext: () => ({ setNote }) } as unknown as typeof appContext.tabManager;
        toasts = { error: [], message: [] };
        vi.spyOn(toast, "showError").mockImplementation((text) => void toasts.error.push(text));
        vi.spyOn(toast, "showMessage").mockImplementation((text) => void toasts.message.push(text));
        options.set("recentChangesGrouping", "day");
    });

    afterEach(() => vi.restoreAllMocks());

    it("asks for the changes under the hoisted note or the note given, and names it", async () => {
        const subtree = buildNote({ title: "Projects" });
        vi.spyOn(hoistedNote, "getHoistedNoteId").mockReturnValue("root");
        const { container, get, open } = renderDialog([]);

        await open("showRecentChanges");
        expect(get).toHaveBeenLastCalledWith("recent-changes/root?deletedOnly=false");
        expect(titleOf(container)).toBe("recent_changes.title");

        await open("showRecentChanges", subtree.noteId);
        expect(get).toHaveBeenLastCalledWith(`recent-changes/${subtree.noteId}?deletedOnly=false`);
        await vi.waitFor(() => expect(titleOf(container)).toBe([
            "recent_changes.title_with_ancestor",
            "title=recent_changes.title", "ancestorTitle=Projects"
        ].join(" ")));

        await open("showDeletedNotes", subtree.noteId);
        expect(get).toHaveBeenLastCalledWith(`recent-changes/${subtree.noteId}?deletedOnly=true`);
        expect(titleOf(container)).toContain("title=recent_changes.deleted_notes_title");

        await open("showDeletedNotes");
        expect(get).toHaveBeenLastCalledWith("recent-changes/root?deletedOnly=true");
        expect(titleOf(container)).toBe("recent_changes.deleted_notes_title");

        await press(container.querySelector(".modal-close"));
        expect(container.querySelector(".modal-stub")).toBeNull();

        // Opened again in the same way, it lists what changed since.
        get.mockResolvedValue([ deleted("gone") ]);
        await open("showDeletedNotes");
        await vi.waitFor(() => expect(container.querySelector(".no-items")).toBeNull());
        expect(container.querySelector(".recent-changes-content")?.textContent)
            .toContain("gone");
    });

    it("keeps the title of the note asked for last, whatever order the notes load in", async () => {
        const [ first, second ] = [ "First", "Second" ].map((title) => buildNote({ title }));
        const { container, open } = renderDialog([]);
        const answers = new Map<string, () => void>();
        vi.spyOn(froca, "getNote").mockImplementation((noteId) => new Promise((resolve) => {
            answers.set(noteId, () => resolve(froca.notes[noteId]));
        }));
        await open("showRecentChanges", first.noteId);
        await open("showRecentChanges", second.noteId);
        for (const { noteId } of [ second, first ]) {
            await act(async () => answers.get(noteId)?.());
            expect(titleOf(container)).toContain("ancestorTitle=Second");
        }
    });

    it("tells how long deleted notes are kept when there are none", async () => {
        options.set("eraseEntitiesAfterTimeInSeconds", String(7 * 86400));
        options.set("eraseEntitiesAfterTimeScale", "86400");
        const { container, open } = renderDialog([]);
        await open("showDeletedNotes", "root");
        const empty = () => container.querySelector(".no-items")?.textContent;
        expect(empty()).toContain("recent_changes.no_deleted_notes_message");
        expect(empty()).toContain(
            "recent_changes.no_deleted_notes_erasure_hint duration=time_interval.days count=7");

        await open("showRecentChanges", "root");
        expect(empty()).toBe("recent_changes.no_changes_message");
    });

    it("links the changed notes, and opens the note of a row pressed beside its link", async () => {
        const root = buildNote({ id: "root", title: "Root", children: [ { title: "Changed" } ] });
        const noteId = root.children[0];
        const { container, open } = renderDialog([
            { ...change(noteId, "2026-12-20 10:00:00.000+0200"), current_title: "Changed" },
            { ...deleted("gone"), current_title: "Gone" }
        ]);
        await open("showRecentChanges", "root");

        await vi.waitFor(() => {
            const anchor = container.querySelector(".note-title a");
            expect(anchor?.textContent).toBe("Changed");
            expect(anchor?.getAttribute("href")).toMatch(new RegExp(`${noteId}$`));
        });
        const goToLinkExt = vi.spyOn(link, "goToLinkExt").mockReturnValue(true);
        const [ changedRow, deletedRow ] = container.querySelectorAll("time, .timeline-time");
        await press(deletedRow);
        expect(goToLinkExt).not.toHaveBeenCalled();
        await press(changedRow);
        expect(goToLinkExt).toHaveBeenCalledExactlyOnceWith(
            expect.any(MouseEvent), expect.stringMatching(new RegExp(`^#.*${noteId}$`)));

        // From the keyboard there is no click whose modifiers could choose another tab.
        const row = changedRow.closest<HTMLElement>("[tabindex]");
        if (!row) throw new Error("The changed note has no row.");
        await act(async () => {
            row.focus();
            row.dispatchEvent(new KeyboardEvent("keydown",
                { key: "Enter", bubbles: true, cancelable: true }));
        });
        expect(goToLinkExt).toHaveBeenLastCalledWith(
            null, expect.stringMatching(new RegExp(`^#.*${noteId}$`)));

        // The tooltip finds the deleted note by this link.
        const gone = container.querySelector("[data-note-deleted]");
        expect(gone?.textContent).toBe("Gone");
        expect(gone?.getAttribute("data-href")).toBe("#gone?");
    });

    it("erases the deleted notes from the menu, and lists the changes again", async () => {
        const { container, get, open } = renderDialog([ deleted("gone") ]);
        await open("showDeletedNotes", "root");
        const calls = get.mock.calls.length;
        let finishErasing = () => {};
        const post = vi.spyOn(server, "post").mockImplementation(() => new Promise<void>((done) => {
            finishErasing = done;
        }));
        await press(itemOf(container, "bx-trash"));
        expect(get.mock.calls.length).toBe(calls);
        expect(toasts.message).toEqual([]);
        get.mockResolvedValue([]);
        await act(async () => finishErasing());
        expect(post).toHaveBeenCalledExactlyOnceWith("notes/erase-deleted-notes-now");
        await vi.waitFor(() => expect(container.querySelector(".no-items")).not.toBeNull());
        expect(get.mock.calls.length).toBe(calls + 1);
        expect(toasts.message).toEqual([ "recent_changes.deleted_notes_message" ]);

        const triggerCommand = vi.spyOn(appContext, "triggerCommand").mockReturnValue(undefined);
        await press(itemOf(container, "bx-cog"));
        expect(triggerCommand)
            .toHaveBeenCalledExactlyOnceWith("showOptions", { section: "_optionsOther" });
        // Only the deleted notes have settings.
        get.mockResolvedValue([ deleted("gone") ]);
        await open("showRecentChanges", "root");
        expect(itemOf(container, "bx-cog")).toBeNull();
    });

    it("restores a deleted note where it was, once confirmed", async () => {
        const { container, open } = renderDialog([ { ...deleted("gone"), canBeUndeleted: true } ]);
        await open("showDeletedNotes", "root");
        const confirm = vi.spyOn(dialog, "confirm").mockResolvedValueOnce(false);
        const put = vi.spyOn(server, "put")
            .mockResolvedValue({ undeleted: true, restoredToFallbackParent: false });
        await press(undeleteLink(container));
        expect(confirm).toHaveBeenLastCalledWith("recent_changes.confirm_undelete");
        expect(put).not.toHaveBeenCalled();

        confirm.mockResolvedValueOnce(true);
        await press(undeleteLink(container));
        await vi.waitFor(() => expect(setNote).toHaveBeenCalledExactlyOnceWith("gone"));
        expect(put).toHaveBeenCalledExactlyOnceWith(
            "notes/gone/undelete", { fallbackParentNoteId: undefined });
        expect(container.querySelector(".modal-stub")).toBeNull();
        expect(toasts).toEqual({ error: [], message: [] });
    });

    it("restores a note without a place of its own into the inbox, and says so", async () => {
        const { container, open } = renderDialog([ deleted("gone") ]);
        await open("showDeletedNotes", "root");
        const inbox = buildNote({ title: "Inbox" });
        const confirm = vi.spyOn(dialog, "confirm").mockResolvedValue(true);
        const getInboxNote = vi.spyOn(dateNoteService, "getInboxNote").mockResolvedValueOnce(null);
        const put = vi.spyOn(server, "put");

        await press(undeleteLink(container));
        expect(confirm)
            .toHaveBeenLastCalledWith("recent_changes.confirm_undelete_to_default_location");
        await vi.waitFor(() => expect(toasts.error).toEqual([ "recent_changes.undelete_failed" ]));
        expect(put).not.toHaveBeenCalled();

        // The note was erased after the dialog listed it.
        getInboxNote.mockResolvedValue(inbox);
        put.mockResolvedValueOnce({ undeleted: false, restoredToFallbackParent: false });
        await press(undeleteLink(container));
        await vi.waitFor(() => expect(toasts.error).toHaveLength(2));
        expect(container.querySelector(".modal-stub")).not.toBeNull();
        expect(setNote).not.toHaveBeenCalled();

        put.mockResolvedValueOnce({ undeleted: true, restoredToFallbackParent: true });
        let sync = () => {};
        vi.spyOn(ws, "waitForMaxKnownEntityChangeId").mockReturnValue(new Promise((resolve) => {
            sync = resolve;
        }));
        await press(undeleteLink(container));
        await vi.waitFor(() => expect(container.querySelector(".modal-stub")).toBeNull());
        // The restored note is opened once the client knows it.
        expect(setNote).not.toHaveBeenCalled();
        await act(async () => sync());
        expect(setNote).toHaveBeenCalledExactlyOnceWith("gone");
        expect(put).toHaveBeenLastCalledWith(
            "notes/gone/undelete", { fallbackParentNoteId: inbox.noteId });
        expect(toasts.message)
            .toEqual([ "recent_changes.undeleted_to_default_location title=Inbox" ]);

        // Its own place came back after the dialog listed it.
        await act(async () => sync());
        toasts.message.length = 0;
        await open("showDeletedNotes", "root");
        put.mockResolvedValueOnce({ undeleted: true, restoredToFallbackParent: false });
        await press(undeleteLink(container));
        await vi.waitFor(() => expect(container.querySelector(".modal-stub")).toBeNull());
        expect(toasts).toMatchObject({ error: { length: 2 }, message: [] });
    });

    it("groups by day for a stored grouping that it does not have", async () => {
        const groupsOf = async (grouping: string) => {
            options.set("recentChangesGrouping", grouping);
            const { container, open } = renderDialog([
                deleted("first"),
                { ...deleted("second"), date: "2026-12-18 10:00:00.000+0200" }
            ]);
            await open("showRecentChanges", "root");
            return container.querySelectorAll("h1, h2, h3, h4, h5, h6, .timeline-header").length;
        };
        const days = await groupsOf("day");
        expect(await groupsOf("month")).toBeLessThan(days);
        expect(await groupsOf("century")).toBe(days);
    });

    function renderDialog(changes: RecentChangeRow[]) {
        const get = vi.spyOn(server, "get").mockResolvedValue(changes);
        const component = new Component();
        const container = renderInto(
            <ParentComponent.Provider value={component}>
                <RecentChangesDialog />
            </ParentComponent.Provider>
        );
        const open = async (
            event: "showRecentChanges" | "showDeletedNotes", ancestorNoteId?: string
        ) => {
            await act(async () => {
                await component.handleEvent(
                    event, { ancestorNoteId } as { ancestorNoteId: string });
            });
            await vi.waitFor(() => {
                expect(container.querySelector(changes.length ? ".timeline" : ".no-items"))
                    .not.toBeNull();
            });
        };
        return { container, get, open };
    }

    function deleted(noteId: string): RecentChangeRow {
        buildNote({ id: noteId, title: noteId });
        return { ...change(noteId, "2026-12-19 10:00:00.000+0200"), current_isDeleted: true };
    }

    async function press(element: Element | null | undefined) {
        if (!(element instanceof HTMLElement)) throw new Error("There is nothing to press.");
        await act(async () => element.click());
    }

    function itemOf(container: Element, icon: string) {
        return container.querySelector(`.menu-stub .${icon}`)?.closest(".dropdown-item") ?? null;
    }

    function undeleteLink(container: Element) {
        return container.querySelector("[data-note-deleted] + a");
    }

    function titleOf(container: Element) {
        return container.querySelector("h5")?.textContent;
    }
});

/** The key, the label and the times of each group. */
function summarize(groups: ReturnType<typeof toTimelineGroups>) {
    return groups.map(({ key, label, items }) =>
        [ key, label, items.map(({ time }) => time?.replace(/\s/g, " ")) ]);
}

function change(noteId: string, date: string): RecentChangeRow {
    return {
        noteId,
        date,
        utcDate: date,
        title: noteId,
        current_title: noteId,
        current_isDeleted: false,
        current_deleteId: "",
        current_isProtected: false
    };
}
