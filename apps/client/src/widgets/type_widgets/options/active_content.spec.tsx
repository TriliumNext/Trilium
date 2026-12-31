import type { ComponentProps } from "preact";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    /** What each category's search resolves to, keyed by category id. */
    found: {} as Record<string, { noteId: string; title: string }[]>,
    /** Holds back the searches that start while it is set. */
    held: undefined as Promise<void> | undefined,
    /** The last filter each search was asked for, so the debounce can be watched. */
    queried: [] as string[],
    enabled: true,
    /** Overrides `enabled` for single categories, by category id. */
    enabledIn: {} as Record<string, boolean>,
    properties: [] as unknown[],
    /** The tree the items are arranged in, when it is not one level of items. */
    locationTree: undefined as unknown[] | undefined,
    branchId: "branch-1" as string | undefined,
    setCategoryEnabled: vi.fn(),
    stored: { contentManagerSortOrder: "title", contentManagerViewMode: "category" } as Record<string, string>,
    saved: [] as [ string, string ][]
}));

vi.mock("../../../services/i18n", () => ({
    t: (key: string, values = {}) => [ key, ...Object.values(values) ].join(" ")
}));

/*
 * The data layer is stubbed out: what each category holds, and whether a note counts as enabled, is
 * decided by searches and attribute reads that `services/active_content` owns and its own spec
 * covers. What is left here — and what these cases are about — is which of the page's states is
 * shown for a given answer.
 */
vi.mock("../../../services/active_content", () => ({
    CONTENT_CATEGORIES: [
        { id: "templates", titleKey: "content_manager.category_templates", filter: "#template" },
        { id: "scripts", titleKey: "content_manager.category_scripts", filter: "#run" }
    ],
    findCategoryNotes: async (category: { id: string }, _sortOrder: string, titleFilter: string) => {
        mocks.queried.push(titleFilter);
        const found = mocks.found[category.id] ?? [];
        if (mocks.held) await mocks.held;
        return found;
    },
    isCategoryEnabled: (_note: unknown, category: { id: string }) =>
        mocks.enabledIn[category.id] ?? mocks.enabled,
    setCategoryEnabled: mocks.setCategoryEnabled,
    resolveProperties: () => mocks.properties,
    // One node per item, at the top level: the real grouping is this service's business, and the
    // page only walks whatever tree it is handed.
    buildLocationTree: (notes: { noteId: string; title: string }[]) =>
        mocks.locationTree ?? notes.map((note) => ({ note, isGroup: false, children: [] })),
    getDisplayedBranchId: () => mocks.branchId
}));

/*
 * The collection widget itself is not what these cases read — but the page hands it the two render
 * hooks that draw each row's detail and its menu, so the stub calls them the way the real list does.
 * A row's note is only ever read for its id here, the rest being this page's own business.
 */
vi.mock("../../collections/legacy/ListOrGridView", () => {
    // One object per id, kept: a row re-reads its setting whenever the note it was handed changes,
    // and a fresh object each render would look like a different note every time.
    const notes = new Map<string, object>();
    const noteFor = (noteId: string) => {
        const held = notes.get(noteId) ?? {
            noteId, title: `title of ${noteId}`,
            getBestNotePath: () => [ "root", "p", noteId ]
        };
        notes.set(noteId, held);
        return held;
    };

    return {
        ListView: ({ noteIds, listOptions }: {
            noteIds: string[];
            listOptions?: {
                expandDepth?: number;
                renderItemActions?: (note: object) => preact.ComponentChildren;
                renderItemMenu?: (note: object) => preact.ComponentChildren;
                resolveChildren?: (note: object) => { noteId: string }[];
            };
        }) => (
            <div
                className="list-stub" data-notes={noteIds.join(",")}
                data-expand-depth={listOptions?.expandDepth}
            >
                {noteIds.map((noteId) => (
                    <div
                        key={noteId} className="row-stub" data-note={noteId}
                        data-children={listOptions?.resolveChildren?.(noteFor(noteId))
                            .map((child) => child.noteId).join(",")}
                    >
                        {listOptions?.renderItemActions?.(noteFor(noteId))}
                        {listOptions?.renderItemMenu?.(noteFor(noteId))}
                    </div>
                ))}
            </div>
        )
    };
});

// The row menu reaches for the tab manager as it opens a note; nothing here presses it.
vi.mock("../../../components/app_context", () => ({
    default: {
        tabManager: {
            openContextWithNote: vi.fn(),
            getActiveContext: () => undefined,
            getActiveContextNotePath: () => undefined
        }
    }
}));

