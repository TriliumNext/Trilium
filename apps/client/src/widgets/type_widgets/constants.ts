import type { OptionNames } from "@triliumnext/commons";

/** What the options that name a code theme put before its ID. */
export const CODE_THEME_DEFAULT_PREFIX = "default:";

/** The options that code notes follow, as do code files, diagrams and embedded code notes. */
export const CODE_NOTE_OPTIONS = {
    theme: "codeNoteTheme",
    themeMatchesApp: "codeNoteThemeMatchesApp",
    lightTheme: "codeNoteThemeLight",
    darkTheme: "codeNoteThemeDark",
    wrapLines: "codeLineWrapEnabled",
    lineNumbers: "codeLineNumbersEnabled",
    tabWidth: "codeNoteTabWidth"
} as const satisfies Record<string, OptionNames>;

/** The options that the code blocks of text notes follow. */
export const CODE_BLOCK_OPTIONS = {
    theme: "codeBlockTheme",
    themeMatchesApp: "codeBlockThemeMatchesApp",
    lightTheme: "codeBlockThemeLight",
    darkTheme: "codeBlockThemeDark",
    wrapLines: "codeBlockWordWrap",
    lineNumbers: "codeBlockLineNumbers",
    tabWidth: "codeBlockTabWidth"
} as const satisfies Record<keyof typeof CODE_NOTE_OPTIONS, OptionNames>;

/** The names of the options that a view of code follows. */
export type CodeOptions = typeof CODE_NOTE_OPTIONS | typeof CODE_BLOCK_OPTIONS;
