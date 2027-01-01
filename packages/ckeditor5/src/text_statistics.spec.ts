import { SANITIZER_DEFAULT_ALLOWED_TAGS } from "@triliumnext/commons/src/lib/shared_constants.js";
import {
    LINKED_NOTE, TEXT_STATISTICS_FIXTURES
} from "@triliumnext/commons/src/lib/text_statistics_fixtures.js";
import {
    _setModelData as setModelData, _WIDGET_TYPE_AROUND_SELECTION_ATTRIBUTE as TYPE_AROUND_ATTRIBUTE,
    type ModelElement
} from "ckeditor5";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createTestEditor } from "../test/editor-kit.js";
import { HEADING_OPTIONS } from "../test/headings-kit.js";
import { createLinkEmbedHost } from "../test/link-embed-kit.js";
import { modelTable, selectCells } from "../test/table-kit.js";
import { COMMON_PLUGINS } from "./plugins.js";
import { getSelectionStatistics, getTextStatistics } from "./text_statistics.js";

const countBlockText = vi.hoisted(() => vi.fn());
vi.mock("@triliumnext/commons/src/lib/text_statistics.js", async (importOriginal) => {
    const original = await importOriginal<
        typeof import("@triliumnext/commons/src/lib/text_statistics.js")
    >();
    return {
        ...original, countBlockText: countBlockText.mockImplementation(original.countBlockText)
    };
});

const getLinkText = vi.fn((href: string, savedTitle: string) => (
    href === LINKED_NOTE.href ? LINKED_NOTE.title : savedTitle
));
let editor: Awaited<ReturnType<typeof createTestEditor>>;

beforeEach(async () => {
    editor = await createTestEditor(COMMON_PLUGINS, {
        heading: { options: HEADING_OPTIONS },
        // The app keeps what is in the HTML of a note, too.
        htmlSupport: {
            allow: SANITIZER_DEFAULT_ALLOWED_TAGS.filter((name) => name !== "div")
                .map((name) => ({ name, attributes: true, classes: true, styles: true }))
        },
        contentEmbed: {
            inlineLanguages: [ "mermaid" ], sanitizeHtml: (html: string) => html
        } as never,
        linkEmbed: createLinkEmbedHost() as never,
        math: { engine: () => {}, outputType: "span" }
    });
    countBlockText.mockClear();
});

describe("getTextStatistics", () => {
    it("counts each structure of a note, before and after it is saved", () => {
        for (const { name, html, counts } of TEXT_STATISTICS_FIXTURES) {
            editor.setData(html);
            expect(count(), name).toEqual(counts);
            editor.setData(editor.getData({ trim: "none" }));
            expect(count(), `${name}, saved`).toEqual(counts);
        }
    });

    it("counts only the blocks whose text changed since the last count", () => {
        editor.setData("<p>one</p><p>two words</p><ul><li>three</li></ul>");
        count();
        countBlockText.mockClear();

        const root = editor.model.document.getRoot();
        editor.model.change((writer) => {
            writer.insertText(" more", root?.getChild(0) as ModelElement, "end");
        });
        expect(count()[0]).toBe(5);
        expect(countBlockText.mock.calls).toEqual([ [ "one more" ] ]);

        // A block that changes and moves in one step is reported as inserted only.
        editor.model.change((writer) => {
            const block = root?.getChild(1) as ModelElement;
            writer.insertText("and ", block, 0);
            writer.move(writer.createRangeOn(block), writer.createPositionAt(root, 0));
        });
        expect(count()[0]).toBe(6);
        expect(countBlockText.mock.calls.slice(1)).toEqual([ [ "and two words" ] ]);

        // A renamed note changes the text of its links without a change of the block.
        editor.setData(`<p><a class="reference-link" href="#root/other">Old</a></p>`);
        expect(count()[0]).toBe(1);
        getLinkText.mockReturnValueOnce("New longer title");
        expect(count()[0]).toBe(3);
        expect(getLinkText).toHaveBeenLastCalledWith("#root/other", "Old");
    });

    it("counts a code block without a source, and a link without a title, as empty", () => {
        setModelData(editor.model, "<paragraph>text<reference href=\"#root/other\"></reference>"
            + "</paragraph><contentEmbed sourceLanguage=\"text-plain\"></contentEmbed>");
        expect(count()).toEqual([ 1, 4, 4 ]);
    });

    it("counts the name of a file while it uploads", () => {
        setModelData(editor.model, "<paragraph><reference href=\"\""
            + " uploadFileName=\"a report.pdf\"></reference></paragraph>");
        expect(count()).toEqual([ 2, 12, 11 ]);
    });

    function count() {
        return Object.values(getTextStatistics(editor, getLinkText));
    }
});

