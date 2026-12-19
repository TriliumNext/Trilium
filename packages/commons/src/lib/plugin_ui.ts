/**
 * @module
 * What a plugin imports from `@triliumnext/plugin-sdk/ui`: the user interface runtime that Trilium
 * provides, so that a plugin does not bundle one of its own.
 *
 * The plugin build leaves this module out of the bundle and reads it from the sandboxed frame
 * that the plugin runs in. Every export is therefore plugin API: removing or changing one needs
 * a new `PLUGIN_API_VERSION`.
 *
 * The Preact exports are real. The members marked `declare` exist only in that frame, whose
 * script (`plugins/frame/plugin_frame.tsx` of the client) implements them and fails to compile
 * when one is missing or differs.
 *
 * Not re-exported from the commons index, which the backend loads and which must not import Preact.
 */

import type { ComponentType, FunctionComponent } from "preact";

import type { PluginOptionScope } from "./plugin_options.js";

export type { PluginOptionScope } from "./plugin_options.js";
export {
    cloneElement, type ComponentChildren, type ComponentType, createContext, createRef, Fragment, h,
    isValidElement, type JSX, type RefObject, render, toChildArray, type VNode
} from "preact";
export {
    useCallback, useContext, useEffect, useErrorBoundary, useId, useImperativeHandle, useLayoutEffect,
    useMemo, useReducer, useRef, useState
} from "preact/hooks";

/**
 * A component that displays a note. It takes no props and reads the note through {@link useNote}.
 *
 * It stays mounted when the user opens another note of the same MIME type, as Trilium's own
 * editors do, so state that belongs to one note must follow {@link useNote}.
 */
export type PluginNoteType = ComponentType;

/**
 * Draws a note for paper, as HTML. It is the default export of the script that the `print` of
 * a note type names in the manifest, and runs in a frame of its own that is as wide as the
 * paper, so it can measure what it draws in an element that it adds to the document. It must
 * not import the UI runtime.
 *
 * Trilium prints the HTML once it has removed from it all that could run or load something:
 * scripts, event handlers, `<style>` elements, forms, frames and every address but a `data:`
 * image and a reference to an element of the same HTML (`#id`). Inline SVG and `style`
 * attributes stay. Content that can be longer than a page is several elements, such as one
 * `<svg>` per line of music, each with `break-inside: avoid`, so that a page break falls
 * between two of them.
 *
 * @throws when the note cannot be drawn; the message is shown to the user and nothing is printed.
 */
export type PluginNotePrinter = (job: PluginPrintJob) => string | Promise<string>;

/** What a {@link PluginNotePrinter} draws. */
export interface PluginPrintJob {
    /** The content of the note. */
    content: string;
    /** The width of the paper between its margins, in CSS pixels, which the document is as wide as. */
    width: number;
}

/** What a script that the `print` of a note type names in the manifest exports. */
export interface PluginPrintModule {
    default: PluginNotePrinter;
}

/** What the entry script of a plugin exports. */
export interface PluginModule {
    /** The note types named in the manifest, by MIME type. */
    noteTypes?: Record<string, PluginNoteType>;
}

/**
 * What a script that the `highlight` of a note type names in the manifest exports. It runs in a
 * frame of its own, where it is given the source to color and nothing else, so it must not
 * import the UI runtime.
 */
export interface PluginHighlightModule {
    default: SyntaxTokenizer<any>;
}

/** What a note type component knows of the note that it displays, apart from its content. */
export interface PluginNote {
    noteId: string;
    title: string;
    /** The note type, which is `plugin`. */
    type: string;
    /** The MIME type, which names the note type of the plugin. */
    mime: string;
}

/**
 * The note that the calling note type component displays. The component renders again when the
 * user opens another note or changes the title.
 */
export declare function useNote(): PluginNote;

export interface ButtonProps {
    text: string;
    onClick(): void;
    /** Marks the button as the main action of the view. */
    primary?: boolean;
    disabled?: boolean;
}

/** A button in the style of Trilium. */
export declare const Button: FunctionComponent<ButtonProps>;

/**
 * Whether the theme of the app is light or dark at the moment. The component renders again when
 * the user changes the theme, and when the system changes it for a theme that follows the system.
 */
export declare function useColorScheme(): "light" | "dark";

/**
 * The colors of the theme of the app at the moment, each as a CSS color such as `rgb(36, 36, 36)`,
 * for a plugin that embeds another app and gives it the look of Trilium. A color can be
 * translucent, such as {@link selectedBackground}, which is meant to be drawn over a panel.
 */
