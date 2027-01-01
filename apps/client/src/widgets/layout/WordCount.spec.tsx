import type { TextStatistics } from "@triliumnext/commons/src/lib/text_statistics";
import { act } from "preact/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";

import NoteContext from "../../components/note_context";
import type { TextCounters } from "../../services/text_counter";
import { renderInto } from "../../test/render";

const mocks = vi.hoisted(() => ({ unit: "words", setUnit: vi.fn() }));
vi.mock("../../services/i18n", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../services/i18n")>()),
    t: (key: string, values?: { count: number; number: string }) =>
        (values ? `${key} ${values.count} ${values.number}` : key)
}));
vi.mock("../react/hooks/options", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../react/hooks/options")>()),
    useTriliumOption: () => [ mocks.unit, mocks.setUnit ]
}));
vi.mock("../react/hooks/tooltip", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../react/hooks/tooltip")>()),
    useStaticTooltip: (ref: { current: HTMLElement | null }, config: { title: string }) => {
        if (ref.current) ref.current.title = config.title;
    }
}));

import WordCount from "./WordCount";

describe("WordCount", () => {
    let report: Record<keyof TextCounters, (statistics: TextStatistics) => void>;

    beforeEach(() => {
        mocks.unit = "words";
        mocks.setUnit.mockClear();
    });

    it("shows the words of the note, or of the selection while it has text", () => {
        const { getText } = show();
        expect(getText()).toBe("");
        act(() => report.text(count(1234, 7000)));
        expect(getText()).toBe(`word_count.words 1234 ${(1234).toLocaleString()}`);
        act(() => report.selection(count(2, 11)));
        expect(getText()).toBe("word_count.selected_words 2 2");
        // Selected spaces are characters without a word, and a selected image is neither.
        act(() => report.selection(count(0, 1)));
        expect(getText()).toBe("word_count.selected_words 0 0");
        act(() => report.selection(count(0, 0)));
        expect(getText()).toBe(`word_count.words 1234 ${(1234).toLocaleString()}`);
    });

    it("switches between words and characters by a click, which leaves the focus alone", () => {
        for (const [ unit, other, title ] of [
            [ "words", "characters", "word_count.show_characters" ],
            [ "characters", "words", "word_count.show_words" ]
        ]) {
            mocks.unit = unit;
            const { container, getText } = show();
            act(() => report.text(count(2, 11)));
            act(() => report.selection(count(1, 4)));
            expect(getText()).toBe(`word_count.selected_${unit} ${unit === "words" ? "1 1" : "4 4"}`);
            act(() => report.selection(count(0, 0)));
            expect(getText()).toBe(`word_count.${unit} ${unit === "words" ? "2 2" : "11 11"}`);

            const button = container.querySelector("button") as HTMLElement;
            expect(button.title).toBe(title);
            const press = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
            button.dispatchEvent(press);
            expect(press.defaultPrevented).toBe(true);
            act(() => button.click());
            expect(mocks.setUnit).toHaveBeenLastCalledWith(other);
        }
    });

    function show() {
        const counter = (key: keyof TextCounters) => ({
            watch(listener: (statistics: TextStatistics) => void) {
                report = { ...report, [key]: listener };
                return () => {};
            },
            refresh() {}
        });
        const noteContext = new NoteContext("ntx");
        noteContext.setContextData("textCounters", {
            text: counter("text"), selection: counter("selection")
        } as unknown as TextCounters);
        let container = document.body;
        act(() => { container = renderInto(<WordCount noteContext={noteContext} />); });
        return { container, getText: () => container.textContent };
    }

    function count(words: number, characters: number): TextStatistics {
        return { words, characters, charactersWithoutSpaces: characters };
    }
});
