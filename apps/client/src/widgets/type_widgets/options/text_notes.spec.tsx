import type { EditorConfig } from "@triliumnext/codemirror";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    stored: {} as Record<string, string | boolean>,
    saved: [] as [ string, string | boolean ][],
    colorScheme: "light" as "light" | "dark",
    /** What the sample of code blocks was last set to, by setting. */
    sample: {} as Record<string, unknown>,
    sampleText: "",
    samplePhrases: undefined as EditorConfig["phrases"],
    /** The editors of samples that are not destroyed. */
    openSamples: new Set<object>(),
    showVimModeNotice: vi.fn()
}));

vi.mock("../../../services/i18n", () => ({ t: (key: string) => key }));

// Happy-dom has no layout for the real editor, which the sample of code blocks creates.
vi.mock("@triliumnext/codemirror", () => ({
    default: class {
        constructor({ phrases }: EditorConfig) {
            mocks.openSamples.add(this);
            mocks.samplePhrases = phrases;
        }
        destroy() { mocks.openSamples.delete(this); }
        setText(text: string) { mocks.sampleText = text; }
        setMimeType() {}
        setLineWrapping(isWrapped: boolean) { mocks.sample.isWrapped = isWrapped; }
        setLineNumbers(isShown: boolean) { mocks.sample.hasLineNumbers = isShown; }
        setIndentSize(size: number) { mocks.sample.tabWidth = size; }
        setTheme({ id }: { id: string }) { mocks.sample.theme = id; }
    },
    ColorThemes: [
        { id: "one-light", name: "One Light", variant: "light" },
        { id: "one-dark", name: "One Dark", variant: "dark" }
    ],
    getThemeById: (id: string) => ({ id })
}));

vi.mock("../../react/hooks/options", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../react/hooks/options")>()),
    useColorScheme: () => mocks.colorScheme,
    useTriliumOption: (name: string) => [
        String(mocks.stored[name] ?? ""),
        (value: string) => void mocks.saved.push([ name, value ])
    ],
    useTriliumOptionBool: (name: string) => [
        mocks.stored[name] === true,
        (value: boolean) => void mocks.saved.push([ name, value ])
    ],
    useTriliumOptionJson: () => [ [], vi.fn() ]
}));

vi.mock("./components/OptionsPageHeader", () => ({ default: () => <div className="header-stub" /> }));
vi.mock("../text/vim_mode", () => ({ showVimModeNotice: mocks.showVimModeNotice }));

import { preloadDropdownPopups } from "../../react/Dropdown";
import TextNoteSettings from "./text_notes";

beforeAll(() => preloadDropdownPopups());

let host: HTMLElement;

beforeEach(() => {
    mocks.stored = { textNoteEditorType: "ckeditor-classic", codeBlockTabWidth: "4" };
    mocks.saved = [];
    mocks.colorScheme = "light";
    mocks.sample = {};
    mocks.sampleText = "";
    mocks.openSamples = new Set();
    host = document.body.appendChild(document.createElement("div"));
});

afterEach(() => {
    render(null, host);
    document.body.innerHTML = "";
});

function open() {
    act(() => {
        render(null, host);
        render(<TextNoteSettings />, host);
    });
}

const cardHeadings = () =>
    [ ...host.querySelectorAll(".tn-card-heading") ].map((heading) => heading.firstChild?.textContent);
const optionLabels = () =>
    [ ...host.querySelectorAll(".tn-card-option-label") ].map((label) => label.firstChild?.textContent);
const toggle = (name: string) => host.querySelector<HTMLInputElement>(`input.switch-toggle[id^='${name}-']`);
const select = (name: string) => host.querySelector<HTMLSelectElement>(`select[id^='${name}-']`);

describe("the page's shape", () => {
    it("opens on the illustrated toolbar choice, with the multi-line setting under its own heading", () => {
        open();

        expect(cardHeadings().slice(0, 2)).toEqual([
            "editing.editor_type.toolbar_style",
            "editing.editor_type.label"
        ]);
        // A pair of pictures, given a card that stands back behind them.
        expect(host.querySelector(".thumbnail-selector-option-card .radio-with-illustration")).not.toBeNull();
    });
});