export interface ThemeColors {
    /** The background of the content of a note. */
    background: string;
    /** The background of a panel or toolbar next to the content, such as the note tree. */
    panelBackground: string;
    /** The background of a dialog, a menu or another element that floats over the content. */
    popupBackground: string;
    /** The color of text. */
    text: string;
    /** The color of secondary text, such as a hint or a placeholder. */
    mutedText: string;
    /** The color of borders and separators. */
    border: string;
    /** The background of a button or an item of a list under the pointer. */
    hoverBackground: string;
    /** The text of a button or an item of a list under the pointer. */
    hoverText: string;
    /** The background of a button that is switched on, or of a selected item. */
    selectedBackground: string;
    /** The text of a button that is switched on, or of a selected item. */
    selectedText: string;
    /** The background of a text box. */
    fieldBackground: string;
    /** The text of a text box. */
    fieldText: string;
    /** The outline of the element that has the focus. */
    focusOutline: string;
}

/**
 * The colors of the theme of the app. The component renders again when they change, together
 * with {@link useColorScheme} when the theme switches between light and dark.
 */
export declare function useThemeColors(): ThemeColors;

/** A file of a font that the app loads itself, as {@link ThemeFont.faces} gives it. */
export interface ThemeFontFace {
    /** The family that the file is a face of, as {@link ThemeFont.family} names it. */
    family: string;
    /** The font file, such as a WOFF2 file. */
    data: Blob;
    /** The CSS descriptors of the face, where its `@font-face` rule gives them, such as `100 900` for `weight`. */
    style?: string;
    weight?: string;
    stretch?: string;
    unicodeRange?: string;
}

/** The font of the interface of the app, which the user can choose, as {@link useThemeFont} gives it. */
export interface ThemeFont {
    /** The families of the font, as a CSS `font-family` list. */
    family: string;
    /** The size of the text of the interface, such as `14px`. */
    size: string;
    /**
     * The files of the families of {@link family} that the app loads itself: the font of its theme
     * and a font that the user added. A family that is installed on the device has none. The
     * frame of the plugin registers them in its own document. A plugin that embeds another
     * document registers them there, as that document cannot load them:
     * `new FontFace(face.family, await face.data.arrayBuffer(), { weight: face.weight, … })`.
     */
    faces: ThemeFontFace[];
}

/**
 * The font of the interface of the app. The component renders again when the user chooses
 * another one, and once its files have loaded, which can be after the first render.
 */
export declare function useThemeFont(): ThemeFont;

/**
 * The language that Trilium displays, as a BCP 47 tag such as `de`, `zh-CN` or `pt-BR`. A change
 * of language reloads the app, so it does not change while a component is mounted.
 */
export declare function useLanguage(): string;

/** How a note type that draws its own editor loads the content of the note and saves it. */
export interface NoteContentEditor {
    /**
     * Shows `content` in the editor: the content of the note once it loads, then each version
     * that is saved elsewhere, such as by another device or a restored revision. Content that the
     * editor saved itself is not passed back.
     */
    onContentChange(content: string): void;
    /**
     * Reads what to save, some time after {@link NoteContentHandle.scheduleSave} and before the
     * note closes.
     *
     * @returns the content, or `undefined` when the editor has nothing to save yet.
     */
    getContent(): NoteContentToSave | undefined | Promise<NoteContentToSave | undefined>;
}

/** What {@link NoteContentEditor.getContent} saves. */
export interface NoteContentToSave {
    /** The content of the note. */
    content: string;
    /**
     * The picture of the note as SVG markup, which Trilium shows where the note is previewed:
     * note lists, tooltips, included notes and shared pages.
     */
    preview?: string;
}

/** What {@link useNoteContent} returns. */
export interface NoteContentHandle {
    /** Saves the content after a short delay, which a change made during it extends. */
    scheduleSave(): void;
    /**
     * Whether the note is read-only, by its `#readOnly` label. {@link scheduleSave} does nothing
     * then, and the editor should not accept changes.
     */
    readOnly: boolean;
}

/**
 * Loads the content of the note into an editor that the note type draws itself, and saves it
 * with the save indicator, the conflict handling and the save on leaving of Trilium's own editors.
 */
export declare function useNoteContent(editor: NoteContentEditor): NoteContentHandle;

/**
 * Shows the note as loading while `isLoading` is `true`, such as while an editor in a frame
 * starts: Trilium covers it with the spinner that it shows while the content of any note loads,
 * and offers to load the content again when that takes long. What the component draws stays
 * hidden, but keeps its size and keeps loading.
 */
export declare function useLoadingSpinner(isLoading: boolean): void;

