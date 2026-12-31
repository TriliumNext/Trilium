import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import appContext, { type EventData } from "../../components/app_context";
import Component from "../../components/component";
import FAttribute from "../../entities/fattribute";
import FNote from "../../entities/fnote";
import attributes from "../../services/attributes";
import bulk_action, { ACTION_GROUPS } from "../../services/bulk_action";
import search from "../../services/search";
import server from "../../services/server";
import toast from "../../services/toast";
import tree from "../../services/tree";
import ws from "../../services/ws";
import { renderInto } from "../../test/render";
import { ActionDefinition } from "../bulk_actions/abstract_bulk_action";
import DeleteNoteBulkAction from "../bulk_actions/note/delete_note";
import { preloadDropdownPopups } from "../react/Dropdown";
import { ParentComponent } from "../react/react_utils";
import SearchDefinition from "./SearchDefinition";

beforeAll(() => preloadDropdownPopups());

// Echoes the key, so a spec can find a button by its label.
vi.mock("../../services/i18n", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../services/i18n")>()),
    t: (key: string, values: { notePathTitle?: string } = {}) =>
        [ key, values.notePathTitle ].filter(Boolean).join(" ")
}));

// Stands in for the CodeMirror editor, which loads on demand and is covered by its own spec.
let editorProps: { onChange(value: string): void, onEnter(): void } | undefined;
vi.mock("./SearchStringEditor", () => ({
    default: (props: { onChange(value: string): void, onEnter(): void }) => {
        editorProps = props;
        return <input />;
    }
}));

let resolveSetLabel: (() => void) | undefined;