vi.mock("../../../services/branches", () => ({ default: { deleteNotes: vi.fn() } }));

vi.mock("./components/OptionsPageHeader", () => ({
    default: ({ below }: { below?: preact.ComponentChildren }) => <div className="header-stub">{below}</div>
}));

vi.mock("../../react/hooks/options", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../react/hooks/options")>()),
    useTriliumOption: (name: string) => [
        mocks.stored[name] ?? "",
        (value: string) => void mocks.saved.push([ name, value ])
    ]
}));

import appContext, { type EventData } from "../../../components/app_context";
import Component from "../../../components/component";
import attributeService from "../../../services/attributes";
import branches from "../../../services/branches";
import treeService from "../../../services/tree";
import * as utils from "../../../services/utils";
import { preloadDropdownPopups } from "../../react/Dropdown";
import { ParentComponent } from "../../react/react_utils";
import ActiveContent from "./active_content";

/** Only the fields the page itself reads; the rest of a type widget's props are the host's business. */
const PAGE_PROPS = { note: { noteId: "_optionsContentManager" } } as unknown as ComponentProps<typeof ActiveContent>;

let host: HTMLElement;
let component: Component;

beforeAll(() => preloadDropdownPopups());

beforeEach(() => {
    component = new Component();
    vi.useFakeTimers();
    mocks.found = {};
    mocks.held = undefined;
    mocks.queried = [];
    mocks.enabled = true;
    mocks.enabledIn = {};
    mocks.properties = [];
    mocks.locationTree = undefined;
    mocks.branchId = "branch-1";
    mocks.stored = { contentManagerSortOrder: "title", contentManagerViewMode: "category" };
    mocks.saved = [];
    host = document.body.appendChild(document.createElement("div"));
});

afterEach(() => {
    render(null, host);
    document.body.innerHTML = "";
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.clearAllMocks();
});

/** Opens the page and lets the per-category searches settle. */
async function open() {
    await act(async () => {
        render(null, host);
        render(
            <ParentComponent.Provider value={component}>
                <ActiveContent {...PAGE_PROPS} />
            </ParentComponent.Provider>,
            host);
    });
    await act(async () => {});
}

const lists = () => [ ...host.querySelectorAll(".list-stub") ].map((list) => list.getAttribute("data-notes"));
const filterBox = () => host.querySelector<HTMLInputElement>(".active-content-filter input");

describe("what the page shows for a given answer", () => {
    it("says it is still looking before the first search comes back", async () => {
        await act(async () => {
            render(<ActiveContent {...PAGE_PROPS} />, host);
        });

        // Nothing has resolved yet, which is not the same as there being nothing to show.
        expect(host.querySelector(".active-content-loading")).not.toBeNull();
    });

    it("says there is nothing yet, with a hint, once the searches come back empty", async () => {
        await open();

        expect(host.querySelector(".no-items")).not.toBeNull();
        expect(host.querySelector(".no-items small")).not.toBeNull();
        expect(host.querySelector(".active-content-loading")).toBeNull();
    });

    it("lists a category that holds something, and leaves out one that does not", async () => {
        mocks.found = { templates: [ { noteId: "a", title: "A" } ] };
        await open();

        expect(lists()).toEqual([ "a" ]);
        expect(host.querySelector(".no-items")).toBeNull();
    });
});

describe("filtering", () => {
    beforeEach(() => {
        mocks.found = { templates: [ { noteId: "a", title: "A" } ] };
    });

    it("keeps typing instant and only searches again once it stops", async () => {
        await open();
        mocks.queried = [];

        await act(async () => {
            const box = filterBox();
            if (box) {
                box.value = "tem";
                box.dispatchEvent(new Event("input", { bubbles: true }));
            }
        });

        // The box shows the text at once, but nothing has been searched for yet.
        expect(filterBox()?.value).toBe("tem");
        expect(mocks.queried).toEqual([]);

        await act(async () => { await vi.advanceTimersByTimeAsync(400); });
        expect(mocks.queried).toContain("tem");
    });

    it("says nothing matched rather than that there is nothing at all, while filtering", async () => {
        mocks.found = {};
        await open();

        await act(async () => {
            const box = filterBox();
            if (box) {
                box.value = "nothing";
                box.dispatchEvent(new Event("input", { bubbles: true }));
            }
        });
        await act(async () => { await vi.advanceTimersByTimeAsync(400); });

        // Content may well exist, just none matching — so the "nothing here yet" hint would mislead.
        expect(host.querySelector(".no-items small")).toBeNull();
        expect(host.querySelector(".no-items")?.textContent).toContain("content_manager.no_matches");
    });

    it("clears the box and searches for everything again, dropping the pending search with it", async () => {
        await open();

        await act(async () => {
            const box = filterBox();
            if (box) {
                box.value = "tem";
                box.dispatchEvent(new Event("input", { bubbles: true }));
            }
        });

        mocks.queried = [];
        await act(async () => void host.querySelector<HTMLButtonElement>(".input-clearer-button")?.click());
        await act(async () => { await vi.advanceTimersByTimeAsync(400); });

        expect(filterBox()?.value).toBe("");
        // The text just cleared must not be re-applied by the call that was already pending.
        expect(mocks.queried.every((query) => query === "")).toBe(true);
    });
});

