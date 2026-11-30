#!/usr/bin/env node
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { bundle, readManifest } from "./bundle.ts";

const USAGE = `Usage: trilium-plugin <command> [plugin directory]

  lint   Checks the manifest and, if the plugin has a tsconfig.json, its types
         with the plugin's own TypeScript.
  build  Writes dist/<id>-<version>.triliumplugin.
  dev    Starts a Trilium instance of its own, with no login, that holds the plugin.
         Reinstalls the plugin and reloads the app on every change. The instance
         keeps its data in .trilium-dev and listens on TRILIUM_PORT (default 37843).`;

const [ command, directory = "." ] = process.argv.slice(2);
const pluginDir = resolve(directory);

switch (command) {
    case "lint":
        lint();
        break;
    case "build": {
        const succeeded = await bundle(pluginDir, false, (manifest, pluginPackage) => {
            const path = join(pluginDir, "dist", `${manifest.id}-${manifest.version}.triliumplugin`);
            mkdirSync(join(pluginDir, "dist"), { recursive: true });
            writeFileSync(path, pluginPackage);
            console.log(`Wrote ${path}`);
        });
        process.exitCode = succeeded ? 0 : 1;
        break;
    }
    case "dev": {
        // The server runs from its TypeScript sources, which need tsx and not only type stripping.
        const server = spawn(process.execPath, [
            "--import", import.meta.resolve("tsx"), fileURLToPath(new URL("./dev.ts", import.meta.url)), pluginDir
        ], { stdio: "inherit" });
        for (const signal of [ "SIGINT", "SIGTERM", "SIGHUP" ] as const) {
            process.on(signal, () => server.kill(signal));
        }
        server.on("exit", (code) => process.exit(code ?? 1));
        break;
    }
    default:
        console.error(USAGE);
        process.exitCode = 1;
}

function lint() {
    const manifest = readManifest(pluginDir);
    if (existsSync(join(pluginDir, "tsconfig.json"))) {
        const tsc = join(pluginDir, "node_modules/typescript/bin/tsc");
        if (!existsSync(tsc)) {
            console.error("The plugin has a tsconfig.json but no TypeScript to check it with. Add 'typescript' to its devDependencies.");
            process.exit(1);
        }

        const { status } = spawnSync(process.execPath, [ tsc, "--noEmit", "-p", pluginDir ], { stdio: "inherit" });
        if (status !== 0) {
            process.exit(status ?? 1);
        }
    }
    console.log(`${manifest.id} ${manifest.version}: no problems found.`);
}
