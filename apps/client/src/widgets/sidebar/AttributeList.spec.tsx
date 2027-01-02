import { getTranslationName } from "@triliumnext/commons/src/lib/localized_labels.js";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import FNote from "../../entities/fnote";

// The panel follows whichever note is being read; the tests hand it one directly. Handing it another
// redraws it, as the real hook does by listening for the switch — rendering the panel a second time
// would not: the same element with no props of its own is the same vnode to Preact, which skips it.
const shownNote = vi.hoisted(() => ({ current: null as FNote | null, listeners: new Set<() => void>() }));
vi.mock("../react/hooks/tree", async (importOriginal) => {
    const { useEffect, useState } = await import("preact/hooks");

    return {
        ...(await importOriginal<typeof import("../react/hooks/tree")>()),
        useActiveNoteContext: () => {
            const [ , setRevision ] = useState(0);
            useEffect(() => {
                const listener = () => setRevision((revision) => revision + 1);
                shownNote.listeners.add(listener);
                return () => shownNote.listeners.delete(listener);
            }, []);

            return { note: shownNote.current };
        }
    };
});

// Deleting is confirmed first, and adding goes through a menu; neither dialog belongs to this widget.
const confirm = vi.hoisted(() => vi.fn(async () => true));
vi.mock("../../services/dialog", () => ({ default: { confirm } }));
const showContextMenu = vi.hoisted(() => vi.fn(async (_opts: AddMenuCall) => {}));
vi.mock("../../menus/context_menu", () => ({ default: { show: showContextMenu } }));

/** What the add button asks the context menu to show: a kind per entry, and a rule between groups. */
interface AddMenuCall {
    items: {
        kind?: string;
        uiIcon?: string;
        handler?: () => void;
        items?: { title: string; handler: () => void }[];
    }[];
}

// Copying and pasting report what they did; the toasts themselves belong to no widget.
const toast = vi.hoisted(() => ({ showMessage: vi.fn(), showError: vi.fn() }));
vi.mock("../../services/toast", () => ({ default: toast }));

// A relation's target is picked in an Algolia autocomplete bound to jQuery, which is not loaded here:
// a bare box stands in, reporting whatever is typed into it as the noteId picked.
vi.mock("../react/NoteAutocomplete", async () => {
    const { h } = await import("preact");

    return {
        default: ({ noteId, noteIdChanged }: { noteId?: string; noteIdChanged?: (noteId: string) => void }) =>
            h("input", {
                className: "note-autocomplete-stub",
                value: noteId ?? "",
                onInput: (e: Event) => noteIdChanged?.((e.target as HTMLInputElement).value)
            })
    };
});

import appContext from "../../components/app_context";
import type Component from "../../components/component";
import FAttribute, { FAttributeRow } from "../../entities/fattribute";
import {
    getHeldAttributes, holdAttributes, writeAttributes
} from "../../services/attribute_clipboard";
import type { Attribute } from "../../services/attribute_parser";
import froca from "../../services/froca";
import { getDisplayLocales } from "../../services/i18n";
import type LoadResults from "../../services/load_results";
import noteAttributeCache from "../../services/note_attribute_cache";
import options from "../../services/options";
import server from "../../services/server";
import { buildNote } from "../../test/easy-froca";
import { preloadDropdownPopups } from "../react/Dropdown";
import { ParentComponent } from "../react/react_utils";
import AttributeList, { getAttributeKind, getDisplayName, listInherited, listInternal, listOwned, splitIntoSections } from "./AttributeList";
import { TabHeaderSlot } from "./RightPanelWidget";

beforeAll(() => preloadDropdownPopups());

describe("listOwned", () => {
    it("orders by position and leaves out the attributes Trilium maintains itself", () => {
        const rows = listOwned([
            attribute({ name: "second", position: 20 }),
            attribute({ type: "relation", name: "internalLink", value: "target", position: 30 }),
            attribute({ name: "first", position: 10, value: "red", isInheritable: true })
        ]);

        expect(rows.map((row) => row.name)).toEqual([ "first", "second" ]);
        expect(rows[0]).toMatchObject({
            type: "label", name: "first", value: "red", isInheritable: true
        });
    });
});

describe("listInherited", () => {
    it("keeps only what comes from other notes, grouped by the note it comes from", () => {
        const rows = listInherited([
            attribute({ noteId: "bbb", name: "fromB2", position: 20 }),
            attribute({ noteId: "own", name: "ownLabel" }),
            attribute({ noteId: "aaa", name: "fromA" }),
            attribute({ noteId: "bbb", name: "fromB1", position: 10 })
        ], "own");

        expect(rows.map((row) => row.name)).toEqual([ "fromA", "fromB1", "fromB2" ]);
        expect(rows.map((row) => row.noteId)).toEqual([ "aaa", "bbb", "bbb" ]);
    });
});

describe("listInternal", () => {
    it("keeps exactly what the owned list leaves out: what Trilium wrote from the note's content", () => {
        const rows = listInternal([
            attribute({ name: "author", value: "Elian" }),
            attribute({ type: "relation", name: "internalLink", value: "target", position: 30 }),
            attribute({ type: "relation", name: "imageLink", value: "image", position: 20 })
        ]);

        expect(rows.map((row) => row.name)).toEqual([ "imageLink", "internalLink" ]);
    });
});

describe("splitIntoSections", () => {
    it("sets the definitions of either aside, the note's own first, and splits the rest by ownership", () => {
        const sections = splitIntoSections(
            [ plain("cssClass"), plain("label:priority"), plain("relation:owner") ],
            [ plain("archived", "parent"), plain("label:status", "template") ]
        );

        expect(sections.owned.map((entry) => entry.attribute.name)).toEqual([ "cssClass" ]);
        expect(sections.inherited.map((entry) => entry.attribute.name)).toEqual([ "archived" ]);
        expect(sections.definitions.map((entry) => entry.attribute.name))
            .toEqual([ "label:priority", "relation:owner", "label:status" ]);
        // Which of the definitions the note may edit is the row's to know, the card holding both.
        expect(sections.definitions.map((entry) => entry.isOwned)).toEqual([ true, true, false ]);
    });

    it("sorts the names Trilium reads for itself last, each group keeping its order", () => {
        const { owned } = splitIntoSections(
            [ plain("cssClass"), plain("rating"), plain("archived"), plain("author") ],
            []
        );

        expect(owned.map((entry) => entry.attribute.name)).toEqual([ "rating", "author", "cssClass", "archived" ]);
        expect(owned.map((entry) => entry.isSystem)).toEqual([ false, false, true, true ]);
    });

    it("puts the translations below the label of their note, in the group of the label", () => {
        const { owned, inherited } = splitIntoSections(
            [
                plain("locale:ro:greeting"), plain("locale:ro:executeTitle"), plain("executeTitle"),
                plain("greeting"), plain("rating"), plain("locale:de:greeting"),
                plain("locale:ro:missing")
            ],
            [
                plain("greeting", "a"), plain("rating", "a"), plain("greeting", "b"),
                plain("locale:ro:greeting", "b"), plain("locale:ro:greeting", "a")
            ]
        );

        expect(owned.map(({ attribute }) => attribute.name)).toEqual([
            "greeting", "locale:ro:greeting", "locale:de:greeting", "rating", "locale:ro:missing",
            "executeTitle", "locale:ro:executeTitle"
        ]);
        expect(inherited.map(({ attribute }) => `${attribute.noteId} ${attribute.name}`)).toEqual([
            "a greeting", "a locale:ro:greeting", "a rating", "b greeting", "b locale:ro:greeting"
        ]);
    });
});

describe("getAttributeKind / getDisplayName", () => {
    it("tells a definition from what it defines, and shows it without its prefix", () => {
        const cases: [ FAttributeRow["type"], string, string, string ][] = [
            // type, name, expected kind, expected displayed name
            [ "label", "color", "label", "color" ],
            [ "relation", "template", "relation", "template" ],
            [ "label", "label:color", "label-definition", "color" ],
            [ "label", "relation:author", "relation-definition", "author" ],
            // A bare prefix defines nothing, so it stays an ordinary label — name and all.
            [ "label", "label:", "label", "label:" ]
        ];

        for (const [ type, name, expectedKind, expectedName ] of cases) {
            const attrType = getAttributeKind({ type, name });
            expect(attrType, name).toBe(expectedKind);
            expect(getDisplayName({ type, name }, attrType), name).toBe(expectedName);
        }
    });

    it("shows a translation as its label with the language", () => {
        const nameOf = (name: string) => getDisplayName({ type: "label", name }, "label");
        expect(nameOf("locale:ro:greeting")).toBe("greeting (Română)");
        // A color cannot have translations, so this is a label like any other.
        expect(nameOf("locale:ro:color")).toBe("locale:ro:color");
        expect(getDisplayName({ type: "relation", name: "locale:ro:greeting" }, "relation"))
            .toBe("locale:ro:greeting");
    });
});