describe("getSelectionStatistics", () => {
    it("has the counts of the note while all of it is selected", () => {
        const { model } = editor;
        for (const { name, html, counts } of TEXT_STATISTICS_FIXTURES) {
            editor.setData(html);
            const root = model.document.getRoot() as ModelElement;
            model.change((writer) => writer.setSelection(root, "in"));
            expect(count(), name).toEqual(counts);
        }
    });

    it("counts the selected part of the text, and nothing for a caret", () => {
        const link = `<reference href="${LINKED_NOTE.href}" storedTitle="Old"></reference>`;
        const cases = [
            [ "<paragraph>one[] two</paragraph>", [ 0, 0, 0 ] ],
            [ "<paragraph>one t[w]o</paragraph>", [ 1, 1, 1 ] ],
            [ "<paragraph>one[ ]two</paragraph>", [ 0, 1, 0 ] ],
            [ "<paragraph>one[ two]</paragraph>", [ 1, 4, 3 ] ],
            [ "<paragraph>on[e two</paragraph><blockQuote><paragraph>three</paragraph></blockQuote>"
                + "<paragraph>fo]ur</paragraph>", [ 4, 12, 11 ] ],
            [ "<paragraph>one[<softBreak></softBreak>]two</paragraph>", [ 0, 0, 0 ] ],
            [ `<paragraph>see[ ${link}]</paragraph>`, [ 3, 18, 15 ] ]
        ] as const;
        for (const [ data, counts ] of cases) {
            setModelData(editor.model, data);
            expect(count(), data).toEqual(counts);
        }
    });

    it("counts only the selected cells of a table", () => {
        setModelData(editor.model, modelTable([ [ "one", "two three" ], [ "four", "five" ] ]));
        selectCells(editor, [ 0, 1 ], [ 1, 1 ]);
        expect(count()).toEqual([ 3, 13, 12 ]);
    });

    it("counts a selected block, but not the one that the caret is beside", () => {
        setModelData(editor.model, `[${modelTable([ [ "one two" ] ])}]`);
        expect(count()).toEqual([ 2, 7, 6 ]);
        editor.model.change((writer) => {
            writer.setSelectionAttribute(TYPE_AROUND_ATTRIBUTE, "before");
        });
        expect(count()).toEqual([ 0, 0, 0 ]);
    });

    it("counts nothing until the user selects, although a block at the start is selected", () => {
        editor.setData("<table><tbody><tr><td>one two</td></tr></tbody></table><p>three</p>");
        const { selection } = editor.model.document;
        const table = selection.getSelectedElement();
        expect(table?.name).toBe("table");
        expect(count()).toEqual([ 0, 0, 0 ]);

        editor.model.change((writer) => writer.setSelection(table, "on"));
        expect(count()).toEqual([ 2, 7, 6 ]);
    });

    it("counts the selected part of a code block, and the block whole in the note", () => {
        setModelData(editor.model, "<paragraph>a [b</paragraph><contentEmbed source=\"one two\""
            + " sourceLanguage=\"text-plain\"></contentEmbed>]");
        expect(count()).toEqual([ 3, 8, 7 ]);
        vi.spyOn(editor.plugins.get("CodeBlockSelection"), "getPart")
            .mockReturnValue({ from: 0, to: 4 });
        expect(count()).toEqual([ 2, 5, 4 ]);
        expect(getTextStatistics(editor, getLinkText).words).toBe(4);
    });

    function count() {
        return Object.values(getSelectionStatistics(editor, getLinkText));
    }
});
