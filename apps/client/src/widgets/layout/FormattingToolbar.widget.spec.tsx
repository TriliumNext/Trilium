import { type ComponentChildren, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import appContext from "../../components/app_context";
import Component from "../../components/component";
import type NoteContext from "../../components/note_context";
import type { ViewMode } from "../../services/link";
import options from "../../services/options";
import { buildNote } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import { NoteContextContext, ParentComponent } from "../react/react_utils";
import FormattingToolbar, { FixedFormattingToolbar } from "./FormattingToolbar";

const { tabManager } = appContext;
let host: Component;
let contexts: Record<string, NoteContext>;
let activeId: string;

beforeEach(() => {
    options.set("textNoteEditorType", "ckeditor-classic");
    host = new Component();
    contexts = {};
    appContext.tabManager = {
        getActiveContext: () => contexts[activeId],
        getActiveContextNotePath: () => null
    } as unknown as typeof tabManager;
});

afterEach(() => {
    appContext.tabManager = tabManager;
    vi.restoreAllMocks();
});

function addContext(ntxId: string, {
    type = "text", viewMode = "default", isReadOnly = false
}: { type?: "text" | "code"; viewMode?: ViewMode; isReadOnly?: boolean } = {}) {
    const context = {
        ntxId,
        note: buildNote({ title: ntxId, type }),
        viewScope: { viewMode },
        isReadOnly: async () => isReadOnly,
        isReadOnlyIfKnown: () => isReadOnly,
        getMainContext: () => context,
        getSubContexts: () => [ context ]
    } as unknown as NoteContext;
    contexts[ntxId] = context;
    return context;
}

/** An editor whose toolbar is a `<div>` holding `name` on a button. */
function buildEditor(name: string) {
    const element = document.createElement("div");
    element.innerHTML = `<div class="ck-toolbar__items"><button>${name}</button></div>`;
    return { ui: { view: { toolbar: { element } } } };
}

async function mount(content: ComponentChildren) {
    let container = document.body;
    await act(async () => {
        container = renderInto(
            <ParentComponent.Provider value={host}>{content}</ParentComponent.Provider>);
    });
    await act(async () => {});
    return {
        container,
        toolbar: () => container.querySelector<HTMLElement>(".classic-toolbar-widget"),
        refreshEditor: (ntxId: string, name: string) => act(async () => {
            await host.handleEvent("textEditorRefreshed", {
                ntxId, editor: buildEditor(name) } as never);
        })
    };
}

/** Lets a chain of promises settle, without a timer. */
async function flushPromises() {
    for (let i = 0; i < 10; i++) await Promise.resolve();
}

describe("FormattingToolbar", () => {
    const toolbarOf = (context: NoteContext) => (
        <NoteContextContext.Provider value={context}>
            <FormattingToolbar />
        </NoteContextContext.Provider>
    );
    const mountFor = (context: NoteContext) => mount(toolbarOf(context));

    it("shows for an editable text note in its default view only", async () => {
        const isHidden = async (context: NoteContext) =>
            (await mountFor(context)).toolbar()?.classList.contains("hidden-ext");
        expect(await isHidden(addContext("editable"))).toBe(false);
        expect(await isHidden(addContext("readOnly", { isReadOnly: true }))).toBe(true);
        expect(await isHidden(addContext("code", { type: "code" }))).toBe(true);
        expect(await isHidden(addContext("source", { viewMode: "source" }))).toBe(true);

        options.set("textNoteEditorType", "ckeditor-balloon");
        expect((await mountFor(addContext("balloon"))).toolbar()).toBeNull();
    });

    it("ignores an answer for the previous note that arrives late", async () => {
        let answer = (_isReadOnly: boolean) => {};
        const slow = addContext("slow");
        slow.isReadOnly = () => new Promise((resolve) => { answer = resolve; });
        const { container, toolbar } = await mountFor(slow);
        const showNext = async (context: NoteContext) => {
            await act(async () => render(
                <ParentComponent.Provider value={host}>
                    {toolbarOf(context)}
                </ParentComponent.Provider>,
                container
            ));
            await act(async () => {});
        };
        await showNext(addContext("code", { type: "code" }));
        await act(async () => {
            answer(false);
            await flushPromises();
        });
        expect(toolbar()?.classList.contains("hidden-ext")).toBe(true);
        await showNext(addContext("next"));
        expect(toolbar()?.classList.contains("hidden-ext")).toBe(false);
    });

    it("holds the toolbar of the editor of its own note context", async () => {
        const { toolbar, refreshEditor } = await mountFor(addContext("own"));
        await refreshEditor("other", "Other");
        expect(toolbar()?.childElementCount).toBe(0);
        await refreshEditor("own", "Own");
        expect(toolbar()?.textContent).toBe("Own");
        await refreshEditor("own", "Rebuilt");
        expect(toolbar()?.textContent).toBe("Rebuilt");
    });
});

describe("FixedFormattingToolbar", () => {
    it("follows the active tab, and forgets the toolbar of a closed one", async () => {
        addContext("tabA");
        addContext("tabB");
        activeId = "tabA";
        const { toolbar, refreshEditor } = await mount(<FixedFormattingToolbar />);
        await refreshEditor("tabA", "A");
        await refreshEditor("tabB", "B");
        expect(toolbar()?.textContent).toBe("A");

        const activate = (ntxId: string) => act(async () => {
            activeId = ntxId;
            await host.handleEvent("activeContextChanged", {} as never);
        });
        await activate("tabB");
        expect(toolbar()?.textContent).toBe("B");
        await activate("tabA");
        expect(toolbar()?.textContent).toBe("A");

        await act(async () => {
            await host.handleEvent("noteContextRemoved", { ntxIds: [ "tabB" ] });
        });
        await activate("tabB");
        expect(toolbar()?.textContent).not.toBe("B");
    });

    it("moves the focus into the toolbar on the shortcut, and back to the text on the next",
        async () => {
        addContext("focusTab");
        activeId = "focusTab";
        const { toolbar, refreshEditor } = await mount(
            <><input className="text" /><FixedFormattingToolbar /></>);
        const text = toolbar()?.parentElement?.querySelector<HTMLElement>(".text");
        const press = () => act(async () => {
            await host.handleEvent("toggleRibbonTabClassicEditor", {} as never);
        });
        text?.focus();
        expect(document.activeElement).toBe(text);
        await press();
        expect(document.activeElement).toBe(text);

        await refreshEditor("focusTab", "Bold");
        await press();
        expect(document.activeElement).toBe(toolbar()?.querySelector("button"));
        await press();
        expect(document.activeElement).toBe(text);
    });

    it("hides once the note turns read-only, and shows again", async () => {
        const context = addContext("toggled");
        activeId = "toggled";
        const { toolbar } = await mount(<FixedFormattingToolbar />);
        expect(toolbar()?.classList.contains("hidden-ext")).toBe(false);
        for (const isReadOnly of [ true, false ]) {
            context.isReadOnly = async () => isReadOnly;
            await act(async () => {
                await host.handleEvent("readOnlyTemporarilyDisabled", { noteContext: context });
            });
            await vi.waitFor(() =>
                expect(toolbar()?.classList.contains("hidden-ext")).toBe(isReadOnly));
        }
    });

    it("keeps its state while the one of another split is being told, then takes that",
        async () => {
        const text = addContext("splitText");
        const code = addContext("splitCode", { type: "code" });
        text.getSubContexts = () => [ text, code ];
        code.getMainContext = () => text;
        activeId = "splitText";
        const { toolbar } = await mount(<FixedFormattingToolbar />);
        const state = () => [ "hidden-ext", "disabled" ]
            .filter((name) => toolbar()?.classList.contains(name));
        expect(state()).toEqual([]);

        // The state of a split depends on the other splits, which are asked once more.
        let answer = (_isReadOnly: boolean) => {};
        text.isReadOnly = () => new Promise((resolve) => { answer = resolve; });
        activeId = "splitCode";
        await act(async () => { await host.handleEvent("activeContextChanged", {} as never); });
        expect(state()).toEqual([]);
        await act(async () => {
            answer(false);
            await flushPromises();
        });
        expect(state()).toEqual([ "disabled" ]);
    });
});
