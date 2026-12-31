import type { EditorConfig, ModelPosition } from "@triliumnext/ckeditor5";
import { type ComponentProps, createRef, type RefObject } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";

import Component from "../../components/component";
import type FNote from "../../entities/fnote";
import contextMenu, { type MenuCommandItem } from "../../menus/context_menu";
import link from "../../services/link";
import LoadResults from "../../services/load_results";
import server from "../../services/server";
import { buildNote } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import type { CKEditorApi } from "../react/CKEditor";
import { ParentComponent } from "../react/react_utils";
import AttributeDetailWidget, { type AttributeDetailOpts } from "./attribute_detail";
import AttributeEditor, {
    type AttributeEditorImperativeHandlers, buildAttributeEditorConfig, getClickIndex
} from "./AttributeEditor";

/** What the component hands to the text editor, which these tests type into. */
interface EditorProps {
    apiRef: RefObject<CKEditorApi>;
    config: EditorConfig;
    currentValue: string;
    onBlur: () => void;
    onChange: (value: string) => void;
    onClick: (e: MouseEvent, pos: ModelPosition | null) => void;
    onInitialized: () => void;
    onKeyDown: () => void;
}

const editor = vi.hoisted(() => ({
    props: undefined as unknown,
    text: "",
    focus: vi.fn()
}));

vi.mock("../../services/i18n", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../services/i18n")>()),
    t: (key: string) => key
}));
vi.mock("@triliumnext/ckeditor5", () => ({ AttributeEditor: class {} }));
vi.mock("../type_widgets/text/mention_list_view", () => ({
    createAutocompleteMentionList: (options: unknown) => options,
    createNoteMentionList: (options: unknown) => options
}));
vi.mock("../react/CKEditor", async () => {
    const { useEffect } = await import("preact/hooks");
    return {
        // Like the real one, reports a change of its content whoever made it.
        default: (props: EditorProps) => {
            editor.props = props;
            const setText = (text: string) => {
                if (editor.text === text) return;
                editor.text = text;
                props.onChange(text);
            };
            props.apiRef.current = { focus: editor.focus, appendBlockQuote() {}, setText };
            useEffect(() => setText(props.currentValue), [ props.currentValue ]);
            useEffect(() => props.onInitialized(), []);
            return <div className="editor-stub" />;
        }
    };
});

describe("getClickIndex", () => {
    it("measures every sibling before the pressed one as the text it stands for", () => {
        const reference = { name: "reference", getAttribute: () => "#root/abc123" };
        const text = { data: "#author=Elian ", previousSibling: null };
        // …#author=Elian ~parent=#root/abc123 |~other
        const pressed = {
            data: "~other",
            startOffset: 3,
            previousSibling: { data: "~parent=", previousSibling: { ...reference, previousSibling: text } }
        };

        // The offset the editor reports counts the reference as a single node; the index does not.
        const index = getClickIndex({ offset: 5, textNode: pressed } as unknown as ModelPosition);
        expect(index).toBe(2 + "#author=Elian ".length + "~parent=".length + "#root/abc123".length + 1);

        // A press in the first node of all is its own offset.
        expect(getClickIndex({ offset: 4, textNode: text } as unknown as ModelPosition)).toBe(4);
        // A press where there is no text node at all still resolves to a position.
        expect(getClickIndex({ offset: 7, textNode: null } as unknown as ModelPosition)).toBe(7);
    });
});

describe("buildAttributeEditorConfig", () => {
    it("titles the notes picked as relation targets", () => {
        const referenceLink = buildAttributeEditorConfig([]).referenceLink;

        expect(referenceLink?.getTitle).toBe(link.getReferenceLinkTitle);
        expect(referenceLink?.getTitleSync).toBe(link.getReferenceLinkTitleSync);
        expect(referenceLink?.renderTitle).toBeTypeOf("function");
    });
});

