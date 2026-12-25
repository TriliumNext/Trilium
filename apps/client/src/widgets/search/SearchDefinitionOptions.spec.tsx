import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import Component from "../../components/component";
import FNote from "../../entities/fnote";
import attributes from "../../services/attributes";
import server from "../../services/server";
import { buildNote } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import { Card } from "../react/Card";
import { ParentComponent } from "../react/react_utils";
import { SEARCH_OPTIONS } from "./SearchDefinitionOptions";

// Echoes the key, so a spec can tell which string a title shows.
vi.mock("../../services/i18n", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../services/i18n")>()),
    t: (key: string) => key
}));

// Stands in for the CodeMirror editor, which loads on demand and is covered by its own spec.
interface EditorProps {
    noteId: string;
    currentValue: string;
    editorRef?: { current: unknown };
    onChange(value: string): void;
}
let editorProps: EditorProps | undefined;
const blurEditor = vi.fn();
vi.mock("./SearchStringEditor", () => ({
    default: (props: EditorProps) => {
        editorProps = props;
        if (props.editorRef) {
            props.editorRef.current = { contentDOM: { blur: blurEditor } };
        }
        return <input />;
    }
}));

interface AutocompleteProps {
    noteId?: string;
    placeholder?: string;
    noteIdChanged(noteId: string | null): void;
}
let autocompleteProps: AutocompleteProps | undefined;
vi.mock("../react/NoteAutocomplete", () => ({
    default: (props: AutocompleteProps) => {
        autocompleteProps = props;
        return <input />;
    }
}));