/** A file that {@link downloadFile} saves to the device of the user. */
export interface DownloadedFile {
    /** The name of the file, such as `Diagram.png`. A path in it is reduced to its last part. */
    name: string;
    /** The MIME type of the file, such as `image/png`. */
    mime: string;
    /** The content of the file: a `Blob` for binary content, or text. */
    data: Blob | string;
}

/**
 * Saves a file to the device of the user, as the browser saves a download. A plugin cannot start
 * a download itself: its frame is sandboxed without that permission, so it hands the file to
 * Trilium. The plugin needs the `downloads` permission in its manifest.
 *
 * @throws when the manifest of the plugin does not ask for `downloads`, or the file is larger
 * than Trilium saves for a plugin.
 */
export declare function downloadFile(file: DownloadedFile): Promise<void>;

/** A document that {@link printDocument} prints, laid out on pages by the plugin. */
export interface PrintedDocument {
    /**
     * The HTML of each page, in order. Trilium prints it once it has removed from it all that
     * could run or load something, as for a {@link PluginNotePrinter}: `<style>` elements go,
     * `style` attributes and inline SVG stay.
     */
    pages: string[];
    /** The size of every page, in CSS pixels (96 to the inch). */
    pageSize: { width: number, height: number };
}

/**
 * Prints a document that the plugin laid out on pages, such as the print dialog of an editor
 * that it embeds lays out, through the print dialog of Trilium, which also exports it as PDF.
 * Each page fills a sheet of `pageSize` without margins; a printer whose paper differs gets each
 * page scaled to fit its paper.
 *
 * @returns once Trilium shows its print dialog.
 * @throws when the document has no page, or a page size that is not a positive number of pixels.
 */
export declare function printDocument(document: PrintedDocument): Promise<void>;

/** The picture that the note saved of itself, as {@link NoteContentToSave.preview} or `SvgSplitEditor` saves it. */
export interface NotePreview {
    /**
     * - `checking`: not known yet.
     * - `missing`: the note has no picture, as a note that was never edited.
     * - `saved`: the note has one, at {@link url}.
     */
    status: "checking" | "missing" | "saved";
    /** The address of the picture while it is saved. It changes each time the picture does. */
    url?: string;
}

/**
 * The picture that the note saved of itself, which a note type can show where it cannot run its
 * editor. The component renders again when the picture changes, such as by a save on another device.
 */
export declare function useNotePreview(): NotePreview;

export interface ImageViewerProps {
    /** The address of the image, such as {@link NotePreview.url}. */
    src: string;
    /** What the image shows, for assistive technology. */
    alt?: string;
}

/**
 * Shows an image fitted to its container, which the user can zoom and pan with the wheel, a
 * pinch, the keyboard or the zoom buttons over it. It is the viewer of image notes, and fills
 * its container.
 */
export declare const ImageViewer: FunctionComponent<ImageViewerProps>;

/** A resource that the manifest of the plugin declares, on this device. */
export interface PluginResource {
    /**
     * - `checking`: not known yet.
     * - `unsupported`: this app cannot download resources, as when it runs in a browser without a server.
     * - `missing`: not downloaded.
     * - `installed`: downloaded, and its files are at {@link url}.
     */
    status: "checking" | "unsupported" | "missing" | "installed";
    /**
     * The root of the archive while it is installed, ending in `/`. The file `a/b.js` of the
     * archive is at `url + "a/b.js"`, on the origin of the app.
     */
    url?: string;
    /** The size of the download, in bytes, or 0 for a resource that comes in the plugin package. */
    size: number;
    /**
     * Asks the user to download the resource, and shows the download.
     *
     * @returns whether the resource is installed once the dialog closes.
     */
    download(): Promise<boolean>;
}

/**
 * The resource of the given ID from the `resources` of the manifest. The component renders again
 * when its status changes.
 *
 * @throws when the manifest declares no such resource.
 */
export declare function useResource(id: string): PluginResource;

/** The options of the plugin in one scope, as {@link usePluginOptions} gives them. */
export interface PluginOptions {
    /** `loading` until the values arrive. */
    status: "loading" | "ready";
    /** The values by key. A key that was never written, or was written empty, is absent. */
    values: Record<string, string>;
    /**
     * Writes `key`, which is 1 to 128 letters, digits, `.`, `_` or `-`. An empty value removes it.
     *
     * @throws when the key is invalid, or the plugin's options would hold more than a mebibyte.
     */
    set(key: string, value: string): Promise<void>;
}

/**
 * The options of the plugin: settings that Trilium keeps for it, `synced` across the devices of
 * the user or `local` to this one. They are never part of an export or a shared page, and no
 * other plugin reads them. The component renders again when a value changes, also from another
 * device.
 */
export declare function usePluginOptions(scope: PluginOptionScope): PluginOptions;

