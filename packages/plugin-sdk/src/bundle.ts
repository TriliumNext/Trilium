import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
    parsePluginManifest, PLUGIN_ENTRY_FILE, PLUGIN_MANIFEST_FILE, PLUGIN_RUNTIME_GLOBAL, type PluginManifest
} from "@triliumnext/commons/src/lib/plugin_manifest.ts";
import { context } from "esbuild";
import { strToU8, zipSync } from "fflate";

/**
 * Bundles `src/index` of the plugin in `pluginDir` into {@link PLUGIN_ENTRY_FILE} and passes the
 * resulting plugin package to `onPackage`: once, or after every change to a source file when
 * `watch` is set.
 *
 * @returns whether the build succeeded. A watching build resolves after its first run.
 */
export async function bundle(
    pluginDir: string,
    watch: boolean,
    onPackage: (manifest: PluginManifest, pluginPackage: Uint8Array) => void | Promise<void>
) {
    const buildContext = await context({
        absWorkingDir: pluginDir,
        entryPoints: [ "./src/index" ],
        bundle: true,
        format: "esm",
        platform: "browser",
        target: "es2022",
        jsx: "automatic",
        jsxImportSource: UI_MODULE,
        minify: !watch,
        sourcemap: watch && "inline",
        write: false,
        logLevel: "info",
        plugins: [ {
            name: "trilium-plugin-package",
            setup(build) {
                // `onEnd` reads the manifest, which esbuild watches only when a resolved path names
                // it, so the entry point is resolved here with the manifest as a watched file.
                build.onResolve({ filter: /.*/ }, async ({ kind, path, resolveDir, pluginData }) => {
                    if (kind !== "entry-point" || pluginData === RESOLVING_ENTRY) return undefined;
                    const entry = await build.resolve(path, { kind, resolveDir, pluginData: RESOLVING_ENTRY });
                    if (entry.errors.length) return { errors: entry.errors };
                    return { path: entry.path, watchFiles: [ join(pluginDir, PLUGIN_MANIFEST_FILE) ] };
                });
                // The app provides these modules, so the bundle reads them from the app instead of holding a copy.
                build.onResolve({ filter: /^@triliumnext\/plugin-sdk\/ui(\/jsx-runtime)?$/ }, ({ path }) => ({
                    path: path === UI_MODULE ? "ui" : "jsxRuntime",
                    namespace: "trilium-runtime"
                }));
                build.onLoad({ filter: /.*/, namespace: "trilium-runtime" }, ({ path }) => ({
                    contents: `module.exports = globalThis.${PLUGIN_RUNTIME_GLOBAL}.${path};`,
                    loader: "js"
                }));

                build.onEnd(async (result) => {
                    const script = result.outputFiles?.[0];
                    if (result.errors.length || !script) {
                        return;
                    }

                    try {
                        const manifest = readManifest(pluginDir);
                        await onPackage(manifest, zipSync({
                            [PLUGIN_MANIFEST_FILE]: strToU8(JSON.stringify(manifest)),
                            [PLUGIN_ENTRY_FILE]: script.contents
                        }));
                    } catch (e) {
                        return { errors: [ { text: e instanceof Error ? e.message : String(e) } ] };
                    }
                });
            }
        } ]
    });

    if (watch) {
        await buildContext.watch();
        return true;
    }

    try {
        await buildContext.rebuild();
        return true;
    } catch {
        // esbuild has printed the errors.
        return false;
    } finally {
        await buildContext.dispose();
    }
}

const UI_MODULE = "@triliumnext/plugin-sdk/ui";
/** Marks the resolution of the entry point that the hook of `bundle()` asks esbuild for itself. */
const RESOLVING_ENTRY = Symbol("resolving entry");

export function readManifest(pluginDir: string) {
    return parsePluginManifest(JSON.parse(readFileSync(join(pluginDir, PLUGIN_MANIFEST_FILE), "utf8")));
}