beforeEach(() => {
    editorProps = undefined;
    resolveSetLabel = undefined;
    vi.spyOn(attributes, "setLabel").mockImplementation(() => new Promise<void>((resolve) => {
        resolveSetLabel = resolve;
    }));
    vi.spyOn(search, "runSearchNote").mockResolvedValue({ error: undefined });
    vi.spyOn(server, "post").mockResolvedValue(undefined);
    vi.spyOn(bulk_action, "parseActions").mockReturnValue([]);
    vi.spyOn(toast, "showMessage").mockImplementation(() => {});
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe("the search definition", () => {
    it("lays each parameter and bulk action out as a segment of the card", () => {
        vi.spyOn(bulk_action, "parseActions").mockReturnValue([
            new DeleteNoteBulkAction({ attributeId: "action1" } as FAttribute, {} as ActionDefinition)
        ]);
        const container = renderDefinition([ "searchString", "fastSearch" ]);
        const segments = [
            ...container.querySelectorAll(".search-definition-widget > .tn-card > .tn-card-body > *")
        ];

        expect(segments.map((segment) => segment.matches(".tn-card-section")))
            .toStrictEqual([ true, true, true, true ]);
        expect(segments[0]?.matches(".search-option.searchString")).toBe(true);
        expect(segments[1]?.matches(".search-option.fastSearch")).toBe(true);
        expect(segments[2]?.matches(".bulk-action")).toBe(true);
        expect(segments[3]?.matches(".search-definition-actions")).toBe(true);
        expect(segments[3]?.querySelector(".search-definition-add")).not.toBeNull();
        expect(segments[3]?.querySelector(".tn-split-button")).not.toBeNull();
    });

    it("shows a search error as a segment under the search string", async () => {
        vi.spyOn(search, "runSearchNote").mockResolvedValue({ error: "Unexpected token" });
        const container = renderDefinition();

        act(() => editorProps?.onEnter());
        await settle();

        const error = container.querySelector(
            ".search-option.searchString + .tn-card-section.search-definition-error");
        expect(error?.textContent).toContain("Unexpected token");

        vi.mocked(search.runSearchNote).mockResolvedValue({ error: undefined });
        act(() => editorProps?.onEnter());
        await settle();
        expect(container.querySelector(".search-definition-error")).toBeNull();
    });

    it("describes an option that configures nothing instead of offering help", () => {
        const container = renderDefinition([ "searchString", "fastSearch", "debug" ]);

        for (const [ name, text ] of [
            [ "fastSearch", "fast_search.description" ],
            [ "debug", "debug.debug_info" ]
        ]) {
            const row = container.querySelector(`.search-option.${name}`);
            expect(row?.querySelector(".search-option-description")?.textContent).toContain(text);
            expect(row?.querySelector(".help-dropdown")).toBeNull();
        }

        expect(container.querySelector(".search-option.searchString .help-dropdown")).not.toBeNull();
    });

    it("offers the unused options and the bulk actions from the same menu", async () => {
        const container = renderDefinition();
        const toggle = container.querySelector<HTMLButtonElement>(".search-definition-add button");
        await act(async () => toggle?.click());

        const menu = document.querySelector(".action-add-menu");
        expect(menu?.textContent).toContain("limit.limit");
        expect(menu?.querySelector(".dropdown-header")?.textContent).toBe("bulk_actions.bulk_actions");

        const groups = [ ...menu?.querySelectorAll(".dropdown-submenu") ?? [] ]
            .map((row) => row.textContent?.trim());
        expect(groups).toEqual([
            "bulk_actions.labels", "bulk_actions.relations", "bulk_actions.notes", "bulk_actions.other"
        ]);
    });

    it.each([
        [ "search", "search_definition.search_button", () => search.runSearchNote ],
        [ "search & execute", "search_definition.search_execute", () => server.post ]
    ])("saves a search string still being typed before the %s button runs it", async (_, label, getRequest) => {
        const container = renderDefinition();

        act(() => editorProps?.onChange("#book #year"));
        const button = await findAction(container, label);
        expect(button).toBeDefined();
        act(() => button?.click());
        await settle();

        expect(attributes.setLabel).toHaveBeenCalledWith("search1", "searchString", "#book #year");
        // The search must not reach the server before the label it reads is saved.
        expect(getRequest()).not.toHaveBeenCalled();

        resolveSetLabel?.();
        await settle();

        expect(getRequest()).toHaveBeenCalledTimes(1);
    });

    it("saves the search string before Enter runs it", async () => {
        const component = new Component();
        renderDefinition([ "searchString" ], {}, component);

        act(() => editorProps?.onChange("#book #year"));
        act(() => editorProps?.onEnter());
        await settle();

        expect(attributes.setLabel).toHaveBeenCalledWith("search1", "searchString", "#book #year");
        expect(search.runSearchNote).not.toHaveBeenCalled();

        resolveSetLabel?.();
        await settle();

        expect(search.runSearchNote)
            .toHaveBeenCalledExactlyOnceWith(component, "search1", "ntx1");
    });

    it("reports the executed actions and searches again", async () => {
        const container = renderDefinition();
        const execute = await findAction(container, "search_definition.search_execute");
        act(() => execute?.click());
        await settle();

        expect(server.post)
            .toHaveBeenCalledExactlyOnceWith("search-and-execute-note/search1");
        expect(search.runSearchNote).toHaveBeenCalledOnce();
        expect(toast.showMessage)
            .toHaveBeenCalledExactlyOnceWith("search_definition.actions_executed", 3000);
    });

    it("saves a temporary search into the tree and opens it", async () => {
        const setNote = vi.fn();
        appContext.tabManager = {
            getActiveContext: () => ({ setNote })
        } as unknown as typeof appContext.tabManager;
        let sync = () => {};
        vi.spyOn(ws, "waitForMaxKnownEntityChangeId").mockReturnValue(new Promise((resolve) => {
            sync = resolve;
        }));
        vi.spyOn(tree, "getNotePathTitle")
            .mockImplementation(async (notePath) => `title of ${notePath}`);

        // A search that is already in the tree has nowhere to be saved.
        const saved = renderDefinition();
        expect(await findAction(saved, "search_definition.search_execute")).toBeDefined();
        expect(await findAction(saved, "search_definition.save_to_note")).toBeUndefined();

        vi.mocked(server.post).mockResolvedValue({});
        const container = renderDefinition([ "searchString" ], { isHiddenCompletely: () => true });
        const save = await findAction(container, "search_definition.save_to_note");
        act(() => save?.click());
        await settle();
        expect(server.post).toHaveBeenCalledExactlyOnceWith(
            "special-notes/save-search-note", { searchNoteId: "search1" });
        // Without a path the note was not saved, so there is nothing to open.
        expect(setNote).not.toHaveBeenCalled();
        expect(toast.showMessage).not.toHaveBeenCalled();

        vi.mocked(server.post).mockResolvedValue({ notePath: "root/search1" });
        act(() => save?.click());
        await settle();
        // The note is opened once the client knows where it is.
        expect(setNote).not.toHaveBeenCalled();
        sync();
        await settle();
        expect(setNote).toHaveBeenCalledExactlyOnceWith("root/search1");
        expect(toast.showMessage).toHaveBeenCalledExactlyOnceWith(
            "search_definition.search_note_saved title of root/search1");
    });

    it("adds the picked option with its default value, or the picked bulk action", async () => {
        const setAttribute = vi.spyOn(attributes, "setAttribute").mockResolvedValue(undefined);
        const addAction = vi.spyOn(bulk_action, "addAction").mockResolvedValue(undefined);
        const container = renderDefinition();
        const pick = async (...labels: string[]) => {
            const toggle = container
                .querySelector<HTMLButtonElement>(".search-definition-add button");
            await act(async () => toggle?.click());
            for (const label of labels) {
                const item = await vi.waitFor(() => {
                    const found = [ ...document.querySelectorAll<HTMLElement>(".dropdown-item") ]
                        .findLast((entry) => entry.textContent?.includes(label));
                    if (!found) throw new Error(`The menu has no ${label}.`);
                    return found;
                });
                await act(async () => item.click());
            }
        };

        await pick("limit.limit");
        expect(setAttribute.mock.calls.map(([ note, ...rest ]) => [ note.noteId, ...rest ]))
            .toEqual([ [ "search1", "label", "limit", "10" ] ]);
        await pick("debug.debug");
        expect(setAttribute.mock.lastCall?.slice(1)).toEqual([ "label", "debug", "" ]);
        expect(addAction).not.toHaveBeenCalled();

        const [ { title, actions: [ { actionName, actionTitle } ] } ] = ACTION_GROUPS;
        await pick(title, actionTitle);
        expect(addAction).toHaveBeenCalledExactlyOnceWith("search1", actionName);
    });

    it("follows the options and the bulk actions of the note as they change", async () => {
        const labels = [ "searchString" ];
        const component = new Component();
        const container = renderDefinition(labels, {}, component);
        const affecting = vi.spyOn(attributes, "isAffecting").mockReturnValue(false);
        const reload = (row: { type: string, name: string }) => act(async () => {
            await component.handleEvent("entitiesReloaded", {
                loadResults: { getAttributeRows: () => [ row ], isEmptyForTree: () => true }
            } as unknown as EventData<"entitiesReloaded">);
        });

        labels.push("fastSearch");
        await reload({ type: "label", name: "fastSearch" });
        expect(container.querySelector(".search-option.fastSearch")).toBeNull();
        affecting.mockReturnValue(true);
        await reload({ type: "label", name: "fastSearch" });
        expect(container.querySelector(".search-option.fastSearch")).not.toBeNull();

        vi.mocked(bulk_action.parseActions).mockReturnValue([
            new DeleteNoteBulkAction(
                { attributeId: "action1" } as FAttribute, {} as ActionDefinition)
        ]);
        await reload({ type: "label", name: "limit" });
        expect(container.querySelector(".bulk-action")).toBeNull();
        await reload({ type: "label", name: "action" });
        expect(container.querySelector(".bulk-action")).not.toBeNull();
    });
});

function renderDefinition(
    labels = [ "searchString" ], overrides: Partial<FNote> = {}, component: Component | null = null
) {
    const note = {
        noteId: "search1",
        title: "search1",
        getLabelValue: (name: string) => (name === "searchString" ? "#book" : null),
        getAttribute: (type: string, name: string) =>
            (type === "label" && labels.includes(name) ? {} : undefined),
        getAttributes: () => [],
        isHiddenCompletely: () => false,
        ...overrides
    } as unknown as FNote;

    let container: HTMLDivElement | undefined;
    act(() => {
        container = renderInto(
            <ParentComponent.Provider value={component}>
                <SearchDefinition note={note} ntxId="ntx1" />
            </ParentComponent.Provider>
        );
    });
    if (!container) {
        throw new Error("The search definition did not render.");
    }
    return container;
}

async function settle() {
    await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
    });
}

/** The button named `label`, opening the split button's menu when it is one of the actions there. */
async function findAction(container: HTMLElement, label: string) {
    const button = [ ...container.querySelectorAll("button") ].find((b) => b.textContent?.includes(label));
    if (button) {
        return button;
    }

    const toggle = container.querySelector<HTMLButtonElement>(".dropdown-toggle-split");
    await act(async () => toggle?.click());
    return [ ...document.querySelectorAll<HTMLElement>(".dropdown-item") ]
        .find((item) => item.textContent?.includes(label));
}