describe("AttributeList", () => {
    let container: HTMLElement;
    let put: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        vi.clearAllMocks();
        options.set("rightPaneCollapsedItems", "[]");
        // A release build, unless the test at hand is about what only a development one shows.
        setDevBuild(false);
        put = vi.fn(async () => ({}));
        server.put = put as unknown as typeof server.put;
        // The detail popup looks up the notes sharing the attribute it opens on, against the tab the
        // note is being read in — neither of which a rendered widget brings with it.
        server.post = (async () => ({ results: [], count: 0 })) as unknown as typeof server.post;
        appContext.tabManager = { getActiveContext: () => null } as typeof appContext.tabManager;
        container = document.createElement("div");
        document.body.appendChild(container);
    });

    afterEach(() => {
        render(null, container);
        container.remove();
        for (const orphan of document.querySelectorAll(".attr-detail")) {
            orphan.remove();
        }
    });

    it("holds the note's own attributes, the inherited ones and the definitions of either in a card each", () => {
        renderPanel(noteWithAttributes());

        // Each card counts its rows in its title.
        expect(card("attributes-inherited").querySelector(".attribute-run-count")?.textContent).toBe("2");
        expect(cardIds()).toEqual([ "attributes", "attributes-inherited", "attributes-definitions" ]);
        expect(namesIn(card("attributes"))).toEqual([ "author", "cssClass", "template" ]);
        expect(namesIn(card("attributes-inherited"))).toEqual([ "inheritedLabel", "archived" ]);
        // The definitions of both notes share a group, the note's own first, and lose their prefix.
        expect(namesIn(card("attributes-definitions"))).toEqual([ "priority", "status" ]);

        // The kind is carried by the icon; a definition takes the icon of the field it sets up.
        expect(iconsIn(card("attributes"))).toEqual([ "bx bx-hash", "bx bx-hash", "bx bx-transfer" ]);

        // The icon also carries the row's one tooltip — the row itself has none to compete with it.
        // Only its presence: the wording is translated, and translations stay unloaded here.
        expect(container.querySelector(".attribute-row")?.hasAttribute("title")).toBe(false);
        expect(container.querySelector(".attribute-kind")?.hasAttribute("title")).toBe(true);
        // A definition that names no type sets up a text field, and takes that field's icon.
        expect(iconsIn(card("attributes-definitions"))).toEqual([ "bx bx-calendar", "bx bx-text" ]);

        // The names Trilium reads for itself come last, below a rule, and are marked as such.
        expect(card("attributes").querySelectorAll("hr.attribute-rows-divider")).toHaveLength(1);
        expect([ ...card("attributes").querySelectorAll(".attribute-kind") ]
            .map((kind) => kind.className.includes("marker-system")))
            .toEqual([ false, true, true ]);

        // A row of the note's own is deletable and unattributed; an inherited one names its note instead.
        expect(card("attributes").querySelectorAll(".attribute-delete-button")).toHaveLength(3);
        expect(card("attributes").querySelectorAll(".attribute-owner")).toHaveLength(0);
        expect(card("attributes-inherited").querySelectorAll(".attribute-delete-button")).toHaveLength(0);
        expect(card("attributes-inherited").querySelectorAll(".attribute-owner")).toHaveLength(2);
        // Only what the note may edit is deletable, whichever run it is in.
        expect(card("attributes-definitions").querySelectorAll(".attribute-delete-button")).toHaveLength(1);

        // An inheritable attribute is marked, and every definition previews what it sets up — a
        // set-holding one (label:status, "multi") by a mark of its own rather than by words.
        expect(card("attributes-inherited").querySelectorAll(".attribute-marker")).toHaveLength(2);
        expect(card("attributes-definitions").querySelectorAll(".attribute-value.definition")).toHaveLength(2);
        expect(card("attributes-definitions").querySelectorAll(".definition-marker")).toHaveLength(1);
    });

    it("lists the attributes of a note that cannot be edited, offering no way to change them", () => {
        const note = noteWithAttributes();
        note.isContentWritable = false;
        renderPanel(note);

        expect(namesIn(card("attributes"))).toEqual([ "author", "cssClass", "template" ]);
        // Read as any other note's: Trilium's own names below the rule, inherited ones naming their note.
        expect(card("attributes").querySelectorAll("hr.attribute-rows-divider")).toHaveLength(1);
        expect(card("attributes-inherited").querySelectorAll(".attribute-owner")).toHaveLength(2);
        expect(container.querySelectorAll(".attribute-delete-button")).toHaveLength(0);
        expect(container.querySelectorAll(".attribute-edit-button")).toHaveLength(0);
        expect(container.querySelector(".attribute-add-row")).toBeNull();
        expect(container.querySelector(".bx-plus")).toBeNull();
    });

    it("collapses a card by its header, and remembers it collapsed", async () => {
        options.set("rightPaneCollapsedItems", JSON.stringify([ "attributes-inherited", "attributes" ]));
        renderPanel(noteWithAttributes());

        // A card remembered as collapsed renders without its rows. The owned card reads the key the
        // whole panel was remembered under before it was split into cards.
        expect(card("attributes-inherited").className).toContain("collapsed");
        expect(namesIn(card("attributes-inherited"))).toEqual([]);
        expect(card("attributes").className).toContain("collapsed");

        await act(async () => cardHeader("attributes-inherited").click());
        expect(card("attributes-inherited").className).not.toContain("collapsed");
        expect(namesIn(card("attributes-inherited"))).toEqual([ "inheritedLabel", "archived" ]);
        expect(JSON.parse(options.get("rightPaneCollapsedItems") ?? "[]")).not.toContain("attributes-inherited");

        // Collapsing is remembered the same way.
        await act(async () => cardHeader("attributes-definitions").click());
        expect(JSON.parse(options.get("rightPaneCollapsedItems") ?? "[]")).toContain("attributes-definitions");

        // A note with one card has nothing to collapse it in favor of.
        render(null, container);
        renderPanel(buildNote({ id: "bare", title: "Bare", "#author": "Elian" }));
        expect(card("attributes").className).toContain("not-collapsible");
    });

    it("leaves a note carrying no attributes its heading and the way in, and says nothing besides", () => {
        renderPanel(buildNote({ id: "empty", title: "Empty" }));

        // The run stands, empty. Nothing stands in for its rows: the heading counts them — at zero —
        // and the add row says what there is to do about it, so any "no attributes" beside those two
        // would be a third telling of the one fact, and the loudest of the three at that.
        expect(container.querySelectorAll(".attribute-row")).toHaveLength(0);
        expect(container.querySelector(".no-items")).toBeNull();
        expect(cardIds()).toEqual([ "attributes" ]);
        expect(card("attributes").querySelector(".attribute-run-count")?.textContent).toBe("0");
        expect(card("attributes").querySelector(".attribute-add-row")).not.toBeNull();

        // Adding takes the placeholder's place: there is a row again, draft though it still is.
        act(() => container.querySelector<HTMLElement>(".attribute-add-row")?.click());
        expect(container.querySelectorAll(".attribute-row")).toHaveLength(1);
        expect(container.querySelector(".no-items")).toBeNull();
    });

    it("leaves what Trilium wrote for itself out of a release build, and gives it its own run in a development one", () => {
        buildNote({ id: "target", title: "Target" });
        const note = buildNote({ id: "linking", title: "Linking", "#author": "Elian", "~internalLink": "target" });

        renderPanel(note);
        expect(cardIds()).toEqual([ "attributes" ]);

        // Unmounted first, the panel collecting the attributes of the note it is handed as it mounts.
        setDevBuild(true);
        render(null, container);
        renderPanel(note);

        expect(cardIds()).toEqual([ "attributes", "attributes-internal" ]);
        const internal = card("attributes-internal");
        expect(namesIn(internal)).toEqual([ "internalLink" ]);
        // Nothing on such a row is the note's to change, and nothing marks it as Trilium's own: the
        // heading it is under says as much of every row it holds.
        expect(internal.querySelectorAll(".attribute-delete-button")).toHaveLength(0);
        expect(internal.querySelectorAll(".attribute-owner")).toHaveLength(0);
        expect(internal.querySelector(".attribute-kind")?.className).not.toContain("marker-system");
        expect(internal.querySelectorAll("hr.attribute-rows-divider")).toHaveLength(0);
    });

    it("opens the detail popup on a row and closes it again on a press beside the rows", () => {
        renderPanel(noteWithAttributes());

        act(() => firstRow().click());
        expect(document.querySelector(".attr-detail")).not.toBeNull();
        expect(firstRow().className).toContain("active");

        act(() => container.querySelector<HTMLElement>(".attribute-list-panel")?.click());
        expect(document.querySelector(".attr-detail")).toBeNull();
        // Closing keeps what was typed, whether the press landed beside the rows or clear of the panel:
        // both are a press away from the form rather than a refusal of what is in it.
        expect(put).toHaveBeenCalledOnce();
        expect(put.mock.calls[0][0]).toBe("notes/subject/attributes");
    });

    it("edits a system attribute that is a closed set as a dropdown of the values it allows", () => {
        renderPanel(buildNote({ id: "subject", title: "Subject", "#sortDirection": "desc" }));

        act(() => firstRow().click());

        const field = document.querySelector<HTMLSelectElement>(".attr-detail .attr-input-value");
        expect(field?.tagName).toBe("SELECT");
        expect([ ...(field?.options ?? []) ].map((option) => option.value)).toEqual([ "", "asc", "desc" ]);
        expect(field?.value).toBe("desc");
        // Not framed by an input group: it has no buttons to be grouped with, and a group blanks the
        // background of the fields inside it — which is the background the themes draw the dropdown's
        // arrow on, leaving nothing to say the field is one.
        expect(field?.closest(".input-group")).toBeNull();
    });

    it("saves an attribute left open for editing to the note it belongs to, on reading another", () => {
        renderPanel(noteWithAttributes());
        act(() => firstRow().click());

        // Read another note without pressing away from the form first, as a keyboard shortcut does.
        showNote(buildNote({ id: "elsewhere", title: "Elsewhere", "#other": "x" }));

        expect(document.querySelector(".attr-detail")).toBeNull();
        expect(namesIn(container)).toEqual([ "other" ]);
        // Saved against the note it was typed on, not against the one now being read.
        expect(put).toHaveBeenCalledOnce();
        const [ url, saved ] = put.mock.calls[0] as [ string, { name: string }[] ];
        expect(url).toBe("notes/subject/attributes");
        expect(saved.map((attribute) => attribute.name)).toContain("author");
    });

    it("confirms a deletion before persisting what is left of the note's attributes", async () => {
        renderPanel(noteWithAttributes());

        confirm.mockResolvedValueOnce(false);
        await act(async () => container.querySelector<HTMLElement>(".attribute-delete-button")?.click());
        expect(confirm).toHaveBeenCalledOnce();
        expect(put).not.toHaveBeenCalled();
        expect(namesIn(container)).toContain("author");

        confirm.mockResolvedValueOnce(true);
        await act(async () => container.querySelector<HTMLElement>(".attribute-delete-button")?.click());

        expect(put).toHaveBeenCalledOnce();
        const [ url, saved ] = put.mock.calls[0] as [ string, { name: string }[] ];
        expect(url).toBe("notes/subject/attributes");
        expect(saved.map((attribute) => attribute.name)).toEqual([ "cssClass", "template", "label:priority" ]);
        expect(namesIn(container)).not.toContain("author");
    });

    it("adds a definition from the panel's menu or the run's own way in, saving it once the popup is closed", async () => {
        renderPanel(noteWithAttributes());

        // One list, so one button, and it offers every kind: the definitions had a button of their
        // own while they had a card of their own, which offered nothing this one does not.
        const addButton = container.querySelector<HTMLElement>(".attribute-toolbar .bx-plus");
        act(() => addButton?.click());

        // Four kinds and the rule setting the definitions apart from what they define.
        const { items } = showContextMenu.mock.calls[0][0];
        expect(items).toHaveLength(5);
        expect(items[2].kind).toBe("separator");

        // A definition still goes through the form, its settings needing one; nothing is saved until
        // it is closed, and a press beside it keeps the edits — which for a list of rows means saving.
        act(() => items[3].handler?.());
        expect(document.querySelector(".attr-detail")).not.toBeNull();
        expect(put).not.toHaveBeenCalled();

        await act(async () => {
            document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
        });

        expect(document.querySelector(".attr-detail")).toBeNull();
        const [ , saved ] = put.mock.calls[0] as [ string, { name: string; value: string }[] ];
        expect(saved.at(-1)).toEqual(
            { type: "label", name: "label:myLabel", value: "promoted,single,text", isInheritable: false });

        // The run has a way in of its own too, as the note's own attributes do: the panel's button is
        // a long way from the definitions once a template has filled the pane. It adds the one kind —
        // the form's own list of field types is where a relation definition is reached — so it opens
        // the same popup on the same thing the menu's third entry did, with no menu in between.
        const definitionAddRow = card("attributes-definitions").querySelector<HTMLElement>(".attribute-add-row");
        expect(definitionAddRow).not.toBeNull();
        act(() => definitionAddRow?.click());
        expect(document.querySelector(".attr-detail")).not.toBeNull();
        expect(put).toHaveBeenCalledOnce();

        await act(async () => {
            document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
        });

        const [ , savedAgain ] = put.mock.calls[1] as [ string, { name: string; value: string }[] ];
        expect(savedAgain.at(-1)).toEqual(
            { type: "label", name: "label:myLabel", value: "promoted,single,text", isInheritable: false });
    });

    it("adds a relation definition from the panel's menu, with its settings", async () => {
        renderPanel(noteWithAttributes());
        act(() => container.querySelector<HTMLElement>(".attribute-toolbar .bx-plus")?.click());
        act(() => showContextMenu.mock.calls[0][0].items[4].handler?.());
        await act(async () => {
            document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
        });
        const [ , saved ] = put.mock.calls[0] as [ string, Attribute[] ];
        expect(saved.at(-1)).toEqual({
            type: "label",
            name: "relation:myRelation",
            value: "promoted,single",
            isInheritable: false
        });
    });

    it("takes the focus for the copy and paste keys, unless the press is in an open field", () => {
        renderPanel(noteWithAttributes());
        const press = (target: Element | null) => {
            expect(target).not.toBeNull();
            act(() => void target?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })));
        };
        press(rows()[0].querySelector(".attribute-name"));
        expect(document.activeElement).toBe(firstPanel());

        act(() => rows()[0].querySelector<HTMLElement>(".attribute-value")?.click());
        const field = container.querySelector<HTMLElement>(".attribute-value-editor input");
        act(() => field?.focus());
        press(field);
        expect(document.activeElement).toBe(field);
    });

    it("creates a label straight in its row, and a draft left nameless not at all", async () => {
        renderPanel(noteWithAttributes());

        const ownedMenu = container.querySelector<HTMLElement>(".attribute-toolbar .bx-plus");
        act(() => ownedMenu?.click());
        act(() => showContextMenu.mock.calls[0][0].items[0].handler?.());

        // The row is created in place — no popup — name box first, value beside it.
        expect(document.querySelector(".attr-detail")).toBeNull();
        const editor = container.querySelector<HTMLElement>(".attribute-creation-editor");
        expect(editor).not.toBeNull();

        const nameInput = editor?.querySelector<HTMLInputElement>(".attribute-creation-name input");
        const valueInput = editor?.querySelector<HTMLInputElement>(".attribute-creation-value input");
        act(() => {
            if (nameInput) {
                nameInput.value = "mood";
                nameInput.dispatchEvent(new Event("input", { bubbles: true }));
            }
        });
        act(() => {
            if (valueInput) {
                valueInput.value = "great";
                valueInput.dispatchEvent(new Event("input", { bubbles: true }));
            }
        });
        await act(async () => {
            editor?.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: document.body }));
        });

        // Leaving the row keeps and saves the creation, and the row now stands for it.
        expect(container.querySelector(".attribute-creation-editor")).toBeNull();
        expect(put).toHaveBeenCalledOnce();
        const [ , saved ] = put.mock.calls[0] as [ string, { name: string; value: string }[] ];
        expect(saved.at(-1)).toMatchObject({ type: "label", name: "mood", value: "great" });

        // Left nameless, the draft is nothing yet: closing it creates nothing and saves nothing.
        act(() => ownedMenu?.click());
        act(() => showContextMenu.mock.calls[1][0].items[0].handler?.());
        await act(async () => {
            container.querySelector(".attribute-creation-editor")
                ?.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: document.body }));
        });
        expect(container.querySelector(".attribute-creation-editor")).toBeNull();
        expect(put).toHaveBeenCalledOnce();
        expect(namesIn(container)).not.toContain("");
    });

    it("creates from the add row at the list's foot, the kind switched by prefix or by its icon", async () => {
        renderPanel(noteWithAttributes());

        const addRow = container.querySelector<HTMLElement>(".attribute-add-row");
        expect(addRow).not.toBeNull();
        act(() => addRow?.click());

        // Opens as a label — the kind nearly always being added...
        const editor = container.querySelector<HTMLElement>(".attribute-creation-editor");
        expect(editor?.querySelector(".attribute-creation-value input")).not.toBeNull();
        expect(editor?.querySelector(".note-autocomplete-stub")).toBeNull();

        // ...in a row at the foot of the list, where the press that opened it was — and not where
        // the sort would file a name it does not have yet, above the ones Trilium reads for itself.
        const ownedRun = card("attributes");
        expect(namesIn(ownedRun)).toEqual([ "author", "cssClass", "template", "" ]);
        expect([ ...ownedRun.querySelectorAll(".attribute-row") ].at(-1)?.contains(editor ?? null)).toBe(true);

        // ...until the `~` the attributes editor spells relations with is typed at the name's head:
        // the prefix is spent on the switch, the name keeping only what follows it.
        const nameInput = editor?.querySelector<HTMLInputElement>(".attribute-creation-name input");
        act(() => {
            if (nameInput) {
                nameInput.value = "~depicts";
                nameInput.dispatchEvent(new Event("input", { bubbles: true }));
            }
        });
        expect(nameInput?.value).toBe("depicts");
        expect(editor?.querySelector(".note-autocomplete-stub")).not.toBeNull();

        // The kind icon presses it back to a label, and again to a relation.
        act(() => editor?.querySelector<HTMLElement>(".attribute-creation-kind")?.click());
        expect(editor?.querySelector(".note-autocomplete-stub")).toBeNull();
        act(() => editor?.querySelector<HTMLElement>(".attribute-creation-kind")?.click());

        const target = editor?.querySelector<HTMLInputElement>(".note-autocomplete-stub");
        act(() => {
            if (target) {
                target.value = "tpl";
                target.dispatchEvent(new Event("input", { bubbles: true }));
            }
        });
        await act(async () => {
            editor?.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: document.body }));
        });

        expect(put).toHaveBeenCalledOnce();
        const [ , saved ] = put.mock.calls[0] as [ string, { name: string; value: string }[] ];
        expect(saved.at(-1)).toMatchObject({ type: "relation", name: "depicts", value: "tpl" });
    });

    it("creates a relation in its row, its target picked in the note search", async () => {
        buildNote({ id: "target-note", title: "Target" });
        renderPanel(noteWithAttributes());

        act(() => container.querySelector<HTMLElement>(".attribute-toolbar .bx-plus")?.click());
        act(() => showContextMenu.mock.calls[0][0].items[1].handler?.());

        const editor = container.querySelector<HTMLElement>(".attribute-creation-editor");
        const nameInput = editor?.querySelector<HTMLInputElement>(".attribute-creation-name input");
        // The target field is the note search, stubbed here (see the mock above).
        const targetInput = editor?.querySelector<HTMLInputElement>(".attribute-creation-value .note-autocomplete-stub");
        act(() => {
            if (nameInput) {
                nameInput.value = "depicts";
                nameInput.dispatchEvent(new Event("input", { bubbles: true }));
            }
        });
        act(() => {
            if (targetInput) {
                targetInput.value = "target-note";
                targetInput.dispatchEvent(new Event("input", { bubbles: true }));
            }
        });
        await act(async () => {
            editor?.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: document.body }));
        });

        expect(put).toHaveBeenCalledOnce();
        const [ , saved ] = put.mock.calls[0] as [ string, { name: string; value: string }[] ];
        expect(saved.at(-1)).toMatchObject({ type: "relation", name: "depicts", value: "target-note" });
    });

    it("edits an owned label's value in place, saving it once the field is left", async () => {
        renderPanel(noteWithAttributes());

        // The values offered for editing in place are exactly the owned labels': not a relation's
        // (whose value is a link), not a definition's (whose value is a summary), not an inherited row's.
        expect([ ...container.querySelectorAll(".attribute-value.editable") ]).toHaveLength(2);

        act(() => firstRow().querySelector<HTMLElement>(".attribute-value")?.click());

        // The press edits in place rather than opening the popup, in the field the value calls for.
        expect(document.querySelector(".attr-detail")).toBeNull();
        const input = container.querySelector<HTMLInputElement>(".attribute-value-editor input");
        expect(input?.value).toBe("Elian");

        act(() => {
            if (input) {
                input.value = "Someone else";
                input.dispatchEvent(new Event("input", { bubbles: true }));
            }
        });
        await act(async () => {
            input?.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: document.body }));
        });

        // Leaving the field ends the edit and saves it; the row shows the value again, as typed.
        expect(container.querySelector(".attribute-value-editor")).toBeNull();
        expect(put).toHaveBeenCalledOnce();
        const [ url, saved ] = put.mock.calls[0] as [ string, { name: string; value: string }[] ];
        expect(url).toBe("notes/subject/attributes");
        expect(saved.find((attribute) => attribute.name === "author")?.value).toBe("Someone else");
        expect(firstRow().querySelector(".attribute-value")?.textContent).toBe("Someone else");
    });

    it("puts the value back on escape, and saves nothing for an edit that changed nothing", async () => {
        renderPanel(noteWithAttributes());

        act(() => firstRow().querySelector<HTMLElement>(".attribute-value")?.click());
        const input = container.querySelector<HTMLInputElement>(".attribute-value-editor input");
        act(() => {
            if (input) {
                input.value = "discarded";
                input.dispatchEvent(new Event("input", { bubbles: true }));
            }
        });
        act(() => {
            input?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        });

        expect(container.querySelector(".attribute-value-editor")).toBeNull();
        expect(firstRow().querySelector(".attribute-value")?.textContent).toBe("Elian");

        // Entered and left alone: nothing changed, so nothing is put to the server either way.
        act(() => firstRow().querySelector<HTMLElement>(".attribute-value")?.click());
        await act(async () => {
            container.querySelector<HTMLInputElement>(".attribute-value-editor input")
                ?.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: document.body }));
        });
        expect(put).not.toHaveBeenCalled();
    });

    it("leaves an Enter and an Escape meant for the IME while an attribute value is composed", async () => {
        renderPanel(noteWithAttributes());
        act(() => firstRow().querySelector<HTMLElement>(".attribute-value")?.click());
        const input = container.querySelector<HTMLInputElement>(".attribute-value-editor input");
        if (!input) throw new Error("The value editor has no field.");
        await typeInto(input, "서울");
        await pressKey(input, "Enter", { isComposing: true });
        expect(put).not.toHaveBeenCalled();
        expect(container.querySelector(".attribute-value-editor")).not.toBeNull();
        const onDocumentKeyDown = vi.fn();
        document.addEventListener("keydown", onDocumentKeyDown);
        try {
            await pressKey(input, "Escape", { isComposing: true });
            expect(onDocumentKeyDown).not.toHaveBeenCalled();
        } finally {
            document.removeEventListener("keydown", onDocumentKeyDown);
        }
        expect(container.querySelector(".attribute-value-editor")).not.toBeNull();
        await pressKey(input, "Enter");
        expect(container.querySelector(".attribute-value-editor")).toBeNull();
        expect(put).toHaveBeenCalledOnce();
        const [ , saved ] = put.mock.calls[0] as [ string, { name: string; value: string }[] ];
        expect(saved.find((attribute) => attribute.name === "author")?.value).toBe("서울");
    });

    it("types the in-place field by what the label is: a closed set as a dropdown, a defined number by its definition", () => {
        renderPanel(buildNote({ id: "sorted", title: "Sorted", "#sortDirection": "desc" }));
        act(() => firstRow().querySelector<HTMLElement>(".attribute-value")?.click());

        const select = container.querySelector<HTMLSelectElement>(".attribute-value-editor select");
        expect(select?.value).toBe("desc");
        expect([ ...(select?.options ?? []) ].map((option) => option.value)).toEqual([ "", "asc", "desc" ]);

        render(null, container);
        renderPanel(buildNote({
            id: "scored", title: "Scored",
            "#score": "3",
            "#label:score": "promoted,single,number,precision=2"
        }));
        act(() => firstRow().querySelector<HTMLElement>(".attribute-value")?.click());

        const input = container.querySelector<HTMLInputElement>(".attribute-value-editor input");
        expect(input?.type).toBe("number");
        expect(input?.step).toBe("0.01");
    });

    it("repicks a relation's target from its pencil, the value itself staying the link it is", async () => {
        buildNote({ id: "tpl2", title: "Other template" });
        renderPanel(noteWithAttributes());

        // Only the relation row offers the pencil — a label's value is its own way in — and the
        // relation's value stays a link rather than becoming a click target of the edit.
        const pencils = container.querySelectorAll<HTMLElement>(".attribute-edit-button");
        expect(pencils).toHaveLength(1);
        expect(pencils[0].closest(".attribute-row")?.querySelector(".attribute-value.editable")).toBeNull();

        act(() => pencils[0].click());
        const stub = container.querySelector<HTMLInputElement>(".attribute-value-editor .note-autocomplete-stub");
        expect(stub?.value).toBe("tpl");

        act(() => {
            if (stub) {
                stub.value = "tpl2";
                stub.dispatchEvent(new Event("input", { bubbles: true }));
            }
        });
        await act(async () => {
            stub?.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: document.body }));
        });

        expect(put).toHaveBeenCalledOnce();
        const [ , saved ] = put.mock.calls[0] as [ string, { name: string; value: string }[] ];
        expect(saved.find((attribute) => attribute.name === "template")?.value).toBe("tpl2");
    });

    it("offers an empty relation's own slot for picking, there being no link in it to follow", () => {
        renderPanel(buildNote({ id: "bare-rel", title: "Bare", "~depicts": "" }));

        const placeholder = container.querySelector<HTMLElement>(".attribute-value.empty");
        expect(placeholder?.className).toContain("editable");

        act(() => placeholder?.click());
        expect(container.querySelector(".attribute-value-editor .note-autocomplete-stub")).not.toBeNull();
    });

    it("holds an empty label's slot open with a placeholder, which is the way into typing a value", () => {
        renderPanel(buildNote({ id: "bare-label", title: "Bare", "#todo": "" }));

        // The placeholder is what keeps the slot pressable at all: without text the row's centring
        // collapses the empty span to no height, and a press could never land on it. Its wording is
        // not asserted — translations stay unloaded here, as in every test of this file.
        const slot = firstRow().querySelector<HTMLElement>(".attribute-value");
        expect(slot?.className).toContain("value-placeholder");

        act(() => slot?.click());
        expect(container.querySelector<HTMLInputElement>(".attribute-value-editor input")).not.toBeNull();

        // A row the note cannot edit keeps its blank: its slot leads nowhere, so there is nothing to
        // hold open — and an inherited flag with no value is not something the note lacks.
        render(null, container);
        renderPanel(noteWithAttributes());
        const archived = [ ...card("attributes-inherited").querySelectorAll(".attribute-row") ]
            .find((row) => row.querySelector(".attribute-name")?.textContent === "archived");
        expect(archived?.querySelector(".attribute-value")?.className).not.toContain("value-placeholder");
        expect(archived?.querySelector(".attribute-value")?.textContent).toBe("");
    });

    it("leaves the open-link button out of the in-place editor, which has no room to spare for it", () => {
        renderPanel(buildNote({
            id: "linked", title: "Linked",
            "#site": "https://example.com",
            "#label:site": "promoted,single,url"
        }));

        act(() => firstRow().querySelector<HTMLElement>(".attribute-value")?.click());

        const editor = container.querySelector<HTMLElement>(".attribute-value-editor");
        expect(editor?.querySelector("input")?.type).toBe("url");
        expect(editor?.querySelector(".input-group-text")).toBeNull();
    });

    it("previews a flag as its mark and turns it over on the press itself, no editor between", async () => {
        renderPanel(buildNote({
            id: "flagged", title: "Flagged",
            "#done": "false",
            "#label:done": "promoted,single,boolean"
        }));

        // The mark a table cell reads a flag as, in place of the stored word.
        expect(firstRow().querySelector(".attribute-value .label-flag-unset")).not.toBeNull();

        await act(async () => firstRow().querySelector<HTMLElement>(".attribute-value")?.click());

        // The press toggled and saved; nothing opened, and the mark turned with it.
        expect(container.querySelector(".attribute-value-editor")).toBeNull();
        expect(put).toHaveBeenCalledOnce();
        const [ , saved ] = put.mock.calls[0] as [ string, { name: string; value: string }[] ];
        expect(saved.find((attribute) => attribute.name === "done")?.value).toBe("true");
        expect(firstRow().querySelector(".attribute-value .label-flag-set")).not.toBeNull();

        // Another press turns it back.
        await act(async () => firstRow().querySelector<HTMLElement>(".attribute-value")?.click());
        expect(put.mock.lastCall?.[1]).toMatchObject([
            { name: "done", value: "false" }, { name: "label:done" }
        ]);
        expect(firstRow().querySelector(".attribute-value .label-flag-unset")).not.toBeNull();
    });

    it("shows a colour label as the colour itself, and edits it through the picker", () => {
        renderPanel(buildNote({ id: "tinted", title: "Tinted", "#color": "#8000ff" }));

        // The preview is the colour, not its text — which is kept to the chip's tooltip.
        const chip = firstRow().querySelector<HTMLElement>(".attribute-value .label-color-chip");
        expect(chip?.title).toBe("#8000ff");
        expect(chip?.style.backgroundColor).toBeTruthy();

        act(() => firstRow().querySelector<HTMLElement>(".attribute-value")?.click());

        const picker = container.querySelector<HTMLInputElement>(".attribute-value-editor input[type=color]");
        expect(picker?.value).toBe("#8000ff");
    });

    it("edits a select definition's options as chips in the popup, saved with the close", async () => {
        renderPanel(buildNote({
            id: "select-def", title: "Subject",
            "#label:status": "promoted,single,select,options=Todo"
        }));
        act(() => firstRow().click());

        // The options are entered as the values themselves are elsewhere: typed free, taken on enter.
        const optionsInput = document.querySelector<HTMLInputElement>(".attr-detail .values-input input");
        expect(optionsInput).not.toBeNull();
        act(() => {
            if (optionsInput) {
                optionsInput.value = "Done";
                optionsInput.dispatchEvent(new Event("input", { bubbles: true }));
                optionsInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
            }
        });

        await act(async () => {
            document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
        });

        expect(put).toHaveBeenCalledOnce();
        const [ , saved ] = put.mock.calls[0] as [ string, { name: string; value: string }[] ];
        expect(saved.find((attribute) => attribute.name === "label:status")?.value)
            .toContain("options=Todo;Done");
    });

    it("commits the in-place edit on enter for a label, a textarea keeping it for its lines", async () => {
        renderPanel(noteWithAttributes());
        act(() => firstRow().querySelector<HTMLElement>(".attribute-value")?.click());

        const input = container.querySelector<HTMLInputElement>(".attribute-value-editor input");
        act(() => {
            if (input) {
                input.value = "typed";
                input.dispatchEvent(new Event("input", { bubbles: true }));
            }
        });
        await act(async () => {
            input?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
        });

        expect(container.querySelector(".attribute-value-editor")).toBeNull();
        expect(put).toHaveBeenCalledOnce();
        const [ , saved ] = put.mock.calls[0] as [ string, { name: string; value: string }[] ];
        expect(saved.find((attribute) => attribute.name === "author")?.value).toBe("typed");

        // A textarea's enter is its own — it makes lines — so only held down with the modifier
        // does it stand for "done here".
        render(null, container);
        renderPanel(buildNote({
            id: "noted", title: "Noted",
            "#memo": "line one",
            "#label:memo": "promoted,single,textarea"
        }));
        act(() => firstRow().querySelector<HTMLElement>(".attribute-value")?.click());

        const textarea = container.querySelector<HTMLTextAreaElement>(".attribute-value-editor textarea");
        expect(textarea).not.toBeNull();
        act(() => {
            textarea?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
        });
        expect(container.querySelector(".attribute-value-editor")).not.toBeNull();

        await act(async () => {
            textarea?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true }));
        });
        expect(container.querySelector(".attribute-value-editor")).toBeNull();
    });

    it("wraps up the popup when an in-place edit starts, the new editor taking over from it", () => {
        renderPanel(noteWithAttributes());

        act(() => firstRow().click());
        expect(document.querySelector(".attr-detail")).not.toBeNull();

        act(() => firstRow().querySelector<HTMLElement>(".attribute-value")?.click());

        // The popup is committed — for a list of rows, saved — rather than left standing behind.
        expect(document.querySelector(".attr-detail")).toBeNull();
        expect(container.querySelector(".attribute-value-editor")).not.toBeNull();
        expect(put).toHaveBeenCalledOnce();
    });

    it("un-creates the creation row on escape, saving nothing", async () => {
        renderPanel(noteWithAttributes());
        act(() => container.querySelector<HTMLElement>(".attribute-add-row")?.click());

        const editor = container.querySelector<HTMLElement>(".attribute-creation-editor");
        const nameInput = editor?.querySelector<HTMLInputElement>(".attribute-creation-name input");
        act(() => {
            if (nameInput) {
                nameInput.value = "discarded";
                nameInput.dispatchEvent(new Event("input", { bubbles: true }));
            }
        });
        act(() => {
            nameInput?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        });

        expect(container.querySelector(".attribute-creation-editor")).toBeNull();
        expect(put).not.toHaveBeenCalled();
        expect(namesIn(container)).not.toContain("discarded");
    });

    describe("translations", () => {
        const TRANSLATED = {
            title: "Translated", "#author": "Elian", "#greeting": "Hello", "#rating": "5",
            "#locale:ro:greeting": "Salut"
        };

        /** The languages that the menu of a row offers, or `undefined` without the submenu. */
        function languagesOf(index: number) {
            rightPress(index);
            return menuItem("bx bx-world")?.items?.map(({ title }) => title);
        }

        /** Opens the row of a new translation of the label in a row, and gives its field. */
        function addGerman(index = 1) {
            rightPress(index);
            const german = menuItem("bx bx-world")?.items?.find(({ title }) => title === "Deutsch");
            expect(german).toBeDefined();
            act(() => german?.handler());
            return valueField();
        }

        function valueField() {
            const input = container.querySelector(".attribute-value-editor input");
            expect(input).not.toBeNull();
            return input as HTMLInputElement;
        }

        async function leaveField(input: HTMLInputElement) {
            await act(async () => {
                input.dispatchEvent(
                    new FocusEvent("focusout", { bubbles: true, relatedTarget: document.body }));
            });
        }

        /** The labels of the last save, which must be of the given note. */
        function savedLabels(note: FNote) {
            const [ url, saved ] = put.mock.lastCall as [ string, Attribute[] ];
            expect(url).toBe(`notes/${note.noteId}/attributes`);
            return saved.map(({ name, value }) => `${name}=${value}`);
        }

        it("are shown below their label, with the language beside the name", () => {
            renderPanel(buildNote(TRANSLATED));
            expect(namesIn(container)).toEqual([ "author", "greeting", "greeting", "rating" ]);
            expect(rows().map((row) => !!row.querySelector(".attribute-translation-badge")))
                .toEqual([ false, false, true, false ]);

            // The editor covers the badge of the row, so it has one of its own.
            act(() => rows()[2].querySelector<HTMLElement>(".attribute-value")?.click());
            expect(valueField().value).toBe("Salut");
            expect(container.querySelector(".attribute-value-editor .attribute-translation-badge"))
                .not.toBeNull();
        });

        it("are named with their language where a deletion is confirmed", async () => {
            const note = buildNote(TRANSLATED);
            renderPanel(note);
            confirm.mockResolvedValueOnce(true);
            await act(async () => rows()[2]
                .querySelector<HTMLElement>(".attribute-delete-button")?.click());
            expect(savedLabels(note)).toEqual([ "author=Elian", "greeting=Hello", "rating=5" ]);
        });

        it("are offered in the languages left, for one label that can have them", () => {
            const note = buildNote({
                ...TRANSLATED, "#empty": "", "~reviewer": "tpl", "#color": "red"
            });
            noteAttributeCache.attributes[note.noteId] = [
                ...note.getOwnedAttributes(), inherited({ name: "inheritedLabel", value: "x" })
            ];
            renderPanel(note);
            expect(namesIn(container)).toEqual([
                "author", "greeting", "greeting", "rating", "empty", "reviewer", "color",
                "inheritedLabel"
            ]);

            const languages = languagesOf(1);
            expect(languages).toContain("Deutsch");
            expect(languages).not.toContain("Română");
            // Another label has no translation yet, and a language for content only has none.
            expect(languagesOf(0)).toContain("Română");
            expect(languagesOf(0)).not.toContain("עברית");
            // A translation, a label without a value, a relation, a setting and an inherited label.
            for (const index of [ 2, 4, 5, 6, 7 ]) {
                expect(languagesOf(index), String(index)).toBeUndefined();
            }

            pick(0, { ctrlKey: true });
            pick(1, { ctrlKey: true });
            expect(languagesOf(1)).toBeUndefined();
        });

        it("are not offered once there is one for each language", () => {
            const translations = getDisplayLocales()
                .map(({ id, name }) => [ `#${getTranslationName("greeting", id)}`, name ]);
            renderPanel(buildNote({
                title: "Note", "#greeting": "Hello", ...Object.fromEntries(translations)
            }));
            expect(rows()).toHaveLength(translations.length + 1);
            expect(languagesOf(0)).toBeUndefined();
        });

        it("are typed into a row of their own, saved once the field is left", async () => {
            const note = buildNote(TRANSLATED);
            renderPanel(note);
            const input = addGerman();
            expect(namesIn(container)).toEqual([
                "author", "greeting", "greeting", "greeting", "rating"
            ]);
            expect(put).not.toHaveBeenCalled();

            await typeInto(input, "Hallo");
            await leaveField(input);
            expect(put).toHaveBeenCalledOnce();
            expect(savedLabels(note)).toContain("locale:de:greeting=Hallo");
        });

        it("are inheritable where their label is", async () => {
            const note = buildNote({
                title: "Note", "#greeting(inheritable)": "Hello", "#author": "Elian"
            });
            renderPanel(note);
            for (const index of [ 0, 2 ]) {
                const input = addGerman(index);
                await typeInto(input, "Hallo");
                await leaveField(input);
            }
            const [ , saved ] = put.mock.lastCall as [ string, Attribute[] ];
            expect(saved.map(({ name, isInheritable }) => [ name, isInheritable ])).toEqual([
                [ "greeting", true ], [ "author", false ],
                [ "locale:de:greeting", true ], [ "locale:de:author", false ]
            ]);
        });

        it("are not kept without a value", async () => {
            renderPanel(buildNote(TRANSLATED));
            const before = namesIn(container);

            await leaveField(addGerman());
            expect(namesIn(container)).toEqual(before);

            const input = addGerman();
            await typeInto(input, "Hal");
            await pressKey(input, "Escape");
            expect(namesIn(container)).toEqual(before);

            addGerman();
            showNote(buildNote({ title: "Elsewhere", "#other": "x" }));
            const saved = put.mock.calls.flatMap(([ , attributes ]) => attributes as Attribute[]);
            expect(saved.filter(({ name }) => name === "locale:de:greeting")).toEqual([]);
        });

        it("stay when a saved one is emptied", async () => {
            const note = buildNote(TRANSLATED);
            renderPanel(note);
            act(() => rows()[2].querySelector<HTMLElement>(".attribute-value")?.click());
            const input = valueField();
            await typeInto(input, "");
            await leaveField(input);
            expect(savedLabels(note)).toContain("locale:ro:greeting=");
            expect(namesIn(container)).toEqual([ "author", "greeting", "greeting", "rating" ]);
        });

        it("are saved to their note when another one is shown", async () => {
            const note = buildNote(TRANSLATED);
            renderPanel(note);
            await typeInto(addGerman(), "Hallo");
            showNote(buildNote({ title: "Elsewhere", "#other": "x" }));
            expect(savedLabels(note)).toEqual([
                "author=Elian", "greeting=Hello", "rating=5", "locale:ro:greeting=Salut",
                "locale:de:greeting=Hallo"
            ]);
        });

        it("are not saved empty along with a form that is open", async () => {
            const note = buildNote(TRANSLATED);
            renderPanel(note);
            act(() => rows()[3].click());
            expect(document.querySelector(".attr-detail")).not.toBeNull();
            addGerman();
            expect(document.querySelector(".attr-detail")).toBeNull();
            expect(put).toHaveBeenCalledOnce();
            expect(savedLabels(note)).not.toContain("locale:de:greeting=");
        });

        it("are edited in the field of their label", () => {
            renderPanel(buildNote({
                title: "Scored", "#label:score": "promoted,single,number,precision=2",
                "#score": "3", "#locale:ro:score": "4"
            }));
            act(() => rows()[1].querySelector<HTMLElement>(".attribute-value")?.click());
            expect(valueField().type).toBe("number");
        });
    });

    describe("date and time labels", () => {
        beforeEach(() => {
            options.set("formattingLocale", "en");
            options.set("locale", "en");
            options.set("firstDayOfWeek", "1");
        });

        it("edits a date, a date and time and a time in their own fields", async () => {
            renderPanel(buildNote({
                id: "dated", title: "Dated",
                "#deadline": "2026-12-17", "#label:deadline": "promoted,single,date",
                "#meeting": "2026-12-17T14:30", "#label:meeting": "promoted,single,datetime",
                "#alarm": "09:00", "#label:alarm": "promoted,single,time"
            }));

            const cases = [
                [
                    "deadline", ".date-input:not(.has-time)", "12/17/2026", "12/20/2026",
                    "2026-12-20"
                ],
                [
                    "meeting", ".date-input.has-time", "12/17/2026, 2:30 PM", "12/20/2026, 7:30 AM",
                    "2026-12-20T07:30"
                ],
                [ "alarm", ".time-input", "9:00 AM", "7:30", "07:30" ]
            ];
            for (const [ index, [ name, kind, shown, typed, saved ] ] of cases.entries()) {
                const field = openValueEditor(name);
                expect(field.closest(kind), name).not.toBeNull();
                expect(textOf(field), name).toBe(shown);

                await typeInto(field, typed);
                expect(put, name).toHaveBeenCalledTimes(index);
                await pressKey(field, "Enter");
                expect(container.querySelector(".attribute-value-editor"), name).toBeNull();
                expect(put, name).toHaveBeenCalledTimes(index + 1);
                expect(savedValue(index, name)).toBe(saved);
            }

            // One Escape closes the editor and keeps the stored value.
            let field = openValueEditor("deadline");
            await openedCalendar();
            await typeInto(field, "12/24/2026");
            await pressKey(field, "Escape");
            expect(container.querySelector(".attribute-value-editor")).toBeNull();
            expect(valueOf("deadline")?.textContent).toBe("2026-12-20");

            // Enter keeps text that is not a date in the editor, with its message.
            field = openValueEditor("deadline");
            await typeInto(field, "someday");
            await pressKey(field, "Enter");
            expect(container.querySelector(".attribute-value-editor .picker-input-message"))
                .not.toBeNull();
            expect(put).toHaveBeenCalledTimes(3);

            // An emptied field leaves the label without a value.
            await typeInto(field, "");
            await pressKey(field, "Enter");
            expect(container.querySelector(".attribute-value-editor")).toBeNull();
            expect(put).toHaveBeenCalledTimes(4);
            expect(savedValue(3, "deadline")).toBe("");
        });

        it("keeps the editor open while its calendar is used, until a press outside", async () => {
            renderPanel(buildNote({
                id: "planned", title: "Planned",
                "#deadline": "2026-12-17", "#label:deadline": "promoted,single,date",
                "#meeting": "2026-12-17T14:30", "#label:meeting": "promoted,single,datetime"
            }));

            // One Enter commits the field, and closes the calendar and the editor.
            let field = openValueEditor("deadline");
            await openedCalendar();
            await typeInto(field, "12/24/2026");
            await pressKey(field, "Enter");
            expect(document.querySelector(".picker-input-dialog[id]")).toBeNull();
            expect(container.querySelector(".attribute-value-editor")).toBeNull();
            expect(savedValue(0, "deadline")).toBe("2026-12-24");

            field = openValueEditor("meeting");
            const dialog = await openedCalendar();
            const day = dialog.querySelector<HTMLElement>("[data-calendar-date='2026-12-24']");
            expect(day).not.toBeNull();

            // The focus moves to a day, and back to the field.
            act(() => day?.focus());
            act(() => field.focus());
            expect(container.querySelector(".attribute-value-editor")).not.toBeNull();

            // A press on a part of the calendar that takes no focus moves the focus to the body.
            act(() => {
                dialog.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
                field.blur();
                dialog.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
            });
            act(() => day?.click());
            expect(container.querySelector(".attribute-value-editor")).not.toBeNull();
            expect(textOf(field)).toBe("12/24/2026, 2:30 PM");
            expect(put).toHaveBeenCalledOnce();

            // A press outside closes the calendar, which commits the field, and ends the edit.
            await act(async () => {
                document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
            });
            expect(container.querySelector(".attribute-value-editor")).toBeNull();
            expect(put).toHaveBeenCalledTimes(2);
            expect(savedValue(1, "meeting")).toBe("2026-12-24T14:30");
        });

        it("creates a label with a date in the date field of its name's definition", async () => {
            renderPanel(buildNote({
                id: "undated", title: "Undated", "#label:deadline": "promoted,single,date"
            }));
            act(() => container.querySelector<HTMLElement>(".attribute-add-row")?.click());

            const editor = container.querySelector<HTMLElement>(".attribute-creation-editor");
            const name = editor?.querySelector<HTMLInputElement>(".attribute-creation-name input");
            expect(name).not.toBeNull();
            await typeInto(name as HTMLInputElement, "deadline");

            const field = editor?.querySelector<HTMLInputElement>(
                ".attribute-creation-value .date-input input");
            expect(field).not.toBeNull();
            await typeInto(field as HTMLInputElement, "12/20/2026");
            await pressKey(field as HTMLInputElement, "Enter");

            expect(container.querySelector(".attribute-creation-editor")).toBeNull();
            expect(put).toHaveBeenCalledOnce();
            const [ , saved ] = put.mock.calls[0] as [ string, { name: string; value: string }[] ];
            expect(saved.at(-1))
                .toMatchObject({ type: "label", name: "deadline", value: "2026-12-20" });
        });

        /** Opens the value editor of the owned label `name`, and returns its text field. */
        function openValueEditor(name: string) {
            act(() => valueOf(name)?.click());
            const field = container.querySelector<HTMLInputElement>(
                ".attribute-value-editor .picker-input input");
            expect(field, name).not.toBeNull();
            return field as HTMLInputElement;
        }

        /** The value of the owned label `name`, which a press edits. */
        function valueOf(name: string) {
            const slots = container.querySelectorAll<HTMLElement>(".attribute-value.editable");
            const value = [ ...slots ].find((slot) => {
                const row = slot.closest(".attribute-row");
                return row?.querySelector(".attribute-name")?.textContent === name;
            });
            expect(value, name).toBeDefined();
            return value;
        }

        /** Waits for the calendar that the focus of the field opens, and returns it. */
        async function openedCalendar() {
            return await vi.waitFor(() => {
                const found = document.querySelector<HTMLElement>(".picker-input-dialog[id]");
                expect(found).not.toBeNull();
                return found as HTMLElement;
            });
        }

        /** The value of `name` in the save at `index`. */
        function savedValue(index: number, name: string) {
            const [ , saved ] = put.mock.calls[index] as [ string, Attribute[] ];
            return saved.find((attribute) => attribute.name === name)?.value;
        }
    });

    it("skips the reloads it caused itself while an editor is open, and follows a foreign one", () => {
        const note = noteWithAttributes();
        renderPanel(note, true);

        act(() => firstRow().querySelector<HTMLElement>(".attribute-value")?.click());
        expect(container.querySelector(".attribute-value-editor")).not.toBeNull();

        // The widget's own save coming back: nothing to reload over, the edits being the freshest.
        act(() => fireEntitiesReloaded((componentId) => componentId === panelComponentId() ? [] : affectingRows(note)));
        expect(container.querySelector(".attribute-value-editor")).not.toBeNull();

        // A change made elsewhere rebuilds the rows; the editor's row is gone with them, so the
        // edit is dropped rather than left dangling over the fresher state.
        holdLabel(note, "elsewhere", "x");
        act(() => fireEntitiesReloaded(() => affectingRows(note)));
        expect(container.querySelector(".attribute-value-editor")).toBeNull();
        expect(namesIn(container)).toContain("elsewhere");

        // A creation draft is dropped the same way: the rebuilt rows have no place for it either.
        act(() => container.querySelector<HTMLElement>(".attribute-add-row")?.click());
        expect(container.querySelector(".attribute-creation-editor")).not.toBeNull();
        act(() => fireEntitiesReloaded(() => affectingRows(note)));
        expect(container.querySelector(".attribute-creation-editor")).toBeNull();
    });

    it("leaves the paste key and the right press inside an open field to the field", async () => {
        holdAttributes([ plain("held") ]);
        renderPanel(noteWithAttributes());

        act(() => firstRow().querySelector<HTMLElement>(".attribute-value")?.click());
        const input = container.querySelector<HTMLInputElement>(".attribute-value-editor input");
        expect(input).not.toBeNull();

        const paste = clipboardEvent("paste", { getData: (type: string) => type === "text/plain" ? "#tag=new" : "" });
        await act(async () => void input?.dispatchEvent(paste));
        expect(paste.defaultPrevented).toBe(false);
        expect(put).not.toHaveBeenCalled();
        expect(container.querySelector(".attribute-value-editor")).not.toBeNull();

        const valuePress = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
        act(() => void input?.dispatchEvent(valuePress));
        expect(valuePress.defaultPrevented).toBe(false);

        // The creation row stands outside any row, where the panel's own menu would take the press.
        act(() => container.querySelector<HTMLElement>(".attribute-add-row")?.click());
        const nameField = container.querySelector<HTMLInputElement>(".attribute-creation-editor input");
        expect(nameField).not.toBeNull();
        const namePress = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
        act(() => void nameField?.dispatchEvent(namePress));
        expect(namePress.defaultPrevented).toBe(false);
        expect(showContextMenu).not.toHaveBeenCalled();

        holdAttributes([]);
    });

    it("discards what the popup was told when it is closed rather than pressed away from", async () => {
        renderPanel(noteWithAttributes());

        act(() => firstRow().click());
        const popup = document.querySelector<HTMLElement>(".attr-detail");
        expect(popup).not.toBeNull();

        // Escape closes the popup, taking the pending edits with it — and saving nothing.
        await act(async () => {
            popup?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        });
        expect(document.querySelector(".attr-detail")).toBeNull();
        expect(put).not.toHaveBeenCalled();

        // Deleting from the popup is the same deletion as from the row, confirmation and all.
        act(() => firstRow().click());
        await act(async () => document.querySelector<HTMLElement>(".attr-detail .attr-delete-button")?.click());

        expect(confirm).toHaveBeenCalledOnce();
        expect(put).toHaveBeenCalledOnce();
        expect(namesIn(container)).not.toContain("author");
    });

    /** What the panel subscribed to, when rendered under a parent component that can tell it. */
    let eventHandlers: Map<string, (data: unknown) => void>;

    it("picks rows out with the modifiers, across the cards, and lets a plain press take over again", () => {
        renderPanel(noteWithAttributes());

        // Control adds and removes the one row, as a list of files is picked through.
        pick(0, { ctrlKey: true });
        expect(selectedNames()).toEqual([ "author" ]);
        pick(0, { ctrlKey: true });
        expect(selectedNames()).toEqual([]);
        // The rows are not what the press was about, so no form is opened over them.
        expect(document.querySelector(".attr-detail")).toBeNull();

        // Shift draws a range from the row last picked out, over the cards' boundaries: the owned
        // card's three rows and the first of the inherited card's.
        pick(0, { ctrlKey: true });
        pick(3, { shiftKey: true });
        expect(selectedNames()).toEqual([ "author", "cssClass", "template", "inheritedLabel" ]);

        // While rows are being picked out the whole row picks, so a press with nothing held down
        // picks too rather than opening the form and letting the selection go.
        act(() => rows()[1].click());
        expect(selectedNames()).toEqual([ "author", "template", "inheritedLabel" ]);
        expect(document.querySelector(".attr-detail")).toBeNull();

        // With none picked out it is the one attribute it landed on again.
        act(() => selectAllBox()?.click());
        act(() => rows()[1].click());
        expect(selectedNames()).toEqual([]);
        expect(document.querySelector(".attr-detail")).not.toBeNull();
    });

    it("draws a range from the last row still picked out once the anchor row is deleted elsewhere", () => {
        const note = noteWithAttributes();
        renderPanel(note, true);

        pick(1, { ctrlKey: true });
        pick(0, { ctrlKey: true });
        note.attributes = note.attributes.filter((attributeId) => froca.attributes[attributeId]?.name !== "author");
        act(() => fireEntitiesReloaded(() => affectingRows(note)));
        expect(selectedNames()).toEqual([ "cssClass" ]);

        // The rows are now cssClass, template, then the inherited card's inheritedLabel.
        pick(2, { shiftKey: true });
        expect(selectedNames()).toEqual([ "cssClass", "template", "inheritedLabel" ]);
    });

    it("deletes the picked rows by attributeId once confirmed, whatever a reload did meanwhile", async () => {
        const note = noteWithAttributes();
        renderPanel(note, true);
        pick(0, { ctrlKey: true });
        pick(1, { ctrlKey: true });

        // A reload rebuilds the row objects while the confirmation is open.
        let answer: (confirmed: boolean) => void = () => {};
        confirm.mockImplementationOnce(() => new Promise<boolean>((resolve) => { answer = resolve; }));
        rightPress(1);
        const deletion = menuItem("bx bx-trash")?.handler?.();
        act(() => fireEntitiesReloaded(() => affectingRows(note)));
        await act(async () => {
            answer(true);
            await deletion;
        });

        expect(put).toHaveBeenCalledOnce();
        const [ url, saved ] = put.mock.calls[0] as [ string, Attribute[] ];
        expect(url).toBe("notes/subject/attributes");
        expect(saved.map((attribute) => attribute.name)).toEqual([ "template", "label:priority" ]);

        // Confirmed after reading another note, the deletion is dropped instead of saving that note's
        // attributes over the one the rows were picked on.
        put.mockClear();
        pick(0, { ctrlKey: true });
        confirm.mockImplementationOnce(() => new Promise<boolean>((resolve) => { answer = resolve; }));
        rightPress(0);
        const lateDeletion = menuItem("bx bx-trash")?.handler?.();
        showNote(buildNote({ id: "elsewhere", title: "Elsewhere", "#other": "x" }));
        await act(async () => {
            answer(true);
            await lateDeletion;
        });
        expect(put).not.toHaveBeenCalled();
        expect(namesIn(container)).toEqual([ "other" ]);
    });

    it("keeps a press on a picked row from whatever it lands on within it", () => {
        renderPanel(noteWithAttributes());

        // Nothing picked out: the value is its own way in, which opens the field over it.
        act(() => rows()[0].querySelector<HTMLElement>(".attribute-value")?.click());
        expect(container.querySelector(".attribute-value-editor")).not.toBeNull();

        pick(2, { ctrlKey: true });
        expect(selectedNames()).toEqual([ "template" ]);

        // Picked out, the same press picks the row instead — and is refused besides, so that a
        // relation's value, which is a link to the note it points at, is not navigated to either.
        const press = new MouseEvent("click", { bubbles: true, cancelable: true });
        act(() => void rows()[0].querySelector(".attribute-value")?.dispatchEvent(press));

        expect(press.defaultPrevented).toBe(true);
        // Read in the order the rows are drawn, whichever order they were picked out in.
        expect(selectedNames()).toEqual([ "author", "template" ]);
        expect(container.querySelectorAll(".attribute-value-editor")).toHaveLength(0);
    });

    it("copies the picked rows as the text the attributes editor spells them out in", () => {
        renderPanel(noteWithAttributes());

        // Nothing picked out: the press is about whatever text is selected, and is left alone.
        const untouched = copyFrom(firstPanel());
        expect(untouched.defaultPrevented).toBe(false);
        expect(untouched.written).toEqual({});

        pick(0, { ctrlKey: true });
        pick(2, { ctrlKey: true });

        const copied = copyFrom(firstPanel());
        expect(copied.defaultPrevented).toBe(true);
        // Both flavours, the relation as the path in the one and as a reference link in the other.
        expect(copied.written["text/plain"]).toBe("#author=Elian ~template=#root/tpl");
        expect(copied.written["text/html"]).toContain('href="#root/tpl"');
        expect(toast.showMessage).toHaveBeenCalledOnce();
    });

    it("pastes attributes onto the note, replacing a name it already carries and adding the rest", async () => {
        // A note of its own: the effective-attribute cache is shared between the tests, so a note
        // named as another test's would arrive carrying that one's inherited attributes.
        const note = buildNote({ id: "pastee", title: "Pastee", "#author": "Someone" });
        const existingId = note.getOwnedAttributes()[0].attributeId;
        renderPanel(note);

        await act(async () => pasteInto(firstPanel(), { "text/plain": "#author=Elian #tag=new ~parent=#root/tpl" }));

        expect(put).toHaveBeenCalledOnce();
        const [ url, saved ] = put.mock.calls[0] as [ string, Attribute[] ];
        expect(url).toBe("notes/pastee/attributes");
        expect(saved).toMatchObject([
            // Replaced in place, the attribute staying the one it was rather than a second `author`.
            { type: "label", name: "author", value: "Elian", attributeId: existingId },
            { type: "label", name: "tag", value: "new" },
            { type: "relation", name: "parent", value: "tpl" }
        ]);
        // Nothing of the note the attributes were copied from comes across with them.
        expect(saved[1].attributeId).toBeUndefined();
        expect(namesIn(container)).toEqual([ "author", "tag", "parent" ]);
    });

    it("says what it made of a clipboard that is not attributes, and saves nothing over it", async () => {
        renderPanel(buildNote({ id: "subject", title: "Subject", "#author": "Someone" }));

        await act(async () => pasteInto(firstPanel(), { "text/plain": "just some prose" }));
        expect(toast.showError).toHaveBeenCalledOnce();
        expect(put).not.toHaveBeenCalled();

        // An empty clipboard is not an error, only nothing to do.
        await act(async () => pasteInto(firstPanel(), { "text/plain": "" }));
        expect(toast.showError).toHaveBeenCalledOnce();
        expect(put).not.toHaveBeenCalled();
    });

    it("offers the picked rows to a right press, narrowing down to the one row pressed outside them", async () => {
        renderPanel(noteWithAttributes());
        pick(0, { ctrlKey: true });
        pick(1, { ctrlKey: true });

        // A right press on a row among those picked out is about all of them.
        rightPress(1);
        expect(selectedNames()).toEqual([ "author", "cssClass" ]);

        // Deleting the lot is confirmed once, as a single row's deletion is.
        confirm.mockResolvedValueOnce(true);
        await act(async () => menuItem("bx bx-trash")?.handler?.());
        expect(confirm).toHaveBeenCalledOnce();
        const [ , saved ] = put.mock.calls[0] as [ string, Attribute[] ];
        expect(saved.map((attribute) => attribute.name)).toEqual([ "template", "label:priority" ]);

        // Deleting the lot let them all go, so nothing is picked out now — and a right press then
        // picks nothing out for itself: it is a press asking what can be done to the row under it,
        // not one picking that row out, and picking it would turn the whole panel over to the
        // standing rows are picked out in, bar and checkboxes and all, for a menu about one row.
        expect(selectedNames()).toEqual([]);
        rightPress(0);
        expect(selectedNames()).toEqual([]);
        expect(container.querySelector(".attribute-selection-bar")).toBeNull();
        expect(container.querySelector(".attribute-list-panel")?.className).not.toContain("selecting");
        // The menu is about the row pressed all the same, which is the point of the press.
        expect(menuItem("bx bx-copy")).toBeDefined();
        expect(menuItem("bx bx-trash")).toBeDefined();

        // With rows picked out, though, a right press outside them narrows down to that row alone:
        // what the menu acts on has to be what the panel shows as picked.
        pick(1, { ctrlKey: true });
        rightPress(0);
        expect(selectedNames()).toEqual([ "template" ]);
        // An inherited row is the source note's to delete, so only copying is offered over it.
        rightPress(1);
        expect(menuItem("bx bx-trash")).toBeUndefined();
        expect(menuItem("bx bx-copy")).toBeDefined();
    });

    it("pastes from a menu what Trilium last copied, beside the rows as well as on them", async () => {
        renderPanel(buildNote({ id: "source", title: "Source", "#author": "Elian", "#tag": "book" }));
        pick(0, { ctrlKey: true });
        pick(1, { ctrlKey: true });
        // Copied from the menu, which is the way in that holds on to them for a menu to paste.
        rightPress(0);
        expect(menuItem("bx bx-copy")).toBeDefined();
        await act(async () => menuItem("bx bx-copy")?.handler?.());

        // A note with no attributes at all has no row to press: the card itself offers the paste.
        renderPanel(buildNote({ id: "blank", title: "Blank" }));
        expect(container.querySelectorAll(".attribute-row")).toHaveLength(0);
        act(() => {
            firstPanel().dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
        });

        await act(async () => menuItem("bx bx-paste")?.handler?.());
        const [ url, saved ] = put.mock.calls[0] as [ string, Attribute[] ];
        expect(url).toBe("notes/blank/attributes");
        expect(saved).toMatchObject([
            { type: "label", name: "author", value: "Elian" },
            { type: "label", name: "tag", value: "book" }
        ]);
        expect(namesIn(container)).toEqual([ "author", "tag" ]);
    });

    it("offers no menu of its own beside the rows while there is nothing to paste", () => {
        // Whatever an earlier test copied is still held, the store being the module's own — as the
        // note tree's clipboard is. Copying nothing is how a session that has copied nothing looks.
        writeAttributes(null, []);
        renderPanel(buildNote({ id: "blank", title: "Blank" }));

        const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
        act(() => {
            firstPanel().dispatchEvent(event);
        });

        // Left to the browser's own menu, rather than shown an empty one of ours.
        expect(showContextMenu).not.toHaveBeenCalled();
        expect(event.defaultPrevented).toBe(false);
    });

    it("picks rows out by the checkbox standing in the kind icon's slot, no modifier held", () => {
        renderPanel(noteWithAttributes());

        // Every row offers one — the stylesheet is what shows it only over the row being pointed at
        // — but the rows Trilium keeps for itself offer none, being carried nowhere.
        expect(container.querySelectorAll(".attribute-kind-check")).toHaveLength(7);
        // The shared `FormCheckbox`, kept out of the tab order: the rows are reached by pointer.
        const input = container.querySelector<HTMLInputElement>(".attribute-kind-check .form-checkbox input.form-check-input");
        expect(input).not.toBeNull();
        expect(input?.tabIndex).toBe(-1);

        checkbox(0).click();
        expect(selectedNames()).toEqual([ "author" ]);
        // A checkbox adds rather than takes over, which is what a checkbox means.
        checkbox(2).click();
        expect(selectedNames()).toEqual([ "author", "template" ]);
        // And is not the row's press: no form opens behind the selection.
        expect(document.querySelector(".attr-detail")).toBeNull();

        checkbox(0).click();
        expect(selectedNames()).toEqual([ "template" ]);

        // The theme draws the box on the label, over the input, so that is where a press lands. A
        // browser passes an uncancelled label click on to the input after re-rendering, and that
        // second click toggled the row straight back. happy-dom passes it on before the click
        // bubbles, so the cancellation is what is asserted.
        const label = () => container.querySelectorAll(".attribute-kind-check")[1]?.querySelector("label");
        for (const expected of [ [ "cssClass", "template" ], [ "template" ] ]) {
            const press = new MouseEvent("click", { bubbles: true, cancelable: true });
            expect(label()).not.toBeNull();
            act(() => {
                label()?.dispatchEvent(press);
            });
            expect(press.defaultPrevented).toBe(true);
            expect(selectedNames()).toEqual(expected);
        }
    });

    it("turns the toolbar over to the selected rows, keeping paste and add where they were", async () => {
        writeAttributes(null, []);
        renderPanel(noteWithAttributes());

        // Nothing selected: the toolbar holds adding alone, nothing being held to paste, and the list
        // draws no checkboxes.
        expect(toolbarIcons()).toEqual([ "bx bx-plus" ]);
        expect(firstPanel().className).not.toContain("selecting");

        checkbox(0).click();
        checkbox(1).click();
        expect(firstPanel().className).toContain("selecting");
        // Above the cards rather than in one, since a selection can span several.
        const toolbar = container.querySelector(".attribute-toolbar");
        expect(toolbar?.closest(".card")).toBeNull();
        // Only that the count has a slot: the wording is translated, and translations stay unloaded.
        expect(toolbar?.querySelector(".attribute-selection-count")).not.toBeNull();
        expect(container.querySelector(".attribute-add-row")).not.toBeNull();
        // Copying and deleting go ahead of adding, which stays at the end.
        expect(toolbarIcons()).toEqual([ "bx bx-copy", "bx bx-trash", "bx bx-plus" ]);

        // Copying holds the attributes, which puts pasting on offer, also at the end.
        await act(async () => toolbarButton("bx bx-copy")?.click());
        expect(toolbarIcons()).toEqual([ "bx bx-copy", "bx bx-trash", "bx bx-paste", "bx bx-plus" ]);

        // An inherited row is the source note's to delete, so the selection cannot be deleted.
        checkbox(3).click();
        expect(toolbarIcons()).not.toContain("bx bx-trash");

        // Clearing the selection from the checkbox leaves pasting and adding where they were.
        act(() => selectAllBox()?.click());
        expect(selectedNames()).toEqual([]);
        expect(container.querySelector(".attribute-selection-count")).toBeNull();
        expect(toolbarIcons()).toEqual([ "bx bx-paste", "bx bx-plus" ]);
        expect(firstPanel().className).not.toContain("selecting");
    });

    it("lets the selection go on Escape, and leaves the key to others without one", () => {
        renderPanel(noteWithAttributes());
        const outside = vi.fn();
        container.addEventListener("keydown", outside);
        const escape = () => act(() => {
            rows()[0].dispatchEvent(
                new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        });
        pick(0, { ctrlKey: true });
        expect(selectedNames()).toEqual([ "author" ]);
        escape();
        expect(selectedNames()).toEqual([]);
        expect(outside).not.toHaveBeenCalled();
        escape();
        expect(outside).toHaveBeenCalledOnce();
        container.removeEventListener("keydown", outside);
    });

    it("selects every row from the toolbar's checkbox with none selected, and clears any selection from it", () => {
        renderPanel(noteWithAttributes());
        const box = selectAllBox();
        expect(box?.checked).toBe(false);
        expect(box?.indeterminate).toBe(false);

        act(() => box?.click());
        expect(selectedNames()).toEqual([ "author", "cssClass", "template", "inheritedLabel", "archived", "priority", "status" ]);
        expect(box?.checked).toBe(true);

        act(() => box?.click());
        expect(selectedNames()).toEqual([]);
        expect(box?.checked).toBe(false);

        // Some rows selected: the box shows the mixed state, and a click clears rather than selecting
        // the rest, though the browser checks the box on that click.
        checkbox(0).click();
        expect(box?.indeterminate).toBe(true);
        act(() => box?.click());
        expect(selectedNames()).toEqual([]);
        expect(box?.checked).toBe(false);
        expect(box?.indeterminate).toBe(false);
    });

    it("answers the copy, paste and escape keys with the focus in the toolbar, as in the cards", async () => {
        renderPanel(noteWithAttributes());
        const box = selectAllBox();
        expect(box).not.toBeNull();

        // Selecting from the toolbar's checkbox leaves the focus there, outside every card.
        checkbox(0).click();
        const copied = copyFrom(box as HTMLElement);
        expect(copied.defaultPrevented).toBe(true);
        expect(copied.written["text/plain"]).toBe("#author=Elian");

        act(() => void box?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
        expect(selectedNames()).toEqual([]);

        await act(async () => pasteInto(box as HTMLElement, { "text/plain": "#tag=new" }));
        expect(put).toHaveBeenCalledOnce();
        expect(namesIn(container)).toContain("tag");
    });

    it("lets a note that cannot be edited be copied from, but not deleted from or pasted onto", async () => {
        const note = noteWithAttributes();
        note.isContentWritable = false;
        writeAttributes(null, [ plain("tag") ]);
        renderPanel(note);

        // With nothing selected, the toolbar says the note is read-only and offers no paste or add.
        expect(container.querySelector(".attribute-toolbar .attribute-toolbar-read-only")).not.toBeNull();
        expect(toolbarIcons()).toEqual([]);

        // The toolbar offers copying only: no paste, delete or add.
        checkbox(0).click();
        checkbox(1).click();
        expect(toolbarIcons()).toEqual([ "bx bx-copy" ]);
        // The count takes the notice's place while rows are selected.
        expect(container.querySelector(".attribute-toolbar-read-only")).toBeNull();

        // So does the row menu, over rows the note owns.
        rightPress(0);
        expect(menuItem("bx bx-copy")).toBeDefined();
        expect(menuItem("bx bx-trash")).toBeUndefined();
        expect(menuItem("bx bx-paste")).toBeUndefined();

        // A right press beside the rows has nothing to offer, so the browser's menu shows.
        showContextMenu.mockClear();
        const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
        act(() => {
            firstPanel().dispatchEvent(event);
        });
        expect(showContextMenu).not.toHaveBeenCalled();
        expect(event.defaultPrevented).toBe(false);

        // The paste key saves nothing, and the header has no clipboard dropdown.
        await act(async () => pasteInto(firstPanel(), { "text/plain": "#tag=new" }));
        expect(put).not.toHaveBeenCalled();
        expect(clipboardToggle()).toBeNull();
    });

    it("shows the copied attributes in the header, to paste onto another note or clear", async () => {
        holdAttributes([]);
        renderPanel(buildNote({ id: "receiver", title: "Receiver" }));
        expect(clipboardToggle()).toBeNull();

        render(null, container);
        buildNote({ id: "clip-target", title: "Target note" });
        holdAttributes([
            { type: "label", name: "author", value: "Elian", isInheritable: false },
            { type: "relation", name: "template", value: "clip-target", isInheritable: false }
        ]);
        renderPanel(buildNote({ id: "receiver", title: "Receiver" }));

        // The menu lists what is held as disabled rows: the kind icon, the name, and the value
        // beneath it, a relation's target by its title.
        act(() => clipboardToggle()?.click());
        const heldRows = [ ...document.querySelectorAll(".tn-dropdown-portal [role=menuitem][aria-disabled=true]") ];
        expect(heldRows.map((row) => {
            const description = row.querySelector(".description")?.textContent ?? "";
            return [
                row.querySelector(".tn-icon")?.classList.contains("bx-transfer") ? "relation" : "label",
                (row.textContent ?? "").replace(description, ""),
                description
            ];
        })).toEqual([ [ "label", "author", "Elian" ], [ "relation", "template", "Target note" ] ]);

        await act(async () => clipboardItem("bx bx-paste")?.click());
        const [ url, saved ] = put.mock.calls[0] as [ string, Attribute[] ];
        expect(url).toBe("notes/receiver/attributes");
        expect(saved).toMatchObject([
            { type: "label", name: "author", value: "Elian" },
            { type: "relation", name: "template", value: "clip-target" }
        ]);
        // Pasting keeps what is held, so it can go onto another note too.
        expect(clipboardToggle()).not.toBeNull();

        // Clearing lets it go, and the dropdown with it.
        act(() => clipboardToggle()?.click());
        act(() => clipboardItem("bx bx-x")?.click());
        expect(getHeldAttributes()).toEqual([]);
        expect(clipboardToggle()).toBeNull();
    });

    it("shows a held relation by the ID of its target when the target is not loaded", () => {
        holdAttributes([
            { type: "relation", name: "author", value: "unloadedNote", isInheritable: false }
        ]);
        renderPanel(buildNote({ id: "receiver", title: "Receiver" }));

        act(() => clipboardToggle()?.click());
        const held = document.querySelector(
            ".tn-dropdown-portal [role=menuitem][aria-disabled=true] .description");
        expect(held?.textContent).toBe("unloadedNote");
    });

    it("lists nothing and offers nothing once no note is shown, and starts over with the next",
        () => {
        renderPanel(noteWithAttributes());
        expect(toolbarIcons()).toContain("bx bx-plus");
        expect(rows().length).toBeGreaterThan(0);

        showNote(null);
        expect(rows()).toHaveLength(0);
        expect(cardIds()).toEqual([ "attributes" ]);
        expect(container.querySelector(".attribute-toolbar")).toBeNull();
        expect(container.querySelector(".attribute-add-row")).toBeNull();

        showNote(buildNote({ id: "next", title: "Next", "#other": "x" }));
        expect(namesIn(container)).toEqual([ "other" ]);
    });

    it("puts its toolbar in the header of the tab when the host gives it a place there", () => {
        const slot = document.createElement("div");
        shownNote.current = noteWithAttributes();
        act(() => render(
            <TabHeaderSlot.Provider value={slot}><AttributeList /></TabHeaderSlot.Provider>,
            container));
        expect(slot.querySelector(".attribute-toolbar .bx-plus")).not.toBeNull();
        expect(container.querySelector(".attribute-toolbar")).toBeNull();
        expect(rows().length).toBeGreaterThan(0);
    });

    it("sums up a definition by its inverse relation and its display name", () => {
        renderPanel(buildNote({
            id: "defining", title: "Defining",
            "#relation:parentOf": "promoted,alias=Child of,single,inverse=childOf",
            "#relation:plain": "promoted,single"
        }));
        const summaries = [
            ...card("attributes-definitions").querySelectorAll(".attribute-value.definition")
        ];
        expect(summaries.map((summary) => summary.querySelector(".definition-display-name")
            ?.textContent)).toEqual([ "Child of", undefined ]);
        expect(summaries.map((summary) => !!summary.querySelector(".bx-reply")))
            .toEqual([ true, false ]);
    });

    it("deletes nothing when the deletion of several is refused, or confirmed for another note",
        async () => {
        renderPanel(noteWithAttributes());
        pick(0, { ctrlKey: true });
        pick(1, { ctrlKey: true });
        confirm.mockResolvedValueOnce(false);
        rightPress(1);
        await act(async () => menuItem("bx bx-trash")?.handler?.());
        expect(confirm).toHaveBeenCalledOnce();
        expect(put).not.toHaveBeenCalled();
        expect(selectedNames()).toEqual([ "author", "cssClass" ]);

        let answer: (confirmed: boolean) => void = () => {};
        confirm.mockImplementationOnce(() => new Promise<boolean>((resolve) => {
            answer = resolve;
        }));
        rightPress(1);
        menuItem("bx bx-trash")?.handler?.();
        showNote(buildNote({ id: "elsewhere", title: "Elsewhere", "#other": "x", "#more": "y" }));
        await act(async () => answer(true));
        expect(put).not.toHaveBeenCalled();
        expect(namesIn(container)).toEqual([ "other", "more" ]);

        // On the note they were picked on, the answer does delete them.
        pick(0, { ctrlKey: true });
        pick(1, { ctrlKey: true });
        rightPress(1);
        await act(async () => menuItem("bx bx-trash")?.handler?.());
        expect(put).toHaveBeenCalledOnce();
        expect(put.mock.calls[0].slice(0, 2)).toEqual([ "notes/elsewhere/attributes", [] ]);
    });

    it("keeps the value editor open while the window has lost the focus to a dialog", async () => {
        renderPanel(noteWithAttributes());
        act(() => firstRow().querySelector<HTMLElement>(".attribute-value")?.click());
        const input = container.querySelector<HTMLInputElement>(".attribute-value-editor input");
        expect(input).not.toBeNull();
        const hasFocus = vi.spyOn(document, "hasFocus").mockReturnValue(false);
        const leave = () => act(async () => {
            input?.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
        });
        input?.blur();
        await leave();
        expect(container.querySelector(".attribute-value-editor")).not.toBeNull();

        hasFocus.mockReturnValue(true);
        await leave();
        expect(container.querySelector(".attribute-value-editor")).toBeNull();
        hasFocus.mockRestore();
    });

    it("keeps the focus in the field for a press on a button beside it", () => {
        renderPanel(buildNote({ id: "tinted", title: "Tinted", "#color": "#8000ff" }));
        act(() => firstRow().querySelector<HTMLElement>(".attribute-value")?.click());
        const press = (selector: string) => {
            const event = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
            const target = container.querySelector(`.attribute-value-editor ${selector}`);
            expect(target, selector).not.toBeNull();
            act(() => void target?.dispatchEvent(event));
            return event.defaultPrevented;
        };
        expect(press("input")).toBe(false);
        expect(press(":not(input, :has(input))")).toBe(true);
    });

    function clipboardToggle() {
        return container.querySelector<HTMLElement>(".attribute-clipboard > button");
    }

    /** A row of the open clipboard menu, named by its icon since translations stay unloaded. */
    function clipboardItem(icon: string) {
        const item = document.querySelector(`.tn-dropdown-portal .${icon.split(" ").join(".")}`)
            ?.closest<HTMLElement>("[role=menuitem]");
        expect(item).toBeTruthy();
        return item;
    }

    function rows() {
        return [ ...container.querySelectorAll<HTMLElement>(".attribute-row") ];
    }

    function checkbox(index: number) {
        const box = container.querySelectorAll<HTMLElement>(".attribute-kind-check")[index];
        expect(box).toBeDefined();
        return { click: () => act(() => box.click()) };
    }

    /** An action button wears its icon as classes of its own, rather than around a glyph of one. */
    function toolbarIcons() {
        return [ ...container.querySelectorAll(".attribute-toolbar .icon-action") ]
            .map((button) => [ ...button.classList ].filter((name) => name.startsWith("bx")).join(" "));
    }

    function toolbarButton(icon: string) {
        return container.querySelector<HTMLElement>(
            `.attribute-toolbar .icon-action.${icon.split(" ").join(".")}`);
    }

    function selectAllBox() {
        const box = container.querySelector<HTMLInputElement>(".attribute-toolbar .form-checkbox input");
        expect(box).not.toBeNull();
        return box;
    }

    function selectedNames() {
        return [ ...container.querySelectorAll(".attribute-row.selected .attribute-name") ]
            .map((name) => name.textContent);
    }

    function firstPanel() {
        const panel = container.querySelector<HTMLElement>(".attribute-list-panel");
        expect(panel).not.toBeNull();
        return panel as HTMLElement;
    }

    /** A press on a row with the modifiers held down that pick it out rather than open it. */
    function pick(index: number, modifiers: { ctrlKey?: boolean; shiftKey?: boolean }) {
        act(() => {
            rows()[index].dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...modifiers }));
        });
    }

    function rightPress(index: number) {
        act(() => {
            rows()[index].dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
        });
    }

    /** The copy key over the panel, reporting what it wrote onto the clipboard it was handed. */
    function copyFrom(panel: HTMLElement) {
        const written: Record<string, string> = {};
        const event = clipboardEvent("copy", { setData: (type: string, data: string) => { written[type] = data; } });
        panel.dispatchEvent(event);

        return { written, defaultPrevented: event.defaultPrevented };
    }

    /** The paste key over the panel, the clipboard holding the given flavours. */
    function pasteInto(panel: HTMLElement, flavours: Record<string, string>) {
        panel.dispatchEvent(clipboardEvent("paste", { getData: (type: string) => flavours[type] ?? "" }));
    }

    /**
     * A clipboard event carrying the given stand-in for the system clipboard: the constructor takes
     * no data of its own, so it is hung on the event as the browser hangs the real one.
     */
    function clipboardEvent(type: string, clipboardData: Partial<DataTransfer>) {
        const event = new Event(type, { bubbles: true, cancelable: true });
        Object.assign(event, { clipboardData });

        return event;
    }

    /** The entry of the menu last shown carrying the given icon, which is what names it here: the
     *  titles are translated, and translations stay unloaded in these tests. */
    function menuItem(icon: string) {
        const call = showContextMenu.mock.lastCall?.[0];
        return call?.items.find((item) => item.uiIcon === icon);
    }

    function renderPanel(note: FNote, withEvents = false) {
        shownNote.current = note;
        if (!withEvents) {
            act(() => render(<AttributeList />, container));
            return;
        }

        eventHandlers = new Map();
        const parent = {
            componentId: panelComponentId(),
            registerHandler: (name: string, callback: (data: unknown) => void) => eventHandlers.set(name, callback),
            removeHandler: () => {}
        } as unknown as Component;
        act(() => render(
            <ParentComponent.Provider value={parent}>
                <AttributeList />
            </ParentComponent.Provider>,
            container
        ));
    }

    function panelComponentId() {
        return "panel-cid";
    }

    /** Hands the panel a reload, answering the row lookup as the given function does. */
    function fireEntitiesReloaded(getAttributeRows: (componentId?: string) => Partial<FAttributeRow>[]) {
        eventHandlers.get("entitiesReloaded")?.({ loadResults: { getAttributeRows } as unknown as LoadResults });
    }

    /** The reload's rows for a change touching the note, whoever made it. */
    function affectingRows(note: FNote) {
        return [ { noteId: note.noteId, type: "label", name: "changed", value: "", isInheritable: false } as Partial<FAttributeRow> ];
    }

    /** Writes another label onto the note behind the panel's back, as a foreign change would. */
    function holdLabel(note: FNote, name: string, value: string) {
        const added = attribute({ noteId: note.noteId, name, value, position: 50 });
        froca.attributes[added.attributeId] = added;
        note.attributes.push(added.attributeId);
    }

    /** Reads another note in the panel already rendered, as navigating to one does. */
    function showNote(note: FNote | null) {
        act(() => {
            shownNote.current = note;
            for (const listener of shownNote.listeners) {
                listener();
            }
        });
    }

    function cardIds() {
        return [ ...container.querySelectorAll(".card") ].map((el) => el.id);
    }

    function card(id: string) {
        const el = container.querySelector<HTMLElement>(`.card#${id}`);
        expect(el, id).not.toBeNull();
        return el as HTMLElement;
    }

    function cardHeader(id: string) {
        const header = card(id).querySelector<HTMLElement>(".card-header");
        expect(header, id).not.toBeNull();
        return header as HTMLElement;
    }

    function firstRow() {
        const row = container.querySelector<HTMLElement>(".attribute-row");
        expect(row).not.toBeNull();
        return row as HTMLElement;
    }
});

