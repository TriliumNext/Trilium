/**
 * @module
 * What a plugin imports from `@triliumnext/plugin-sdk/ui`: the user interface runtime that Trilium
 * provides, so that a plugin does not bundle one of its own.
 *
 * The plugin build leaves this module out of the bundle and reads it from the running app. Every
 * export is therefore plugin API: removing or changing one needs a new `PLUGIN_API_VERSION`.
 *
 * The Preact exports are real. The members marked `declare` exist only in the client, whose
 * `plugin_ui.tsx` implements them and fails to compile when one is missing or differs.
 *
 * Not re-exported from the commons index, which the backend loads and which must not import Preact.
 */

import type { ComponentType, FunctionComponent } from "preact";

import type { ScriptFNote } from "./script_api.js";

export {
    cloneElement, type ComponentChildren, type ComponentType, createContext, createRef, Fragment, h,
    isValidElement, type JSX, type RefObject, render, toChildArray, type VNode
} from "preact";
export {
    useCallback, useContext, useEffect, useErrorBoundary, useId, useImperativeHandle, useLayoutEffect,
    useMemo, useReducer, useRef, useState
} from "preact/hooks";

/** A component that displays a note. It takes no props and reads the note through {@link useNote}. */
export type PluginNoteType = ComponentType;

/** What the entry script of a plugin exports. */
export interface PluginModule {
    /** The note types named in the manifest, by MIME type. */
    noteTypes?: Record<string, PluginNoteType>;
}

/** The note that the calling note type component displays. */
export declare function useNote(): ScriptFNote;

export interface SvgSplitEditorProps {
    /**
     * Draws the content of the note. Called again each time the content changes.
     *
     * @returns the picture as SVG markup.
     * @throws when the content cannot be drawn; the message is shown to the user.
     */
    renderSvg(content: string): string | Promise<string>;
    /** The text an empty editor shows. */
    placeholder?: string;
    /** Content offered under an empty note, each as a button that writes it to the note. */
    samples?: NoteSample[];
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