describe("the formatting toolbar", () => {
    it("has nothing to wrap onto a second line while the toolbar follows the cursor", () => {
        open();
        expect(toggle("multiline-toolbar")?.disabled).toBe(false);

        mocks.stored = { ...mocks.stored, textNoteEditorType: "ckeditor-balloon" };
        open();
        expect(toggle("multiline-toolbar")?.disabled).toBe(true);
    });

    it("writes the chosen style back, from the picture that was pressed", () => {
        open();

        const [ floating ] = [ ...host.querySelectorAll<HTMLElement>(".radio-with-illustration .illustration") ];
        act(() => floating.click());

        expect(mocks.saved).toContainEqual([ "textNoteEditorType", "ckeditor-balloon" ]);
    });
});

describe("the editor features", () => {
    it("offers link retrieval and sticky headers after link previews, writing them back", () => {
        open();
        const labels = optionLabels();
        const linkPreviews = labels.indexOf("editorfeatures.auto_link_previews_enabled");
        expect(linkPreviews).not.toBe(-1);
        expect(labels.slice(linkPreviews + 1, linkPreviews + 4)).toStrictEqual([
            "editorfeatures.link_title_retrieval_enabled",
            "editorfeatures.link_details_retrieval_enabled",
            "editorfeatures.sticky_table_headers_enabled"
        ]);

        const switches = [
            "link-title-retrieval-enabled",
            "link-details-retrieval-enabled",
            "sticky-table-headers-enabled"
        ].map(toggle);
        expect(switches).not.toContain(null);
        for (const toggled of switches) {
            act(() => toggled?.click());
        }
        expect(mocks.saved).toEqual(expect.arrayContaining([
            [ "textNoteLinkTitleRetrievalEnabled", true ],
            [ "textNoteLinkDetailsRetrievalEnabled", true ],
            [ "textNoteStickyTableHeadersEnabled", true ]
        ]));
    });

    it("offers the highlights on the scrollbar after content hints, writing it back", () => {
        open();
        const labels = optionLabels();
        expect(labels[labels.indexOf("editorfeatures.content_hints_enabled") + 1])
            .toBe("editorfeatures.scroll_rail_highlights_enabled");
        act(() => toggle("scroll-rail-highlights-enabled")?.click());
        expect(mocks.saved).toEqual([ [ "textNoteScrollRailHighlightsEnabled", true ] ]);
    });

    it("offers the word count below Vim mode and its settings, writing it back", () => {
        const getOptionAbove = () => {
            open();
            const labels = optionLabels();
            return labels[labels.indexOf("editorfeatures.word_count_enabled") - 1];
        };
        expect(getOptionAbove()).toBe("vim_mode.option");
        act(() => toggle("word-count-enabled")?.click());
        expect(mocks.saved).toEqual([ [ "textNoteWordCountEnabled", true ] ]);

        mocks.stored = { ...mocks.stored, textNoteVimModeEnabled: true };
        expect(getOptionAbove()).toBe("vim_mode.startup_commands");
    });

    it("offers heading and anchor suggestions under note auto-completion while it is on", () => {
        open();
        expect(optionLabels()).toContain("editorfeatures.note_completion_enabled");
        expect(toggle("note-completion-link-targets-enabled")).toBeNull();

        mocks.stored = { ...mocks.stored, textNoteCompletionEnabled: true };
        open();
        const labels = optionLabels();
        expect(labels[labels.indexOf("editorfeatures.note_completion_enabled") + 1])
            .toBe("editorfeatures.note_completion_link_targets_enabled");
        const linkTargets = toggle("note-completion-link-targets-enabled");
        expect(linkTargets).not.toBeNull();
        act(() => linkTargets?.click());
        expect(mocks.saved).toEqual([ [ "textNoteCompletionLinkTargetsEnabled", true ] ]);
    });
});

