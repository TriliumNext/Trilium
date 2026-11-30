#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import {
    parsePluginManifest, PLUGIN_ENTRY_FILE, PLUGIN_MANIFEST_FILE, type PluginManifest
} from "@triliumnext/commons/src/lib/plugin_manifest.ts";
import { context } from "esbuild";
import { strToU8, zipSync } from "fflate";

const USAGE = `Usage: trilium-plugin <command> [plugin directory]

  lint   Checks the manifest and, if the plugin has a tsconfig.json, its types.
  build  Writes dist/<id>-<version>.triliumplugin.
  dev    Rebuilds on every change and installs the plugin into a running Trilium,
         which then reloads. Reads TRILIUM_URL (default http://localhost:8080)
         and TRILIUM_ETAPI_TOKEN.`;

const [ command, directory = "." ] = process.argv.slice(2);
const pluginDir = resolve(directory);

switch (command) {
    case "lint":
        lint();
        break;
    case "build":
        await bundle(false, (manifest, pluginPackage) => {
            const path = join(pluginDir, "dist", `${manifest.id}-${manifest.version}.triliumplugin`);
            mkdirSync(join(pluginDir, "dist"), { recursive: true });
            writeFileSync(path, pluginPackage);
            console.log(`Wrote ${path}`);
        });
        break;
    case "dev":
        await bundle(true, install);
        break;
    default:
        console.error(USAGE);
        process.exit(1);
}

function lint() {
    const manifest = readManifest();
    if (existsSync(join(pluginDir, "tsconfig.json"))) {
        const { status } = spawnSync("tsc", [ "--noEmit", "-p", pluginDir ], { stdio: "inherit", shell: true });
        if (status !== 0) {
            process.exit(status ?? 1);
        }
    }
    console.log(`${manifest.id} ${manifest.version}: no problems found.`);
}

/**
 * Bundles `src/index` into {@link PLUGIN_ENTRY_FILE} and passes the resulting plugin package to
 * `onPackage`: once, or after every change to a source file when `watch` is set.
 */
async function bundle(watch: boolean, onPackage: (manifest: PluginManifest, pluginPackage: Uint8Array<ArrayBuffer>) => void | Promise<void>) {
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
                        // The manifest is read on every build, so that `dev` picks up its changes.
                        const manifest = readManifest();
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
    } else {
        try {
            await buildContext.rebuild();
        } catch {
            // esbuild has printed the errors.
            process.exitCode = 1;
        }
        await buildContext.dispose();
    }
}

async function install(manifest: PluginManifest, pluginPackage: Uint8Array<ArrayBuffer>) {
    const url = process.env.TRILIUM_URL ?? "http://localhost:8080";
    const response = await fetch(new URL("/etapi/plugins?reload=true", url), {
        method: "POST",
        headers: {
            "Authorization": process.env.TRILIUM_ETAPI_TOKEN ?? "",
            "Content-Type": "application/octet-stream"
        },
        body: pluginPackage
    });
    if (!response.ok) {
        throw new Error(`Trilium at ${url} refused the plugin (${response.status}): ${await response.text()}`);
    }
    console.log(`Installed ${manifest.id} ${manifest.version} into ${url}`);
}

function readManifest() {
    return parsePluginManifest(JSON.parse(readFileSync(join(pluginDir, PLUGIN_MANIFEST_FILE), "utf8")));
}
