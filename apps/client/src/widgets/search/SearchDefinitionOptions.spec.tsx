import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import Component from "../../components/component";
import FNote from "../../entities/fnote";
import attributes from "../../services/attributes";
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

beforeEach(() => {
    vi.useFakeTimers();
    editorProps = undefined;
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
});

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