describe("Vim mode", () => {
    it("explains Vim mode the first time it is turned on, and shows its settings while on", () => {
        open();
        expect(optionLabels()).toContain("vim_mode.option");
        expect(optionLabels()).not.toContain("vim_mode.insert_keys");
        act(() => toggle("vim-mode-enabled")?.click());
        expect(mocks.saved).toEqual([
            [ "textNoteVimModeEnabled", true ], [ "textNoteVimModeNoticeShown", true ]
        ]);
        expect(mocks.showVimModeNotice).toHaveBeenCalledTimes(1);

        mocks.stored = { ...mocks.stored, textNoteVimModeNoticeShown: true };
        mocks.saved = [];
        open();
        act(() => toggle("vim-mode-enabled")?.click());
        expect(mocks.saved).toEqual([ [ "textNoteVimModeEnabled", true ] ]);
        expect(mocks.showVimModeNotice).toHaveBeenCalledTimes(1);

        mocks.stored = {
            ...mocks.stored,
            textNoteVimModeEnabled: true,
            textNoteVimStartupCommands: "imap jk <Esc>"
        };
        mocks.saved = [];
        open();
        act(() => toggle("vim-hints-enabled")?.click());
        act(() => toggle("vim-insert-keys-enabled")?.click());
        const commands = host.querySelector<HTMLTextAreaElement>("textarea.vim-startup-commands");
        expect(commands?.value).toBe("imap jk <Esc>");
        act(() => {
            if (!commands) return;
            commands.value = "nmap Y y$";
            commands.dispatchEvent(new Event("focusout", { bubbles: true }));
        });
        expect(mocks.saved).toEqual([
            [ "vimModeHintsEnabled", true ], [ "textNoteVimInsertKeysEnabled", true ],
            [ "textNoteVimStartupCommands", "nmap Y y$" ]
        ]);
    });
});

describe("the code blocks", () => {
    it("ask for one theme when they do not follow the app, and for a pair when they do", () => {
        const describeSelects = () => [ "color-scheme", "light-theme", "dark-theme" ].map((name) =>
            [ ...select(name)?.options ?? [] ].map(({ text, selected }) =>
                `${text}${selected ? " (selected)" : ""}`));
        mocks.stored = {
            ...mocks.stored, codeBlockTheme: "default:one-dark",
            codeBlockThemeLight: "default:one-light", codeBlockThemeDark: "default:one-dark"
        };
        open();
        expect(optionLabels()).toContain("code_theme.color-scheme");
        expect(describeSelects()).toEqual([ [ "One Light", "One Dark (selected)" ], [], [] ]);
        act(() => {
            const theme = select("color-scheme");
            if (theme) theme.value = "default:one-light";
            theme?.dispatchEvent(new Event("change", { bubbles: true }));
        });
        expect(mocks.saved).toEqual([ [ "codeBlockTheme", "default:one-light" ] ]);

        mocks.stored = { ...mocks.stored, codeBlockThemeMatchesApp: true };
        open();
        expect(optionLabels()).not.toContain("code_theme.color-scheme");
        expect(optionLabels()).toEqual(expect.arrayContaining([ "code_theme.light_theme", "code_theme.dark_theme" ]));
        expect(describeSelects())
            .toEqual([ [], [ "One Light (selected)" ], [ "One Dark (selected)" ] ]);
    });

    it("write their lines to their own options, not to those of code notes", () => {
        open();
        const labels = optionLabels();
        const start = labels.indexOf("code_block.word_wrapping");
        expect(labels.slice(start, start + 3)).toEqual([
            "code_block.word_wrapping", "code-editor-options.line_numbers", "code_block.tab_width"
        ]);

        act(() => {
            toggle("code-block-word-wrap")?.click();
            toggle("code-block-line-numbers")?.click();
        });
        expect(mocks.saved).toEqual([
            [ "codeBlockWordWrap", true ], [ "codeBlockLineNumbers", true ]
        ]);
    });

    it("show a live sample of their settings, in the look of a code block", () => {
        mocks.stored = {
            ...mocks.stored, codeBlockThemeMatchesApp: true,
            codeBlockThemeLight: "default:one-light", codeBlockThemeDark: "default:one-dark",
            codeBlockWordWrap: true, codeBlockLineNumbers: true, codeBlockTabWidth: "2"
        };
        open();
        expect(host.querySelector(".code-theme-sample .code-block-sample")).not.toBeNull();
        expect(mocks.samplePhrases).toMatchObject({ "Fold line": "code_editor.fold_line" });
        expect(mocks.sample)
            .toEqual({ theme: "one-light", isWrapped: true, hasLineNumbers: true, tabWidth: 2 });

        mocks.colorScheme = "dark";
        mocks.stored = { ...mocks.stored, codeBlockWordWrap: false, codeBlockLineNumbers: false };
        open();
        expect(mocks.sample)
            .toEqual({ theme: "one-dark", isWrapped: false, hasLineNumbers: false, tabWidth: 2 });
    });

    it("show a sample whose tabs and comment keep their indentation at any tab width", () => {
        for (const tabWidth of [ "2", "4", "8" ]) {
            mocks.stored = { ...mocks.stored, codeBlockTabWidth: tabWidth };
            open();
            const lines = mocks.sampleText.split(/\r?\n/);
            expect(lines).toHaveLength(13);
            expect(lines[0]).toBe("const n = 10;");
            expect(lines.slice(3, 9).map((line) => line.slice(0, 3)))
                .toEqual([ "/**", " * ", " *", " * ", " */", "fun" ]);
            expect(lines.slice(9)).toEqual([
                "\tfor (let i = 0; i < times; i++) {",
                "\t\tconsole.log(\"Hello World!\");",
                "\t}",
                "}"
            ]);
        }
    });

    it("destroy the editor of their sample when the page closes", () => {
        open();
        expect(mocks.openSamples.size).toBe(1);

        act(() => render(null, host));
        expect(mocks.openSamples.size).toBe(0);
    });
});

