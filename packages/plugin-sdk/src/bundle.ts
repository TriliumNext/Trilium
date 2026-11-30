import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
    parsePluginManifest, PLUGIN_ENTRY_FILE, PLUGIN_MANIFEST_FILE, type PluginManifest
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
        minify: !watch,
        sourcemap: watch && "inline",
        write: false,
        logLevel: "info",
        plugins: [ {
            name: "trilium-plugin-package",
            setup(build) {
                build.onEnd(async (result) => {
                    const script = result.outputFiles?.[0];
                    if (result.errors.length || !script) {
                        return;
                    }

                    try {
                        // The manifest is read on every build, so that a watching build picks up its changes.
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

export function readManifest(pluginDir: string) {
    return parsePluginManifest(JSON.parse(readFileSync(join(pluginDir, PLUGIN_MANIFEST_FILE), "utf8")));
}
