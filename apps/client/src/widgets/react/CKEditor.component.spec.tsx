/** The `CKEditor` component of the plain fields, on a stand-in for the editor class. */
import type { AttributeEditor, CKTextEditor } from "@triliumnext/ckeditor5";
import { createRef, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import CKEditor, { type CKEditorApi } from "./CKEditor";

const { registerCkTranslations } = vi.hoisted(() => ({
    registerCkTranslations: vi.fn(async (language: string) => ({ language }))
}));
vi.mock("@triliumnext/ckeditor5", () => ({ registerCkTranslations }));

type Props = Parameters<typeof CKEditor>[0];

let host: HTMLElement;

beforeEach(() => {
    host = document.body.appendChild(document.createElement("div"));
});

afterEach(() => {
    act(() => render(null, host));
    host.remove();
    vi.clearAllMocks();
});

describe("CKEditor field", () => {
    it("holds the value it has once the editor is built, then each new one", async () => {
        const editor = buildEditor();
        const field = mountField({ editor, currentValue: "first" });
        field.show({ currentValue: "second" });
        expect(editor.setData).not.toHaveBeenCalled();

        await field.finishBuilding();
        expect(editor.setData.mock.calls).toEqual([ [ "second" ] ]);
        expect(field.onInitialized).toHaveBeenCalledExactlyOnceWith(editor);

        field.show({ currentValue: "third" });
        field.show({ currentValue: undefined });
        expect(editor.setData.mock.calls.slice(1)).toEqual([ [ "third" ], [ "" ] ]);
        field.apiRef.current?.setText("typed");
        expect(editor.setData).toHaveBeenLastCalledWith("typed");
        expect(field.create).toHaveBeenCalledOnce();
    });

    it("destroys the editor as it unmounts, also one that is still being built", async () => {
        const built = buildEditor();
        const field = mountField({ editor: built });
        await field.finishBuilding();
        expect(built.destroy).not.toHaveBeenCalled();
        act(() => render(null, host));
        expect(built.destroy).toHaveBeenCalledOnce();

        const late = buildEditor();
        const lateField = mountField({ editor: late });
        act(() => render(null, host));
        await lateField.finishBuilding();
        expect(late.destroy).toHaveBeenCalledOnce();
        expect(late.setData).not.toHaveBeenCalled();
        expect(lateField.onInitialized).not.toHaveBeenCalled();
    });

    it("builds the editor in the language it is asked for, or as configured", async () => {
        const plain = mountField({ editor: buildEditor() });
        expect(plain.create).toHaveBeenCalledExactlyOnceWith(host.firstChild, { toolbar: [] });
        expect(registerCkTranslations).not.toHaveBeenCalled();
        act(() => render(null, host));

        const german = mountField({ editor: buildEditor(), uiLanguage: "de" });
        await vi.waitFor(() => expect(german.create).toHaveBeenCalledOnce());
        expect(registerCkTranslations).toHaveBeenCalledExactlyOnceWith("de");
        expect(german.create)
            .toHaveBeenCalledWith(host.firstChild, { toolbar: [], language: "de" });
    });

    it("reports changes, and clicks with the caret they set", async () => {
        const editor = buildEditor();
        const onChange = vi.fn();
        const onClick = vi.fn();
        const { finishBuilding } = mountField({ editor, onChange, onClick });
        await finishBuilding();
        editor.data = "typed";
        editor.fire("change:data");
        expect(onChange).toHaveBeenCalledExactlyOnceWith("typed");

        (host.firstChild as HTMLElement).click();
        expect(onClick).toHaveBeenCalledExactlyOnceWith(expect.any(MouseEvent), "caret");
    });

    it("refuses a new line and turns the spell checker off when told to", async () => {
        const pressEnter = (editor: FakeEditor) => {
            const data = { preventDefault: vi.fn() };
            const event = { stop: vi.fn() };
            editor.fire("enter", event, data);
            return [ data.preventDefault.mock.calls.length, event.stop.mock.calls.length ];
        };
        const plain = buildEditor();
        await mountField({ editor: plain }).finishBuilding();
        expect(pressEnter(plain)).toEqual([ 0, 0 ]);
        expect(plain.attributes).toEqual({});
        act(() => render(null, host));

        const restricted = buildEditor();
        await mountField({
            editor: restricted, disableNewlines: true, disableSpellcheck: true
        }).finishBuilding();
        expect(pressEnter(restricted)).toEqual([ 1, 1 ]);
        expect(restricted.attributes).toEqual({ spellcheck: "false" });
    });

    it("focuses the end of the text", async () => {
        const editor = buildEditor();
        const { apiRef, finishBuilding } = mountField({ editor });
        apiRef.current?.focus();
        expect(editor.focus).not.toHaveBeenCalled();

        await finishBuilding();
        apiRef.current?.focus();
        expect(editor.focus).toHaveBeenCalledOnce();
        expect(editor.selectedAt).toEqual({ item: editor.root, offset: "end" });
    });
});

describe("appendBlockQuote", () => {
    it("quotes the paragraphs of the Markdown below the text, the caret after them", async () => {
        const editor = buildEditor();
        const { apiRef, finishBuilding } = mountField({ editor });
        await finishBuilding();
        editor.root.append(new FakeNode("paragraph", "Typed"));

        apiRef.current?.appendBlockQuote("> one\n> two\n>\n> three");
        expect(editor.root.toString()).toBe(
            "<paragraph>Typed</paragraph><blockQuote><paragraph>one<softBreak></softBreak>two"
            + "</paragraph><paragraph>three</paragraph></blockQuote><paragraph></paragraph>");
        expect(editor.selectedAt).toEqual({ item: editor.root.children[2], offset: "in" });
        expect(editor.focus).toHaveBeenCalledOnce();

        // Also below several paragraphs, of which it removes none.
        apiRef.current?.appendBlockQuote("> four");
        expect(editor.root.children.map((child) => (child as FakeNode).name))
            .toEqual([ "paragraph", "blockQuote", "paragraph", "blockQuote", "paragraph" ]);
    });

    it("starts an untouched editor with the quote, kept a paragraph when blank", async () => {
        const editor = buildEditor();
        const { apiRef, finishBuilding } = mountField({ editor });
        await finishBuilding();
        editor.root.append(new FakeNode("paragraph"));

        apiRef.current?.appendBlockQuote(">\n> ");
        expect(editor.root.toString())
            .toBe("<blockQuote><paragraph></paragraph></blockQuote><paragraph></paragraph>");
    });
});

/** Renders the field; its editor is built once `finishBuilding()` is called. */
function mountField({ editor, ...overrides }: {
    editor: FakeEditor
} & Omit<Partial<Props>, "editor">) {
    let finish = () => {};
    const create = vi.fn(() => new Promise((resolve) => { finish = () => resolve(editor); }));
    const onInitialized = vi.fn();
    const apiRef = createRef<CKEditorApi>() as { current: CKEditorApi | undefined };
    const show = (changed: Partial<Props> = {}) => act(() => render(
        <CKEditor
            apiRef={apiRef} className="field" config={{ toolbar: [] }}
            editor={{ create } as unknown as typeof AttributeEditor}
            onInitialized={onInitialized} {...overrides} {...changed}
        />, host));
    show();
    const finishBuilding = () => act(async () => finish());
    return { create, onInitialized, apiRef, show, finishBuilding };
}

/** A node of the editor's model, as far as the quote is built from it. */
class FakeNode {
    children: (FakeNode | string)[] = [];

    constructor(readonly name: string, text?: string) {
        if (text) this.children.push(text);
    }

    get childCount() { return this.children.length; }
    get isEmpty() { return !this.children.length; }
    getChild(index: number) { return this.children[index]; }
    is(_type: string, name: string) { return this.name === name; }
    append(node: FakeNode | string) { this.children.push(node); }

    toString(): string {
        const content = this.children.join("");
        return this.name === "$root" ? content : `<${this.name}>${content}</${this.name}>`;
    }
}

type FakeEditor = ReturnType<typeof buildEditor>;

function buildEditor() {
    const root = new FakeNode("$root");
    const listeners = new Map<string, (...args: unknown[]) => void>();
    const attributes: Record<string, string> = {};
    const on = (name: string, listener: (...args: unknown[]) => void) =>
        void listeners.set(name, listener);
    const spies = {
        setData: vi.fn<(data: string) => void>(),
        destroy: vi.fn(async () => {}),
        focus: vi.fn()
    };
    const state = { data: "", selectedAt: undefined as object | undefined };
    const writer = {
        createElement: (name: string) => new FakeNode(name),
        append: (node: FakeNode, parent: FakeNode) => parent.append(node),
        appendElement: (name: string, parent: FakeNode) => parent.append(new FakeNode(name)),
        appendText: (text: string, parent: FakeNode) => parent.append(text),
        remove: (node: FakeNode) => root.children.splice(root.children.indexOf(node), 1),
        insert: (node: FakeNode, { offset }: { offset: number | "end" }) =>
            root.children.splice(offset === "end" ? root.childCount : offset, 0, node),
        createPositionAt: (item: FakeNode, offset: string) => ({ item, offset }),
        createPositionAfter: (node: FakeNode) => ({ offset: root.children.indexOf(node) + 1 }),
        setSelection(item: object, offset?: string) {
            state.selectedAt = offset ? { item, offset } : item;
        }
    };
    const model = {
        change: (callback: (w: typeof writer) => void) => callback(writer),
        document: { getRoot: () => root, on, selection: { getFirstPosition: () => "caret" } }
    };
    const view = {
        focus: spies.focus,
        document: { on, getRoot: () => root },
        change: (callback: (w: object) => void) => callback({
            setAttribute(name: string, value: string) { attributes[name] = value; }
        })
    };
    return Object.assign(state, spies, {
        root, attributes, model,
        editing: { view, model },
        getData: () => state.data,
        fire: (name: string, ...args: unknown[]) => listeners.get(name)?.(...args)
    }) as unknown as Omit<CKTextEditor, "data" | "model" | "destroy" | "setData"> & typeof spies & {
        data: string;
        root: FakeNode;
        attributes: Record<string, string>;
        selectedAt: object | undefined;
        fire(name: string, ...args: unknown[]): void;
    };
}
