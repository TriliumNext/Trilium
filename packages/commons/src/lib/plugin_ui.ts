/**
 * @module
 * What a plugin imports from `@triliumnext/plugin-sdk/ui`: the user interface runtime that Trilium
 * provides, so that a plugin does not bundle one of its own.
 *
 * The plugin build leaves this module out of the bundle and reads it from the running app. Every
 * export is therefore plugin API: removing or changing one needs a new `PLUGIN_API_VERSION`.
 *
 * Not re-exported from the commons index, which the backend loads and which must not import Preact.
 */

import { type ComponentType, h, render } from "preact";

import type { PluginNoteType } from "./plugin_manifest.js";

export {
    cloneElement, type ComponentChildren, type ComponentType, createContext, createRef, Fragment, h,
    isValidElement, type JSX, type RefObject, render, toChildArray, type VNode
} from "preact";
export {
    useCallback, useContext, useEffect, useErrorBoundary, useId, useImperativeHandle, useLayoutEffect,
    useMemo, useReducer, useRef, useState
} from "preact/hooks";

/** Makes a note type that displays a note by rendering `Component`. */
export function componentNoteType(Component: ComponentType): PluginNoteType {
    return {
        mount(element) {
            render(h(Component, {}), element);
            return () => render(null, element);
        }
    };
}
