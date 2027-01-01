import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Suggestion } from "../../services/note_autocomplete";

const mocks = vi.hoisted(() => ({
    mobile: false,
    showRecentNotes: vi.fn(),
    pick: undefined as ((suggestion: Suggestion | null) => unknown) | undefined
}));
vi.mock("../../services/utils", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../services/utils")>()),
    isMobile: () => mocks.mobile
}));
vi.mock("../react/NoteAutocomplete", async () => {
    const { useImperativeHandle } = await import("preact/hooks");
    return {
        default: ({ handleRef, onChange }: {
            handleRef: Parameters<typeof useImperativeHandle>[0];
            onChange: typeof mocks.pick;
        }) => {
            mocks.pick = onChange;
            useImperativeHandle(handleRef, () => ({ showRecentNotes: mocks.showRecentNotes }));
            return <input className="autocomplete-stub" />;
        }
    };
});

import appContext from "../../components/app_context";
import Component from "../../components/component";
import type TabManager from "../../components/tab_manager";
import type FNote from "../../entities/fnote";
import search from "../../services/search";
import { buildNote } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import { ParentComponent } from "../react/react_utils";
import Empty from "./Empty";

const formerTabManager = appContext.tabManager;

beforeEach(() => {
    mocks.mobile = false;
    mocks.pick = undefined;
    mocks.showRecentNotes.mockClear();
    vi.spyOn(search, "searchForNotes").mockResolvedValue([]);
});

afterEach(() => {
    appContext.tabManager = formerTabManager;
    vi.restoreAllMocks();
});

describe("the search of an empty tab", () => {
    it("lists the recent notes, and opens the picked one in its own tab", async () => {
        const own = { setNote: vi.fn() };
        const active = { setNote: vi.fn() };
        appContext.tabManager = {
            getNoteContextById: (ntxId: string) => (ntxId === "pane" ? own : null),
            getActiveContext: () => active
        } as unknown as TabManager;
        await mount("pane");
        expect(mocks.showRecentNotes).toHaveBeenCalledOnce();

        // An entry that is no note, such as the one that creates a note, opens nothing.
        mocks.pick?.({ noteTitle: "New" } as Suggestion);
        mocks.pick?.(null);
        expect(own.setNote).not.toHaveBeenCalled();
        mocks.pick?.({ notePath: "root/a" } as Suggestion);
        expect(own.setNote).toHaveBeenCalledExactlyOnceWith("root/a");
        expect(active.setNote).not.toHaveBeenCalled();

        await mount("closed");
        mocks.pick?.({ notePath: "root/b" } as Suggestion);
        expect(active.setNote).toHaveBeenCalledExactlyOnceWith("root/b");
    });

    it("opens the jump-to-note dialog on mobile instead", async () => {
        mocks.mobile = true;
        const trigger = vi.spyOn(appContext, "triggerCommand").mockReturnValue(undefined);
        const { container } = await mount("pane");
        expect(container.querySelector(".autocomplete-stub")).toBeNull();

        container.querySelector<HTMLElement>(".empty-tab-search-mobile")?.click();
        expect(trigger).toHaveBeenCalledExactlyOnceWith("jumpToNote");
    });
});

describe("the workspaces of an empty tab", () => {
    it("hoists the workspace that is clicked, in its own split", async () => {
        const work = buildNote({
            title: "Work", "#workspace": "", "#iconClass": "bx bx-briefcase"
        });
        const home = buildNote({ title: "Home", "#workspace": "" });
        const { container, parent } = await mount("pane", [ work, home ]);
        const trigger = vi.spyOn(parent, "triggerCommand").mockReturnValue(undefined);

        const entries = [ ...container.querySelectorAll<HTMLElement>(".workspace-note") ];
        expect(entries.map((entry) => entry.textContent)).toEqual([ "Work", "Home" ]);
        expect(entries[0].querySelector(".workspace-icon")?.classList.contains("bx-briefcase"))
            .toBe(true);
        entries[1].click();
        expect(trigger).toHaveBeenCalledExactlyOnceWith("hoistNote", {
            noteId: home.noteId, ntxId: "pane"
        });
    });
});

async function mount(ntxId: string, workspaces: FNote[] = []) {
    vi.mocked(search.searchForNotes).mockResolvedValue(workspaces);
    const parent = new Component();
    let container = document.createElement("div");
    await act(async () => {
        container = renderInto(
            <ParentComponent.Provider value={parent}>
                <Empty
                    note={buildNote({ title: "New tab", type: "empty" as FNote["type"] })}
                    viewScope={undefined} ntxId={ntxId}
                    parentComponent={parent} noteContext={undefined}
                />
            </ParentComponent.Provider>
        );
    });
    return { container, parent };
}