describe("AttributeEditor", () => {
    const COMPONENT_ID = "editor-component";
    let shown: AttributeDetailOpts[];
    let hideDetail: { mock: { calls: unknown[] } };
    let put: MockInstance<typeof server.put>;

    beforeEach(() => {
        shown = [];
        editor.text = "";
        editor.focus.mockClear();
        vi.spyOn(AttributeDetailWidget.prototype, "showAttributeDetail")
            .mockImplementation((opts) => void shown.push(opts));
        hideDetail = vi.spyOn(AttributeDetailWidget.prototype, "hide").mockReturnValue(undefined);
        put = vi.spyOn(server, "put").mockResolvedValue(undefined);
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it("spells out the attributes of the note in order, and saves only what changed", async () => {
        const target = buildNote({ title: "Target" });
        const note = buildNote({
            title: "N", "#second": "two words", "#first(inheritable)": "", "~link": target.noteId
        });
        note.getOwnedAttributes()[1].position = -1;
        const { container } = await renderEditor(note);

        const text = () =>
            new DOMParser().parseFromString(editor.text, "text/html").body.textContent;
        expect(text()).toMatch(/^#first\(inheritable\) #second="two words" ~link=/);
        expect(container.querySelector(".save-attributes-button")).toBeNull();
        await act(async () => props().onBlur());
        expect(put).not.toHaveBeenCalled();

        await type("<p>#first ~link=<a class=\"reference-link\" href=\"#root/abc\">T</a> #n=5</p>");
        await act(async () => container
            .querySelector<HTMLElement>(".save-attributes-button")?.click());
        expect(put).toHaveBeenCalledOnce();
        const [ url, attributes, componentId ] = put.mock.calls[0];
        expect([ url, componentId ]).toEqual([ `notes/${note.noteId}/attributes`, COMPONENT_ID ]);
        expect(attributes).toMatchObject([
            { type: "label", name: "first", isInheritable: false },
            { type: "relation", name: "link", value: "abc" },
            { type: "label", name: "n", value: "5" }
        ]);
        expect(container.querySelector(".save-attributes-button")).toBeNull();
    });

    it("does not take the next label for the missing value of a translation", async () => {
        const note = buildNote({ title: "N", "#greeting": "Hello", "#archived": "" });
        const { container } = await renderEditor(note);
        const save = () => act(async () => container
            .querySelector<HTMLElement>(".save-attributes-button")?.click());

        for (const text of [
            "#greeting=Hello #greeting=&lt;ro&gt; #archived",
            "#greeting=Hello #archived #greeting=&lt;ro&gt;"
        ]) {
            await type(`<p>${text}</p>`);
            await save();
            expect(put).not.toHaveBeenCalled();
        }

        await type("<p>#greeting=Hello #greeting=&lt;ro&gt;\"#archived\" #archived</p>");
        await save();
        expect(put.mock.calls[0][1]).toMatchObject([
            { name: "greeting", value: "Hello" },
            { name: "locale:ro:greeting", value: "#archived" },
            { name: "archived" }
        ]);
    });

    it("blinks for a moment once saved", async () => {
        const { container } = await renderEditor(buildNote({ title: "N" }));
        vi.useFakeTimers();
        const isBlinking = () => container.querySelector(".blink") !== null;
        await type("<p>#a</p>");
        await act(async () => props().onBlur());
        expect(isBlinking()).toBe(true);
        await act(async () => { await vi.advanceTimersByTimeAsync(300); });
        expect(isBlinking()).toBe(false);
    });

    it("reports what it cannot read instead of saving it, until it is edited again", async () => {
        const { container } = await renderEditor(buildNote({ title: "N" }));
        await type("<p>author</p>");
        await act(async () => props().onBlur());
        expect(container.querySelector(".attribute-errors")?.textContent).toContain("author");
        expect(put).not.toHaveBeenCalled();
        // A new attribute is not added to a text that cannot be read either.
        await pickFromMenu(container, "addNewLabel");
        expect(shown).toEqual([]);

        await type("<p>#author</p>");
        expect(container.querySelector(".attribute-errors")).toBeNull();
        await act(async () => props().onBlur());
        expect(put).toHaveBeenCalledOnce();
    });

    it("saves on Enter, once an open list had the time to fill in its pick", async () => {
        const { container } = await renderEditor(buildNote({ title: "N" }));
        vi.useFakeTimers();
        const press = (init: KeyboardEventInit) => act(async () => {
            container.querySelector(".editor-stub")
                ?.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, ...init }));
            await vi.advanceTimersByTimeAsync(99);
        });
        await type("<p>#a</p>");
        await press({ key: "Enter", isComposing: true });
        await press({ key: "b" });
        expect(put).not.toHaveBeenCalled();
        await act(async () => { await vi.advanceTimersByTimeAsync(1); });
        await press({ key: "Enter" });
        expect(put).not.toHaveBeenCalled();
        await act(async () => { await vi.advanceTimersByTimeAsync(1); });
        expect(put).toHaveBeenCalledOnce();
    });

    it("adds an attribute of the picked kind and opens it on its name", async () => {
        const kinds = [
            [ "addNewLabel", "label", "myLabel", "" ],
            [ "addNewRelation", "relation", "myRelation", "" ],
            [ "addNewLabelDefinition", "label", "label:myLabel", "promoted,single,text" ],
            [ "addNewRelationDefinition", "label", "relation:myRelation", "promoted,single" ]
        ];
        vi.spyOn(HTMLElement.prototype, "getBoundingClientRect")
            .mockReturnValue(new DOMRect(100, 0, 60, 20));
        for (const [ command, type, name, value ] of kinds) {
            shown = [];
            const { container } = await renderEditor(buildNote({ title: "N", "#kept": "" }));
            await pickFromMenu(container, command);
            const attribute = { type, name, value, isInheritable: false };
            expect(shown).toMatchObject([ { attribute, isOwned: true, focus: "name", x: 130 } ]);
            expect(shown[0].allAttributes).toMatchObject([ { name: "kept" }, attribute ]);
            expect(editor.text).toContain("#kept");
            // The new attribute waits for the popup to save it. A relation has no text to save
            // until it has a target.
            expect(put).not.toHaveBeenCalled();
            expect(container.querySelector(".save-attributes-button") !== null)
                .toBe(type === "label");
        }
    });

    it("answers the shortcuts of its own tab, and the one that mounted it", async () => {
        const { component } = await renderEditor(buildNote({ title: "N" }), { ntxId: "tab1" });
        for (const command of [ "addNewLabel", "addNewRelation" ] as const) {
            await act(async () => { await component.handleEvent(command, { ntxId: "tab2" }); });
        }
        expect(shown).toEqual([]);
        await act(async () => { await component.handleEvent("addNewLabel", { ntxId: "tab1" }); });
        await act(async () => {
            await component.handleEvent("addNewRelation", { ntxId: "tab1" });
        });
        await vi.waitFor(() => expect(shown.map(({ attribute }) => attribute.name))
            .toEqual([ "myLabel", "myRelation" ]));

        shown = [];
        await renderEditor(buildNote({ title: "N" }), { initialCommand: "addNewRelation" });
        await vi.waitFor(() => expect(shown).toHaveLength(1));
        expect(shown[0].attribute.name).toBe("myRelation");
        expect(editor.focus).toHaveBeenCalled();
    });

    it("opens the pressed attribute, and closes it for a press elsewhere or a key", async () => {
        await renderEditor(buildNote({ title: "N" }));
        await type("<p>#one=1 #two=2  </p>");
        const press = (offset: number | null, data = "#one=1 #two=2  ") => {
            const pos = offset === null
                ? null
                : { offset, textNode: { data, startOffset: 0 } } as unknown as ModelPosition;
            props().onClick(new MouseEvent("click"), pos);
        };

        press(9);
        expect(shown).toMatchObject([ { attribute: { name: "two", value: "2" }, isOwned: true } ]);
        press(3);
        expect(shown[1].attribute.name).toBe("one");
        const hidden = hideDetail.mock.calls.length;
        press(15);
        press(null);
        expect(hideDetail.mock.calls.length).toBe(hidden + 2);
        // The place before the first character of an attribute is outside it, the last one inside.
        press(7);
        expect(hideDetail.mock.calls.length).toBe(hidden + 3);
        expect(shown).toHaveLength(2);
        press(5);
        expect(shown[2].attribute.name).toBe("one");
        props().onKeyDown();
        expect(hideDetail.mock.calls.length).toBe(hidden + 4);

        // An unfinished text leaves the popup as it is.
        const log = vi.spyOn(console, "log").mockReturnValue(undefined);
        await type("<p>two</p>");
        press(1, "two");
        expect(shown).toHaveLength(3);
        expect(hideDetail.mock.calls.length).toBe(hidden + 4);
        expect(log).toHaveBeenCalledOnce();
    });

    it("draws the attributes again when something else changed them", async () => {
        const note = buildNote({ title: "N", "#label": "old" });
        const { component } = await renderEditor(note);
        const [ attribute ] = note.getOwnedAttributes();
        attribute.value = "new";
        const reload = async (componentId: string, noteId = note.noteId) => {
            const row = {
                attributeId: attribute.attributeId, noteId, type: "label" as const,
                name: "label", value: "new"
            };
            const loadResults = new LoadResults([
                { entityName: "attributes", entityId: attribute.attributeId, entity: row }
            ] as unknown as ConstructorParameters<typeof LoadResults>[0]);
            loadResults.addAttribute(attribute.attributeId, componentId);
            await act(async () => {
                await component.handleEvent("entitiesReloaded", { loadResults });
            });
        };

        await reload(COMPONENT_ID);
        await reload("other-component", buildNote({ title: "Elsewhere" }).noteId);
        expect(editor.text).toContain("#label=old");
        await reload("other-component");
        await vi.waitFor(() => expect(editor.text).toContain("#label=new"));
    });

    it("lets its host focus it and replace what it shows", async () => {
        const api = createRef<AttributeEditorImperativeHandlers>();
        const { container } = await renderEditor(buildNote({ title: "N", "#own": "" }), { api });
        editor.focus.mockClear();
        api.current?.focus();
        expect(editor.focus).toHaveBeenCalledOnce();

        const other = buildNote({ title: "Other", "#shown": "" }).getOwnedAttributes();
        await act(async () => api.current?.renderOwnedAttributes(other));
        expect(editor.text).toContain("#shown");
        expect(container.querySelector(".save-attributes-button")).not.toBeNull();
        await act(async () => api.current?.refresh());
        await vi.waitFor(() => expect(editor.text).toContain("#own"));
    });

    it("completes the names after their marker, and titles the relation targets", async () => {
        const target = buildNote({ title: "Target note" });
        await renderEditor(buildNote({ title: "N" }), { notePath: "root/parent" });
        const feeds = props().config.mention?.hostedFeeds ?? [];
        expect(feeds.map(({ marker }) => marker)).toEqual([ "#", "~", "@" ]);
        const [ label, relation, note ] = feeds.map(({ list }) =>
            list({} as Parameters<typeof list>[0]) as unknown as {
                source: (query: string) => Promise<string[]>;
                toMention: (name: string) => unknown;
                preselect: boolean;
                getParentNotePath: () => string;
            });
        const get = vi.spyOn(server, "get").mockResolvedValue([ "author" ]);
        expect(await label.source("au")).toEqual([ "author" ]);
        await relation.source("te");
        expect(get.mock.calls.map(([ url ]) => url)).toEqual([
            "attribute-names/?type=label&query=au", "attribute-names/?type=relation&query=te"
        ]);
        expect(label.toMention("author")).toEqual({ id: "#author" });
        expect(relation.toMention("template")).toEqual({ id: "~template" });
        expect(note.getParentNotePath()).toBe("root/parent");
        expect(note.preselect).toBe(false);

        const element = document.createElement("a");
        const renderTitle = props().config.referenceLink?.renderTitle;
        await renderTitle?.(element, `#root/${target.noteId}`);
        expect(element.textContent).toBe("Target note");
        await renderTitle?.(element, "#");
        expect(element.textContent).toBe("[missing]");
    });

    function props() {
        return editor.props as EditorProps;
    }

    async function type(text: string) {
        editor.text = text;
        await act(async () => props().onChange(text));
    }

    async function pickFromMenu(container: Element, command: string) {
        const show = vi.spyOn(contextMenu, "show").mockResolvedValue(undefined);
        await act(async () => container
            .querySelector<HTMLElement>(".add-new-attribute-button")?.click());
        const menu = show.mock.lastCall?.[0];
        const item = menu?.items.find((entry) => "command" in entry && entry.command === command);
        if (!menu || !item) throw new Error(`The menu has no ${command}.`);
        await act(async () => menu
            .selectMenuItemHandler(item as MenuCommandItem<unknown>, new MouseEvent("click")));
    }

    async function renderEditor(
        note: FNote, overrides: Partial<ComponentProps<typeof AttributeEditor>> = {}
    ) {
        const component = new Component();
        editor.text = "";
        const container = renderInto(
            <ParentComponent.Provider value={component}>
                <AttributeEditor
                    api={createRef<AttributeEditorImperativeHandlers>()}
                    note={note}
                    componentId={COMPONENT_ID}
                    {...overrides}
                />
            </ParentComponent.Provider>
        );
        // The editor is loaded on demand, and the attributes are drawn after it is there.
        await vi.waitFor(() => expect(container.querySelector(".editor-stub")).not.toBeNull());
        await vi.waitFor(() => expect(editor.text).toContain("<p>"));
        return { component, container };
    }
});