describe("arranging the same items another way", () => {
    it("groups by where the items live rather than what they are, when asked to", async () => {
        mocks.found = { templates: [ { noteId: "a", title: "A" } ] };
        mocks.stored = { ...mocks.stored, contentManagerViewMode: "location" };
        await open();

        // The same notes, arranged by the tree the service handed back rather than by category.
        expect(lists()).toEqual([ "a" ]);
    });

    it("opens the groups of the tree only while it is filtered", async () => {
        mocks.found = { templates: [ { noteId: "a", title: "A" } ] };
        mocks.stored = { ...mocks.stored, contentManagerViewMode: "location" };
        await open();
        const depth = () =>
            Number(host.querySelector<HTMLElement>(".list-stub")?.dataset.expandDepth);
        expect(depth()).toBe(0);

        await act(async () => {
            const box = filterBox();
            if (!box) throw new Error("The page has no filter box.");
            box.value = "a";
            box.dispatchEvent(new Event("input", { bubbles: true }));
        });
        await act(async () => { await vi.advanceTimersByTimeAsync(400); });
        expect(depth()).toBe(Number.MAX_SAFE_INTEGER);
    });

    it("writes the chosen arrangement back, so the page opens the same way next time", async () => {
        await open();

        const [ , location ] = [ ...host.querySelectorAll<HTMLElement>(".active-content-view-choice button") ];
        await act(async () => location?.click());

        expect(mocks.saved).toContainEqual([ "contentManagerViewMode", "location" ]);
    });
});

/**
 * Each row's own controls, drawn by the hooks the page hands the list: what the item is, and the one
 * switch that turns it off.
 */
