/// <reference types="vite/client" />

interface ViteTypeOptions {
  strictImportMetaEnv: unknown
}

interface ImportMetaEnv {
    /** Whether to enable the CKEditor inspector (see https://ckeditor.com/docs/ckeditor5/latest/framework/develpment-tools/inspector.html). */
    readonly VITE_CKEDITOR_ENABLE_INSPECTOR?: "true" | "false";
    /** Sends standalone's API calls through the service worker instead of the worker-owning tab. */
    readonly VITE_DISABLE_LOCAL_FETCH?: "true" | "false";
    /**
     * Simulates a mobile device's system bars: the `--safe-area-inset-*` values in CSS pixels, in
     * the order of the CSS `padding` shorthand (`"0 0 48 0"`). Empty turns the simulation off.
     */
    readonly VITE_DEBUG_SAFE_AREA_INSETS?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

/** The script of the sandboxed frame that displays a note of a plugin (`src/plugins/frame/plugin_frame.tsx`), built into one file. */
declare module "virtual:plugin-frame" {
    const source: string;
    export default source;
}

/** The script of the sandboxed frame that runs a `highlight` script (`src/plugins/frame/plugin_highlight_frame.ts`), built into one file. */
declare module "virtual:plugin-highlight-frame" {
    const source: string;
    export default source;
}

/** The script of the sandboxed frame that runs a `print` script (`src/plugins/frame/plugin_print_frame.ts`), built into one file. */
declare module "virtual:plugin-print-frame" {
    const source: string;
    export default source;
}