export interface SvgSplitEditorProps {
    /**
     * Draws the content of the note. Called again each time the content changes.
     *
     * Trilium shows the picture as an image, in a viewer that zooms and pans, and saves the same
     * picture as the preview of the note. An image runs no script, takes no click and loads
     * nothing from elsewhere, so the picture must hold all that it shows: a font that the system
     * lacks and a linked image are missing from it. Give it a `viewBox` and no fixed size, so
     * that it fits the pane.
     *
     * A library that measures what it draws can do so in an element of the document that it
     * adds and removes: the document has a layout, although it is not shown.
     *
     * @returns the picture as SVG markup.
     * @throws when the content cannot be drawn; the message is shown to the user.
     */
    renderSvg(content: string): string | Promise<string>;
    /**
     * A picture to show in place of the one that {@link renderSvg} drew, for as long as it is
     * given: the same picture with what is true only now, such as the notes of a tune that
     * sound. It is never saved, exported or printed, and it is shown as an image too.
     *
     * Each change replaces the whole image, so keep the changes to a few per second.
     */
    liveSvg?: string;
    /** The text an empty editor shows. */
    placeholder?: string;
    /**
     * Set this for a picture drawn in `currentColor`. Where the picture is shown as an image (a
     * note list, a tooltip, an exported file) that color is then black in a light theme and
     * near-white in a dark one, instead of always black.
     */
    followsColorScheme?: boolean;
    /** Content offered under an empty note, each as a button that writes it to the note. */
    samples?: NoteSample[];
    /** Buttons shown over the picture, before the zoom buttons. */
    previewActions?: PreviewAction[];
}

/** A button over the preview of a note. */
export interface PreviewAction {
    /** A Boxicons class without the `bx ` prefix, for example `bx-play`. */
    icon: string;
    /** What the button does, shown on hover. It also identifies the button, so each one needs its own. */
    title: string;
    onClick(): void;
    /** Shows the button as switched on. */
    active?: boolean;
    disabled?: boolean;
}

/**
 * Splits the source into tokens for syntax highlighting, one line at a time. It has the shape of
 * the stream parser of CodeMirror, and is the default export of a `highlight` script.
 */
export interface SyntaxTokenizer<State = unknown> {
    /** The state at the start of the document. It must hold only plain values, as the editor copies it. */
    startState?(): State;
    /**
     * Reads one token from `stream`, which must advance, and returns how to color it.
     *
     * @returns one or more of the names in {@link SyntaxTokenStyle} separated by spaces, or `null` for plain text.
     */
    token(stream: SyntaxTokenStream, state: State): string | null;
}

/** How a token is colored. The theme of the editor decides the color of each name. */
export type SyntaxTokenStyle = "comment" | "string" | "string-2" | "number" | "keyword" | "atom" | "variable"
    | "variable-2" | "def" | "type" | "builtin" | "operator" | "bracket" | "punctuation" | "meta" | "tag"
    | "attribute" | "property" | "qualifier" | "header" | "link" | "quote" | "error";

/** The line that a {@link SyntaxTokenizer} reads, with a position that moves forward through it. */
export interface SyntaxTokenStream {
    /** The whole line. */
    string: string;
    /** The position in the line. */
    pos: number;
    /** Whether the position is at the start of the line. */
    sol(): boolean;
    /** Whether the position is at the end of the line. */
    eol(): boolean;
    /** The next character, without moving past it. */
    peek(): string | undefined;
    /** Moves past the next character and returns it. */
    next(): string | void;
    /** Moves past the next character if it matches. */
    eat(match: string | RegExp | ((char: string) => boolean)): string | void;
    /** Moves past every next character that matches, and says whether there was one. */
    eatWhile(match: string | RegExp | ((char: string) => boolean)): boolean;
    /** Moves past whitespace, and says whether there was any. */
    eatSpace(): boolean;
    /** Moves to the end of the line. */
    skipToEnd(): void;
    /**
     * Matches the text at the position, and moves past it unless `consume` is `false`. A regular
     * expression must start with `^`.
     */
    match(pattern: string | RegExp, consume?: boolean, caseInsensitive?: boolean): boolean | RegExpMatchArray | null;
    /** The text of the token read so far. */
    current(): string;
}

/** Content that the user can start a note from. */
export interface NoteSample {
    /** The text of the button. */
    name: string;
    /** What the note contains once the user picks the sample. */
    content: string;
}

/**
 * Displays the note as text that is drawn as a picture, such as a diagram or sheet music: the
 * source in the code editor next to the picture, which the user can zoom and pan. It saves the
 * note as the user types.
 */
export declare const SvgSplitEditor: FunctionComponent<SvgSplitEditorProps>;