describe("the automatic replacements", () => {
    it("offers the same set of quotation marks for both keys, which convention rather than the marks decides", () => {
        open();

        const [ doubleQuotes, singleQuotes ] = [ ...host.querySelectorAll<HTMLSelectElement>(".text-notes-replacements select") ];
        expect(doubleQuotes.querySelectorAll("option").length).toBe(singleQuotes.querySelectorAll("option").length);
        // "Based on the note's content language" and "Disabled", ahead of the mark pairs themselves.
        expect(doubleQuotes.querySelectorAll("option").length).toBeGreaterThan(2);
    });

    it("writes a chosen pair back to the key it was chosen for", () => {
        open();

        const [ doubleQuotes ] = [ ...host.querySelectorAll<HTMLSelectElement>(".text-notes-replacements select") ];
        act(() => {
            doubleQuotes.value = "off";
            doubleQuotes.dispatchEvent(new Event("change", { bubbles: true }));
        });

        expect(mocks.saved).toContainEqual([ "textNoteDoubleQuoteStyle", "off" ]);
    });

    it("leaves an Enter meant for the IME alone, taking the pair on the next Enter", async () => {
        open();
        const fields = [ ...host.querySelectorAll<HTMLInputElement>(".custom-replacement-entry input") ];
        expect(fields).toHaveLength(2);
        const typeInto = async (input: HTMLInputElement, value: string) => {
            await act(async () => {
                input.value = value;
                input.dispatchEvent(new Event("input", { bubbles: true }));
            });
        };
        await typeInto(fields[0], "서울");
        await typeInto(fields[1], "부산");
        const press = (input: HTMLInputElement, init: KeyboardEventInit = {}) => act(() => {
            input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, ...init }));
        });

        press(fields[0], { isComposing: true });
        expect(mocks.saved).toEqual([]);
        press(fields[1], { isComposing: true });
        expect(mocks.saved).toEqual([]);

        press(fields[1]);
        expect(mocks.saved).toEqual([
            [ "textNoteCustomReplacements", JSON.stringify([ { from: "서울", to: "부산" } ]) ]
        ]);
    });
});

describe("the heading style", () => {
    it("previews each choice as headings show with it, and writes the picked one", async () => {
        mocks.stored = { ...mocks.stored, headingStyle: "plain" };
        open();
        const buttons = host.querySelectorAll<HTMLElement>(".text-notes-editor .dropdown button");
        const button = [ ...buttons ]
            .find((entry) => entry.textContent?.includes("heading_style"));
        await act(async () => button?.click());

        const styleOf = (preview: Element | null | undefined) =>
            preview?.className.match(/heading-preview-(\w+)/)?.[1];
        const having = (selector: string) =>
            [ ...document.querySelectorAll(`.heading-preview ${selector}`) ]
                .map((mark) => styleOf(mark.closest(".heading-preview")));
        expect([ ...document.querySelectorAll(".heading-preview") ].map(styleOf))
            .toEqual([ "plain", "underline", "markdown" ]);
        expect(having(".heading-prefix")).toEqual([ "markdown" ]);
        expect(having(".heading-underline")).toEqual([ "underline" ]);

        const underline = document.querySelector(".heading-preview-underline")
            ?.closest<HTMLElement>(".dropdown-item");
        await act(async () => underline?.click());
        expect(mocks.saved).toEqual([ [ "headingStyle", "underline" ] ]);
    });
});