describe("a row's detail and its switch", () => {
    const toggles = () => [ ...host.querySelectorAll<HTMLInputElement>(".row-stub input.switch-toggle") ];

    beforeEach(() => {
        mocks.found = { templates: [ { noteId: "a", title: "A" } ] };
    });

    it("gives each item a switch reading whether its content is on", async () => {
        await open();
        expect(toggles()[0]?.checked).toBe(true);

        mocks.enabled = false;
        await open();
        expect(toggles()[0]?.checked).toBe(false);
    });

    it("writes through to the one category it was switched under, never to the note as a whole", async () => {
        await open();
        await act(async () => void toggles()[0]?.dispatchEvent(new Event("input", { bubbles: true })));

        // A note can be active content in several ways at once, and one switch over all of them
        // would overwrite the states the user never touched.
        expect(mocks.setCategoryEnabled).toHaveBeenCalledTimes(1);
        const [ , category, willEnable ] = mocks.setCategoryEnabled.mock.calls[0];
        expect((category as { id: string }).id).toBe("templates");
        expect(willEnable).toBe(false);
    });

    it("names the category on a row only where the headings do not already say it", async () => {
        await open();
        // Filed under its category's own heading, so saying it again on the row would be noise.
        expect(host.querySelectorAll(".row-stub .active-content-badge")).toHaveLength(0);

        mocks.stored = { ...mocks.stored, contentManagerViewMode: "location" };
        await open();
        // Arranged by place instead, where nothing else says what the item is.
        expect(host.querySelectorAll(".row-stub .active-content-badge")).toHaveLength(1);
    });

    it("offers each item the same menu, whichever way the list is arranged", async () => {
        await open();
        expect(host.querySelectorAll(".row-stub .active-content-item-menu")).toHaveLength(1);
    });

    it("shows the properties of an item, as badges where they ask for it", async () => {
        mocks.properties = [
            {
                titleKey: "trigger", badge: true,
                values: [ { titleKey: "hourly" }, { text: "main" } ]
            },
            { titleKey: "instance", values: [ { text: "one" }, { titleKey: "two" } ] }
        ];
        await open();

        const row = host.querySelector(".row-stub");
        const textsOf = (selector: string) =>
            [ ...row?.querySelectorAll(selector) ?? [] ].map((element) => element.textContent);
        expect(textsOf(".active-content-badge")).toEqual([ "hourly", "main" ]);
        expect(textsOf(".active-content-property")).toEqual([ "instance: one, two" ]);
    });

    it("opens the note in a new tab or deletes it where it is shown", async () => {
        await open();
        // The menu closes on each press.
        const pick = async (key: string) => {
            const items = await openMenu(".row-stub .active-content-item-menu button");
            const item = items().find((entry) => entry.textContent?.includes(key));
            expect(item).toBeDefined();
            await act(async () => item?.click());
        };

        await pick("link_context_menu.open_note_in_new_tab");
        expect(appContext.tabManager.openContextWithNote)
            .toHaveBeenCalledExactlyOnceWith("a", { hoistedNoteId: null });

        mocks.branchId = undefined;
        await pick("tree-context-menu.delete");
        expect(branches.deleteNotes).not.toHaveBeenCalled();
        mocks.branchId = "branch-1";
        await pick("tree-context-menu.delete");
        expect(branches.deleteNotes)
            .toHaveBeenCalledExactlyOnceWith([ "branch-1" ], false, false);
    });

    it("follows a change made elsewhere to the switch and to the list", async () => {
        await open();
        vi.spyOn(attributeService, "isAffecting").mockReturnValue(true);
        expect(toggles()[0]?.checked).toBe(true);
        mocks.enabled = false;
        mocks.found = { ...mocks.found, scripts: [ { noteId: "b", title: "B" } ] };
        const reload = (attributes: object[], noteIds: string[]) => act(async () => {
            await component.handleEvent("entitiesReloaded", {
                loadResults: { getAttributeRows: () => attributes, getNoteIds: () => noteIds }
            } as unknown as EventData<"entitiesReloaded">);
        });

        await reload([], []);
        expect(lists()).toEqual([ "a" ]);
        await reload([ { attributeId: "x" } ], []);
        await act(async () => {});
        expect(lists()).toEqual([ "a", "b" ]);
        expect(toggles()[0]?.checked).toBe(false);
    });

    it("keeps the newest answer when an older search ends after it", async () => {
        await open();
        const reload = () => act(async () => {
            await component.handleEvent("entitiesReloaded", {
                loadResults: { getAttributeRows: () => [], getNoteIds: () => [ "x" ] }
            } as unknown as EventData<"entitiesReloaded">);
        });
        let release = () => {};
        mocks.held = new Promise<void>((resolve) => { release = resolve; });
        mocks.found = { templates: [ { noteId: "old", title: "Old" } ] };
        await reload();
        expect(lists()).toEqual([ "a" ]);

        mocks.held = undefined;
        mocks.found = { templates: [ { noteId: "new", title: "New" } ] };
        await reload();
        await act(async () => {});
        expect(lists()).toEqual([ "new" ]);
        await act(async () => {
            release();
            await vi.advanceTimersByTimeAsync(1);
        });
        expect(lists()).toEqual([ "new" ]);
    });

    it("counts the items below a folder, which has no switch or menu", async () => {
        const item = (noteId: string, children: object[] = []) =>
            ({ note: { noteId }, isGroup: false, children });
        mocks.found = { templates: [ { noteId: "a", title: "A" }, { noteId: "b", title: "B" } ] };
        mocks.locationTree = [
            { note: { noteId: "folder" }, isGroup: true, children: [ item("a", [ item("b") ]) ] },
            item("b")
        ];
        mocks.stored = { ...mocks.stored, contentManagerViewMode: "location" };
        await open();

        const [ folder, plain ] = host.querySelectorAll<HTMLElement>(".row-stub");
        expect(folder.dataset.children).toBe("a");
        expect(folder.querySelector(".active-content-item-count")?.textContent)
            .toBe("content_manager.item_count 2");
        expect(folder.querySelector(".switch-toggle, .active-content-item-menu")).toBeNull();
        expect(plain.dataset.children).toBe("");
        expect(plain.querySelector(".active-content-item-count")).toBeNull();
        expect(plain.querySelector(".switch-toggle")).not.toBeNull();
        expect(plain.querySelector(".active-content-item-menu")).not.toBeNull();
    });
});