/** Which build the panel believes it is running in, which is all that decides one of its cards. */
function setDevBuild(isDev: boolean) {
    (window as unknown as { glob: { isDev: boolean } }).glob.isDev = isDev;
}

function namesIn(root: Element) {
    return [ ...root.querySelectorAll(".attribute-name") ].map((name) => name.textContent);
}

async function typeInto(input: HTMLInputElement, text: string) {
    await act(async () => {
        input.value = text;
        input.dispatchEvent(new Event("input", { bubbles: true }));
    });
}

async function pressKey(target: HTMLElement, key: string, init: KeyboardEventInit = {}) {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
    await act(async () => {
        target.dispatchEvent(event);
    });
}

/** The text of a date or time field, with the narrow no-break space before AM and PM as a space. */
function textOf(input: HTMLInputElement) {
    return input.value.replace(/\s/g, " ");
}

function iconsIn(root: Element) {
    // The icon alone: the slot also holds the checkbox that stands in for it while rows are picked out.
    return [ ...root.querySelectorAll(".attribute-kind > .tn-icon") ].map(
        (icon) => icon.className.replace(" tn-icon", ""));
}

/**
 * A note carrying one of everything the panel sorts into cards: its own attributes (a name of its own,
 * two Trilium reads for itself), a definition, and the same two kinds reaching it from a parent.
 */
