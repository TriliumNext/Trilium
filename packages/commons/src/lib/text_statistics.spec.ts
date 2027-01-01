import { describe, expect, it } from "vitest";

import { addStatistics, countBlockText, countSelectedText, countText } from "./text_statistics.js";
import { TEXT_STATISTICS_FIXTURES } from "./text_statistics_fixtures.js";

/** What LibreOffice Writer 26.8 counts in each text. */
const TEXTS: [ text: string, words: number, characters: number, withoutSpaces: number ][] = [
    // Words end at spaces of any kind and at dashes, and nowhere else.
    [ "", 0, 0, 0 ],
    [ "  one  two ", 2, 11, 6 ],
    [ "one\ttwo\u00A0three\u202Ffour", 4, 18, 15 ],
    [ "word\u2014word", 2, 9, 9 ],
    [ "word \u2013 word", 2, 11, 9 ],
    [ "well-known and/or don't john@example.com 1,000.5", 5, 48, 44 ],
    [ "a - b", 3, 5, 3 ],
    [ "a \u200B b", 2, 5, 2 ],
    [ "\u200B", 0, 1, 0 ],
    [ "col\u00B7legi", 1, 8, 8 ],
    // Each Chinese or Japanese character is a word, and so is its punctuation.
    [ "你好，世界。", 6, 6, 6 ],
    [ "你好\u200B", 2, 3, 2 ],
    [ "我有iPhone手机", 5, 10, 10 ],
    [ "コーヒー、ｶﾀｶﾅ", 9, 9, 9 ],
    [ "\u{20BB7}野家", 3, 3, 3 ],
    // Korean has spaces between its words, as other languages have.
    [ "안녕하세요 세계", 2, 8, 7 ],
    [ "नमस्ते दुनिया", 2, 7, 6 ],
    [ "مرحبا، بالعالم", 2, 14, 13 ],
    [ "می\u200Cخواهم بروم", 2, 12, 11 ],
    [ "שלום עולם", 2, 9, 8 ],
    // A character is what the reader sees as one.
    [ "Cafe\u0301 \u{1F468}\u200D\u{1F469}\u200D\u{1F467} \u{1F1F7}\u{1F1F4}", 3, 8, 6 ],
    [ "\u0627\u06DD\u0661 \u0600\u0661", 2, 4, 3 ],
    // Line breaks separate words and are no characters.
    [ "one\r\ntwo\n\nthree", 3, 11, 11 ],
    // The halves of a flag, and a letter and its accent, join only within a line.
    [ "a\n\u{1F1F7}\n\u{1F1F4}", 3, 3, 3 ],
    [ "e\n\u0301", 2, 2, 2 ]
];

/** Texts that look the same. LibreOffice counts the mark or invisible character as a word. */
const SAME_WORDS: [ text: string, same: string ][] = [
    // Kana with their voicing marks apart, also those that have no composed form.
    [ "\u304C", "\u304B\u3099" ],
    [ "ごはんとパン", "ごはんとパン".normalize("NFD") ],
    [ "か は", "か\u309A は\u3099" ],
    // Variation selectors, which choose the form of a character, and emoji of Japanese signs.
    [ "葛城abc", "葛\u{E0100}城\uFE00abc" ],
    [ "\u3030", "\u3030\uFE0F" ],
    [ "漢字", "漢\uFE00\u0301\u20DD字" ],
    // Invisible characters: joiners, a Korean filler, direction marks and the byte order mark.
    [ "你好", "你\u200D好\u2060" ],
    [ "one word", "one \u3164 word" ],
    [ "one word", "\uFEFFone \u200Ew\uFEFFord \u200F" ]
];

describe("countText", () => {
    it.each(TEXTS)("counts %j", (text, words, characters, charactersWithoutSpaces) => {
        expect(countText(text)).toEqual({ words, characters, charactersWithoutSpaces });
    });

    it("counts the same for each form of a text in Unicode", () => {
        for (const [ text, words, characters, charactersWithoutSpaces ] of TEXTS) {
            const counts = { words, characters, charactersWithoutSpaces };
            expect(countText(text.normalize("NFD")), text).toEqual(counts);
            expect(countText(text.normalize("NFC")), text).toEqual(counts);
        }
    });

    it.each(SAME_WORDS)("counts as many words in %j as in %j", (text, same) => {
        expect(countText(same).words).toBe(countText(text).words);
    });

    it("adds up to the same counts from the lines of a text", () => {
        const text = TEXTS.map(([ line ]) => line).join("\n");
        expect(addStatistics(text.split("\n").map(countText))).toEqual(countText(text));
        expect(addStatistics([])).toEqual(countText(""));
    });

    it("finds each character that can join others", () => {
        const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
        // Each character beside a letter, two Hangul syllables and a consonant of Hindi.
        const text = Array.from({ length: 0xD800 }, (_, i) => String.fromCharCode(i))
            .concat(Array.from({ length: 0x2000 }, (_, i) => String.fromCharCode(0xE000 + i)))
            .filter((character) => character !== "\r" && character !== "\n")
            .map((character) => `a${character}\uAC00${character}\uAC01${character}\u0915`)
            .join("");
        expect(countText(text).characters).toBe([ ...graphemes.segment(text) ].length);
    });

    it("counts a word of any length", () => {
        const word = "\u044F".repeat(12_000_000);
        expect(countText(`${word}\u{1F600}`)).toEqual({
            words: 1, characters: 12_000_001, charactersWithoutSpaces: 12_000_001
        });
    });
});

describe("countBlockText", () => {
    it("takes a line that is one space for an empty one", () => {
        expect(countBlockText("\u00A0")).toEqual(countText(""));
        expect(countBlockText(" \none\n\u00A0\n  \ntwo \n ")).toEqual(countText("one\n  \ntwo "));
    });
});

describe("countSelectedText", () => {
    it("takes one space for a part of a line, and for an empty line between others", () => {
        expect(countSelectedText(" ")).toEqual(countText(" "));
        expect(countSelectedText("one\n \ntwo")).toEqual(countText("one\n\ntwo"));
    });
});

it("has fixtures whose counts are possible", () => {
    for (const { name, counts: [ words, characters, withoutSpaces ] } of TEXT_STATISTICS_FIXTURES) {
        expect(words, name).toBeLessThanOrEqual(withoutSpaces);
        expect(withoutSpaces, name).toBeLessThanOrEqual(characters);
    }
});