describe("the row of a note of several categories on a phone", () => {
    beforeEach(async () => {
        vi.spyOn(utils, "isMobile").mockReturnValue(true);
        vi.spyOn(treeService, "getNotePathTitle")
            .mockImplementation(async (notePath) => `title of ${notePath}`);
        const note = { noteId: "a", title: "A" };
        mocks.found = { templates: [ note ], scripts: [ note ] };
        mocks.enabledIn = { templates: false, scripts: true };
        mocks.stored = { ...mocks.stored, contentManagerViewMode: "location" };
        await open();
    });

    it("turns them all on or off with one switch", async () => {
        const toggles = host.querySelectorAll<HTMLInputElement>(".row-stub input.switch-toggle");
        expect(toggles).toHaveLength(1);
        // It is on as long as one category is.
        expect(toggles[0].checked).toBe(true);
        await act(async () => void toggles[0].dispatchEvent(new Event("input", { bubbles: true })));
        expect(mocks.setCategoryEnabled.mock.calls
            .map(([ , category, willEnable ]) => [ category.id, willEnable ]))
            .toEqual([ [ "templates", false ], [ "scripts", false ] ]);
    });

    it("tells in its menu where it is, and has a switch for each category there", async () => {
        const items = await openMenu(".row-stub .active-content-item-menu button");
        await vi.waitFor(() => {
            expect(document.querySelector(".active-content-item-location")?.textContent)
                .toBe("title of root/p");
        });
        expect(document.querySelector(".active-content-item-name")?.textContent)
            .toBe("title of a");

        const itemOf = (key: string) => items().find((item) => item.textContent?.includes(key));
        const switchOf = (key: string) =>
            itemOf(key)?.querySelector<HTMLInputElement>("input.switch-toggle");
        expect(switchOf("content_manager.category_templates")?.checked).toBe(false);
        expect(switchOf("content_manager.category_scripts")?.checked).toBe(true);
        await act(async () => itemOf("content_manager.category_templates")?.click());
        expect(switchOf("content_manager.category_templates")?.checked).toBe(true);
        expect(mocks.setCategoryEnabled).toHaveBeenCalledOnce();
        const [ , category, willEnable ] = mocks.setCategoryEnabled.mock.calls[0];
        expect([ category.id, willEnable ]).toEqual([ "templates", true ]);
    });
});

describe("the switch of a category in the menu of a row", () => {
    it("follows a change made elsewhere to an attribute of the note only", async () => {
        vi.spyOn(utils, "isMobile").mockReturnValue(true);
        vi.spyOn(treeService, "getNotePathTitle").mockResolvedValue("");
        const note = { noteId: "a", title: "A" };
        mocks.found = { templates: [ note ], scripts: [ note ] };
        mocks.stored = { ...mocks.stored, contentManagerViewMode: "location" };
        await open();
        const items = await openMenu(".row-stub .active-content-item-menu button");
        const isOn = () => items()
            .find((item) => item.textContent?.includes("content_manager.category_scripts"))
            ?.querySelector<HTMLInputElement>("input.switch-toggle")?.checked;
        expect(isOn()).toBe(true);

        const affecting = vi.spyOn(attributeService, "isAffecting").mockReturnValue(false);
        const reload = () => act(async () => {
            await component.handleEvent("entitiesReloaded", {
                loadResults: {
                    getAttributeRows: () => [ { attributeId: "x" } ], getNoteIds: () => []
                }
            } as unknown as EventData<"entitiesReloaded">);
        });
        mocks.enabled = false;
        await reload();
        expect(isOn()).toBe(true);
        affecting.mockReturnValue(true);
        await reload();
        expect(isOn()).toBe(false);
    });
});

describe("the order of the items", () => {
    it("marks the stored order and writes back the picked one", async () => {
        await open();
        const items = await openMenu(".active-content-toolbar .bx-sort");
        const [ byTitle, byDate ] = items();
        expect(byTitle.querySelector(".bx-check")).not.toBeNull();
        expect(byDate.querySelector(".bx-check")).toBeNull();

        await act(async () => byDate.click());
        expect(mocks.saved).toEqual([ [ "contentManagerSortOrder", "dateCreated" ] ]);
    });
});

/** Opens a menu, and returns what reads its items. */
async function openMenu(selector: string) {
    const button = host.querySelector<HTMLElement>(selector);
    if (!button) throw new Error(`The page has no ${selector}.`);
    await act(async () => button.click());
    await act(async () => {});
    return () => [ ...document.querySelectorAll<HTMLElement>(".dropdown-menu .dropdown-item") ];
}