beforeEach(() => {
    vi.useFakeTimers();
    editorProps = undefined;
    autocompleteProps = undefined;
    blurEditor.mockClear();
    vi.spyOn(attributes, "setLabel").mockResolvedValue(undefined);
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe("the search string option", () => {
    it("saves a change still pending at a note switch against the note it was typed into", () => {
        const container = renderOption(noteWith("search1", "#book"));

        act(() => editorProps?.onChange("#book #year"));
        // The switch lands inside the debounce interval, so the change has not been written yet.
        expect(attributes.setLabel).not.toHaveBeenCalled();

        renderOption(noteWith("search2", "#author"), container);
        act(() => void vi.advanceTimersByTime(5000));

        expect(attributes.setLabel).toHaveBeenCalledTimes(1);
        expect(attributes.setLabel).toHaveBeenCalledWith("search1", "searchString", "#book #year");
        // The editor is handed the note now displayed, so what it shows is that note's query.
        expect(editorProps?.noteId).toBe("search2");
        expect(editorProps?.currentValue).toBe("#author");
    });

    it("writes a change made after the switch to the note now displayed", () => {
        const container = renderOption(noteWith("search1", "#book"));

        renderOption(noteWith("search2", "#author"), container);
        act(() => editorProps?.onChange("#author = tolkien"));
        act(() => void vi.advanceTimersByTime(5000));

        expect(attributes.setLabel).toHaveBeenCalledTimes(1);
        expect(attributes.setLabel).toHaveBeenCalledWith("search2", "searchString", "#author = tolkien");
    });

    it("drops a pending change and gives up focus before a link replaces its query", async () => {
        const host = new Component();
        renderOption(noteWith("_linkSearch", "#old"), undefined, undefined, host);
        act(() => editorProps?.onChange("#old typed"));

        await act(async () => {
            await host.handleEvent("beforeSearchStringReplace", { noteId: "other" });
        });
        expect(blurEditor).not.toHaveBeenCalled();

        await act(async () => {
            await host.handleEvent("beforeSearchStringReplace", { noteId: "_linkSearch" });
        });
        expect(blurEditor).toHaveBeenCalledOnce();
        act(() => void vi.advanceTimersByTime(5000));
        expect(attributes.setLabel).not.toHaveBeenCalled();
    });

    it("shows the error the search ran into as a titled caution card", () => {
        const container = renderOption(noteWith("search1", "note.content > 3"), undefined, {
            message: "Note content can be searched only with operators"
        });

        const card = container.querySelector(".admonition");
        expect(card?.classList.contains("extended-admonition")).toBe(true);
        expect(card?.classList.contains("caution")).toBe(true);
        expect(card?.querySelector(".admonition-title")?.textContent).toBe("search_string.error_title");
        expect(card?.querySelector(".admonition-body")?.textContent)
            .toBe("Note content can be searched only with operators");
    });

    it("renames only a search that still has its automatic title", async () => {
        const put = vi.spyOn(server, "put").mockResolvedValue(undefined);
        const typeInto = async (title: string, text: string) => {
            renderOption({ ...noteWith("search1", ""), title } as unknown as FNote);
            act(() => editorProps?.onChange(text));
            await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
        };

        await typeInto("My search", "#book");
        expect(attributes.setLabel).toHaveBeenCalledOnce();
        expect(put).not.toHaveBeenCalled();

        await typeInto("search_string.search_prefix old", "#book");
        expect(put).toHaveBeenLastCalledWith(
            "notes/search1/title", { title: "search_string.search_prefix #book" });
        await typeInto("search_string.search_prefix old", "x".repeat(31));
        expect(put).toHaveBeenLastCalledWith(
            "notes/search1/title", { title: `search_string.search_prefix ${"x".repeat(30)}…` });
    });
});

describe("the other search options", () => {
    it.each([ "searchScript", "ancestor" ])("points %s at a note, or at the root", (name) => {
        const setAttribute = vi.spyOn(attributes, "setAttribute").mockResolvedValue(undefined);
        const atRoot = buildNote({ title: "Search", [`~${name}` as const]: "root" });
        renderNamedOption(name, atRoot);
        // The root is the default, which the field shows as empty.
        expect(autocompleteProps?.noteId).toBeUndefined();
        autocompleteProps?.noteIdChanged("target1");
        expect(setAttribute).toHaveBeenLastCalledWith(atRoot, "relation", name, "target1");
        autocompleteProps?.noteIdChanged(null);
        expect(setAttribute).toHaveBeenLastCalledWith(atRoot, "relation", name, "root");

        renderNamedOption(name, buildNote({ title: "Search", [`~${name}` as const]: "target1" }));
        expect(autocompleteProps?.noteId).toBe("target1");
    });

    it("limits the depth under the ancestor, and lifts the limit", () => {
        const removeLabel =
            vi.spyOn(attributes, "removeOwnedLabelByName").mockResolvedValue(true);
        const note = buildNote({ title: "Search", "~ancestor": "root", "#ancestorDepth": "eq1" });
        const [ depth ] = selectsOf(renderNamedOption("ancestor", note));
        const depths = [ ...depth.options ].map((option) => option.value);
        expect(depths.slice(0, 3)).toEqual([ "", "eq1", "eq2" ]);
        // Between the bounds, every depth can be asked for exactly, or as a minimum or maximum.
        expect(depths.filter((value) => value.startsWith("gt"))).toHaveLength(10);
        expect(depths.filter((value) => value.startsWith("lt"))).toHaveLength(8);
        expect(depth.options[1].selected).toBe(true);

        choose(depth, "lt3");
        expect(attributes.setLabel)
            .toHaveBeenCalledExactlyOnceWith(note.noteId, "ancestorDepth", "lt3");
        expect(removeLabel).not.toHaveBeenCalled();
        choose(depth, "");
        expect(removeLabel).toHaveBeenCalledExactlyOnceWith(note, "ancestorDepth");
    });

    it("stores the order and the limit", () => {
        const note = buildNote({ title: "Search", "#orderBy": "title", "#limit": "25" });
        const [ orderBy, direction ] = selectsOf(renderNamedOption("orderBy", note));
        const selected = (select: HTMLSelectElement) =>
            [ ...select.options ].find((option) => option.selected)?.value;
        expect([ selected(orderBy), selected(direction) ]).toEqual([ "title", "asc" ]);
        choose(orderBy, "dateCreated");
        expect(attributes.setLabel)
            .toHaveBeenLastCalledWith(note.noteId, "orderBy", "dateCreated");
        choose(direction, "desc");
        expect(attributes.setLabel)
            .toHaveBeenLastCalledWith(note.noteId, "orderDirection", "desc");

        const limit = renderNamedOption("limit", note).querySelector("input");
        expect(limit?.value).toBe("25");
        act(() => {
            if (limit) limit.value = "50";
            limit?.dispatchEvent(new Event("input", { bubbles: true }));
        });
        expect(attributes.setLabel).toHaveBeenLastCalledWith(note.noteId, "limit", "50");
        const unlimited = renderNamedOption("limit", buildNote({ title: "Search" }));
        expect(unlimited.querySelector("input")?.value).toBe("10");
    });

    it("removes an option along with the attributes that belong to it", async () => {
        const remove = vi.spyOn(server, "remove").mockResolvedValue(undefined);
        const note = buildNote({
            title: "Search", "#orderBy": "title", "#orderDirection": "desc", "#limit": "25",
            "#debug": ""
        });
        const urlsOf = (...names: string[]) => note.getOwnedAttributes()
            .filter((attr) => names.includes(attr.name))
            .map((attr) => [ `notes/${note.noteId}/attributes/${attr.attributeId}` ]);
        const removeOption = async (name: string) => {
            remove.mockClear();
            const container = renderNamedOption(name, note);
            await act(async () => {
                container.querySelector<HTMLElement>(".search-option-del")?.click();
            });
        };

        await removeOption("orderBy");
        expect(remove.mock.calls).toHaveLength(2);
        expect(remove.mock.calls).toEqual(
            expect.arrayContaining(urlsOf("orderBy", "orderDirection")));
        await removeOption("debug");
        expect(remove.mock.calls).toEqual(urlsOf("debug"));
        expect(remove.mock.calls).toHaveLength(1);
    });
});

function selectsOf(container: HTMLElement) {
    return [ ...container.querySelectorAll("select") ];
}

function choose(select: HTMLSelectElement, value: string) {
    act(() => {
        select.value = value;
        select.dispatchEvent(new Event("change", { bubbles: true }));
    });
}

function renderNamedOption(name: string, note: FNote) {
    const option = SEARCH_OPTIONS.find(({ attributeName }) => attributeName === name);
    if (!option) {
        throw new Error(`SEARCH_OPTIONS has no ${name}.`);
    }
    const { component: Option, ...props } = option;
    let container: HTMLDivElement | undefined;
    act(() => {
        container = renderInto(
            <ParentComponent.Provider value={new Component()}>
                <Card>
                    <Option
                        {...props} note={note} refreshResults={() => {}}
                        flushRef={{ current: null }}
                    />
                </Card>
            </ParentComponent.Provider>
        );
    });
    if (!container) {
        throw new Error("The option did not render.");
    }
    return container;
}

function noteWith(noteId: string, searchString: string) {
    return {
        noteId,
        title: noteId,
        getLabelValue: (name: string) => (name === "searchString" ? searchString : null),
        getAttribute: () => undefined,
        getAttributes: () => []
    } as unknown as FNote;
}

function renderOption(
    note: FNote, container?: HTMLDivElement, error?: { message: string }, host = new Component()
) {
    const option = SEARCH_OPTIONS.find(({ attributeName }) => attributeName === "searchString");
    if (!option) {
        throw new Error("The search string option is missing from SEARCH_OPTIONS.");
    }

    const Option = option.component;
    const vnode = (
        <ParentComponent.Provider value={host}>
            <Card>
                <Option
                    note={note}
                    refreshResults={() => {}}
                    flushRef={{ current: null }}
                    error={error}
                    attributeName="searchString"
                    attributeType="label"
                />
            </Card>
        </ParentComponent.Provider>
    );

    if (container) {
        act(() => render(vnode, container));
        return container;
    }

    let rendered: HTMLDivElement | undefined;
    act(() => {
        rendered = renderInto(vnode);
    });

    if (!rendered) {
        throw new Error("The option did not render.");
    }

    return rendered;
}