function noteWithAttributes() {
    buildNote({ id: "tpl", title: "Template" });
    buildNote({ id: "parent", title: "Parent" });
    const note = buildNote({
        id: "subject",
        title: "Subject",
        "#author": "Elian",
        "#cssClass": "wide",
        "~template": "tpl",
        "#label:priority": "promoted,single,date"
    });

    // The effective attributes the inherited ones are read out of, the note's own mixed in.
    noteAttributeCache.attributes[note.noteId] = [
        ...note.getOwnedAttributes(),
        inherited({ name: "inheritedLabel", value: "x" }),
        inherited({ name: "archived", value: "" }),
        inherited({ name: "label:status", value: "promoted,multi" })
    ];

    return note;
}

function inherited(row: Partial<FAttributeRow>) {
    return attribute({ noteId: "parent", isInheritable: true, ...row });
}

function plain(name: string, noteId = "own"): Attribute {
    return { type: "label", name, noteId, value: "", isInheritable: false };
}

function attribute(row: Partial<FAttributeRow>) {
    return new FAttribute(froca, {
        attributeId: `attr-${row.noteId ?? "own"}-${row.name ?? "x"}`,
        noteId: "own",
        type: "label",
        name: "label",
        value: "",
        position: 10,
        isInheritable: false,
        ...row
    });
}
