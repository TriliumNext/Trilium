import { act } from "preact/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";

import Component from "../../components/component";
import FAttribute from "../../entities/fattribute";
import type FNote from "../../entities/fnote";
import type { EntityChange } from "../../server_types";
import froca from "../../services/froca";
import LoadResults from "../../services/load_results";
import { buildNote } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import { ParentComponent } from "../react/react_utils";
import type { AttributeDetailOpts } from "./attribute_detail";
import InheritedAttributes from "./InheritedAttributes";

vi.mock("../../services/i18n", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../services/i18n")>()),
    t: (key: string) => key
}));

interface DetailProps {
    opts: AttributeDetailOpts | null;
    currentNoteId?: string;
    onDismiss(): void;
    onCancel(): void;
}
let detail: DetailProps | undefined;
vi.mock("./attribute_detail", () => ({
    AttributeDetail: (props: DetailProps) => {
        detail = props;
        return null;
    }
}));

const COMPONENT_ID = "status-bar";

describe("InheritedAttributes", () => {
    let host: Component;
    let container: HTMLElement;
    let inherited: FAttribute[];

    beforeEach(() => {
        host = new Component();
        detail = undefined;
    });

    it("lists what the note inherits, grouped by owner and in the order of each", async () => {
        await mount(inheritingNote());
        await vi.waitFor(() =>
            expect(texts()).toEqual([ "#second", "#first=1", "#other", "#late" ]));
        expect(container.textContent).not.toContain("own");
    });

    it("says when there is nothing to list", async () => {
        await mount(buildNote({ title: "Alone", "#own": "" }));
        expect(container.textContent).toBe("inherited_attribute_list.none");
        await mount(null);
        expect(container.textContent).toBe("inherited_attribute_list.none");
    });

    it("shows the details of the pressed attribute, until it is dismissed", async () => {
        const note = inheritingNote();
        await mount(note);
        await vi.waitFor(() => expect(texts()).toHaveLength(4));
        expect(detail?.opts).toBeNull();

        await press(attributeSpans()[1]);
        expect(detail?.currentNoteId).toBe(note.noteId);
        expect(detail?.opts).toMatchObject({
            isOwned: false,
            attribute: {
                noteId: "aaaOwner", type: "label", name: "first", value: "1", isInheritable: true
            }
        });
        // Another attribute takes its place, and a press beside them closes it.
        await press(attributeSpans()[2]);
        expect(detail?.opts?.attribute.name).toBe("other");
        await press(container.querySelector(".inherited-attributes-container"));
        expect(detail?.opts).toBeNull();

        for (const close of [ "onDismiss", "onCancel" ] as const) {
            await press(attributeSpans()[0]);
            expect(detail?.opts?.attribute.name).toBe("second");
            await act(async () => detail?.[close]());
            expect(detail?.opts).toBeNull();
        }
    });

    it("follows the changes that reach the note, and closes the details on them", async () => {
        const note = inheritingNote();
        await mount(note);
        await vi.waitFor(() => expect(texts()).toHaveLength(4));
        await press(attributeSpans()[0]);

        // Neither a label of another note nor the widget's own change draws the list again.
        await addLabel("stranger", "foreign", "elsewhere");
        await addLabel("aaaOwner", "mine", COMPONENT_ID);
        expect(detail?.opts).not.toBeNull();
        expect(texts()).toHaveLength(4);

        inherited = inherited.slice(0, 5);
        await addLabel("aaaOwner", "added", "elsewhere");
        await vi.waitFor(() =>
            expect(texts()).toEqual([ "#second", "#first=1", "#added", "#other", "#late" ]));
        expect(detail?.opts).toBeNull();
    });

    /** A note that inherits from two others, listed in an order the widget has to change. */
    function inheritingNote() {
        buildNote({ id: "stranger", title: "Stranger" });
        buildNote({
            id: "aaaOwner", title: "Parent", children: [ { id: "inheriting", title: "Child" } ]
        });
        buildNote({ id: "bbbOwner", title: "Template" });
        const note = froca.notes.inheriting;
        inherited = [
            attributeOf("bbbOwner", "other", 0), attributeOf("aaaOwner", "first", 20, "1"),
            attributeOf("inheriting", "own", 0), attributeOf("bbbOwner", "late", 5),
            attributeOf("aaaOwner", "second", 10)
        ];
        // Asked for by name, it has no template.
        vi.spyOn(note, "getAttributes")
            .mockImplementation((_type, name) => (name ? [] : inherited));
        return note;
    }

    function attributeOf(noteId: string, name: string, position: number, value = "") {
        return new FAttribute(froca, {
            attributeId: `${noteId}-${name}`, noteId, type: "label", name, value, position,
            isInheritable: true
        });
    }

    /** Reports a new label of `noteId` that a change of `componentId` made. */
    async function addLabel(noteId: string, name: string, componentId: string) {
        const attribute = attributeOf(noteId, name, 30);
        inherited = [ ...inherited, attribute ];
        const { attributeId } = attribute;
        const loadResults = new LoadResults([ {
            entityName: "attributes", entityId: attributeId,
            entity: { attributeId, noteId, type: "label", name, isInheritable: true }
        } as unknown as EntityChange ]);
        loadResults.addAttribute(attributeId, componentId);
        await act(async () => {
            await host.handleEvent("entitiesReloaded", { loadResults });
        });
    }

    async function mount(note: FNote | null) {
        await act(async () => {
            container = renderInto(
                <ParentComponent.Provider value={host}>
                    <InheritedAttributes note={note} componentId={COMPONENT_ID} />
                </ParentComponent.Provider>
            );
        });
    }

    function attributeSpans() {
        return [ ...container.querySelectorAll<HTMLElement>(
            ".inherited-attributes-container > *") ];
    }

    function texts() {
        return attributeSpans().map((element) => element.textContent?.trim());
    }

    async function press(element: Element | null | undefined) {
        if (!(element instanceof HTMLElement)) throw new Error("There is nothing to press.");
        await act(async () => element.click());
    }
});
