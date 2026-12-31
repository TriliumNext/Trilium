import { existsSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import {
    getPluginScriptFile, getPluginScriptSources, isBundledResource, parsePluginManifest, PLUGIN_ENTRY_FILE,
    PLUGIN_MANIFEST_FILE, PLUGIN_RUNTIME_GLOBAL, type PluginManifest
} from "@triliumnext/commons/src/lib/plugin_manifest.ts";
import { context } from "esbuild";
import { strToU8, type Zippable, zipSync } from "fflate";

/**
 * Bundles `src/index` of the plugin in `pluginDir` into {@link PLUGIN_ENTRY_FILE}, and each other
 * script that the manifest names into a file of its own, and passes the resulting plugin package
 * to `onPackage`: once, or after every change to a source file when `watch` is set.
 *
 * The scripts share no code: each one is loaded alone, as text, so a module that two of them
 * import is in both. A watching build keeps the scripts that the manifest named when it started.
 *
 * @returns whether the build succeeded. A watching build resolves after its first run.
 */
export async function bundle(
    pluginDir: string,
    watch: boolean,
    onPackage: (manifest: PluginManifest, pluginPackage: Uint8Array) => void | Promise<void>
) {
    const outdir = join(pluginDir, "dist");
    let scripts: string[];
    try {
        scripts = getPluginScriptSources(readManifest(pluginDir));
    } catch (e) {
        console.error(e instanceof Error ? e.message : String(e));
        return false;
    }
    const buildContext = await context({
        absWorkingDir: pluginDir,
        entryPoints: [
            { in: "./src/index", out: PLUGIN_ENTRY_FILE.replace(/\.js$/, "") },
            ...scripts.map((source) => ({ in: `./${source}`, out: getPluginScriptFile(source).replace(/\.js$/, "") }))
        ],
        // Nothing is written there: it gives each output the path that names it in the package.
        outdir,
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
                // `onEnd` reads the manifest and the archives of bundled resources, which esbuild
                // watches only when a resolved path names them, so the entry point is resolved here
                // with them as watched files.
                build.onResolve({ filter: /.*/ }, async ({ kind, path, resolveDir, pluginData }) => {
                    if (kind !== "entry-point" || pluginData === RESOLVING_ENTRY) return undefined;
                    const entry = await build.resolve(path, { kind, resolveDir, pluginData: RESOLVING_ENTRY });
                    if (entry.errors.length) return { errors: entry.errors };
                    return {
                        path: entry.path,
                        watchFiles: [ join(pluginDir, PLUGIN_MANIFEST_FILE), ...getBundledFiles(pluginDir) ]
                    };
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
                    if (result.errors.length || !result.outputFiles?.length) {
                        return;
                    }
                    const built: Zippable = {};
                    for (const { path, contents } of result.outputFiles) {
                        built[relative(outdir, path).replaceAll("\\", "/")] = contents;
                    }

                    try {
                        const manifest = readManifest(pluginDir);
                        for (const source of getPluginScriptSources(manifest)) {
                            if (!scripts.includes(source)) {
                                throw new Error(`The manifest now names the script '${source}'. Start the build again to include it.`);
                            }
                        }
                        await onPackage(manifest, zipSync({
                            [PLUGIN_MANIFEST_FILE]: strToU8(JSON.stringify(manifest)),
                            ...built,
                            ...readBundledResources(pluginDir, manifest)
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

/**
 * The archives of the resources that come in the package, by their path. They are stored as they
 * are: a zip archive is compressed already.
 */
function readBundledResources(pluginDir: string, manifest: PluginManifest): Zippable {
    const files: Zippable = {};
    for (const resource of manifest.resources ?? []) {
        if (!isBundledResource(resource)) continue;
        const path = join(pluginDir, resource.file);
        if (!existsSync(path)) {
            throw new Error(`The resource '${resource.id}' needs the file '${resource.file}', `
                + "which does not exist. Build it first.");
        }
        files[resource.file] = [ readFileSync(path), { level: 0 } ];
    }
    return files;
}

/** The paths of the archives of bundled resources, or none while the manifest is invalid. */
function getBundledFiles(pluginDir: string) {
    try {
        const resources = readManifest(pluginDir).resources ?? [];
        return resources.filter(isBundledResource).map(({ file }) => join(pluginDir, file));
    } catch {
        return [];
    }
}

export function readManifest(pluginDir: string) {
    return parsePluginManifest(JSON.parse(readFileSync(join(pluginDir, PLUGIN_MANIFEST_FILE), "utf8")));
}
