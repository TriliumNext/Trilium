#!/usr/bin/env node
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, openSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { getPluginManifestWarnings } from "@triliumnext/commons/src/lib/plugin_manifest.ts";

import { bundle, readManifest } from "./bundle.ts";

const USAGE = `Usage: trilium-plugin <command> [plugin directory]

  lint   Checks the manifest and, if the plugin has a tsconfig.json, its types
         with the plugin's own TypeScript.
  build  Writes dist/<id>-<version>.triliumplugin.
  dev    Starts a Trilium instance of its own, with no login, that holds the plugin.
         Reinstalls the plugin and reloads the app on every change. The instance
         keeps its data in .trilium-dev and listens on TRILIUM_PORT, or else on the
         first free port from 37843.
  test   Runs the Playwright specs in e2e/ against a Trilium instance of its own that
         holds the built plugin and starts from an empty database in .trilium-test/<port>.
         Arguments after the plugin directory go to Playwright, such as --ui, --headed
         or the name of a spec. The instance listens on TRILIUM_PORT (default 37844).
         Set CHROME_BIN to use a browser other than the one Playwright installs.`;

const [ command, directory = ".", ...extraArgs ] = process.argv.slice(2);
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
        const port = process.env.TRILIUM_PORT ?? String(await findFreePort(37843));
        const server = startServer({ TRILIUM_PORT: port });
        server.on("exit", (code) => process.exit(code ?? 1));
        break;
    }
    case "test":
        await test();
        break;
    default:
        console.error(USAGE);
        process.exitCode = 1;
}

/**
 * Starts the Trilium instance that holds the plugin, in a child process that ends with this one.
 * The server runs from its TypeScript sources, which need tsx and not only type stripping.
 */
function startServer(env: Record<string, string>, logPath?: string) {
    const log = logPath ? openSync(logPath, "w") : "inherit";
    const server = spawn(process.execPath, [
        "--import", import.meta.resolve("tsx"), fileURLToPath(new URL("./dev.ts", import.meta.url)), pluginDir
    ], { stdio: [ "inherit", log, log ], env: { ...process.env, ...env } });
    for (const signal of [ "SIGINT", "SIGTERM", "SIGHUP" ] as const) {
        process.on(signal, () => server.kill(signal));
    }
    return server;
}

async function test() {
    if (!existsSync(join(pluginDir, "e2e"))) {
        console.error("The plugin has no e2e directory, which is where its Playwright specs go.");
        process.exit(1);
    }

    const { id } = readManifest(pluginDir);
    const port = process.env.TRILIUM_PORT ?? "37844";
    const env = { TRILIUM_PORT: port, TRILIUM_PLUGIN_DIR: pluginDir };
    // An instance already on the port would answer for the one started here, with another plugin or database.
    if (await isListening(port)) {
        console.error(`Port ${port} is in use, perhaps by another test run. Set TRILIUM_PORT to a free port.`);
        process.exit(1);
    }
    // The instance logs every request, which would bury the report of the test run.
    const logPath = join(pluginDir, "test-output", "server.log");
    mkdirSync(join(pluginDir, "test-output"), { recursive: true });
    const server = startServer({ ...env, TRILIUM_PLUGIN_TEST: "1" }, logPath);
    let serverExitCode: number | null | undefined;
    server.on("exit", (code) => {
        serverExitCode = code ?? 1;
    });

    // The instance listens before it installs the plugin, so the list of plugins says when it is ready.
    const deadline = Date.now() + 120_000;
    for (;;) {
        if (serverExitCode !== undefined) {
            console.error(`The Trilium instance for the tests did not start. Its output is in ${logPath}`);
            process.exit(1);
        }
        if (Date.now() > deadline) {
            console.error(`The Trilium instance for the tests took too long to start. Its output is in ${logPath}`);
            server.kill();
            process.exit(1);
        }
        try {
            const plugins = await (await fetch(`http://127.0.0.1:${port}/api/plugins`)).json() as { manifest: { id: string } }[];
            if (plugins.some(({ manifest }) => manifest.id === id)) break;
        } catch {
            // Not listening yet.
        }
        await new Promise((done) => setTimeout(done, 250));
    }

    const playwright = spawn(process.execPath, [
        fileURLToPath(import.meta.resolve("@playwright/test/cli")), "test",
        "--config", fileURLToPath(new URL("./test/playwright.config.ts", import.meta.url)),
        ...extraArgs
    ], { stdio: "inherit", cwd: pluginDir, env: { ...process.env, ...env } });
    playwright.on("exit", (code) => {
        server.kill();
        process.exit(code ?? 1);
    });
}

async function isListening(port: string) {
    try {
        await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(2000) });
        return true;
    } catch (e) {
        return (e as Error).name === "TimeoutError";
    }
}

/** Returns the first port from `start` that is free on 127.0.0.1, where the dev instance listens. */
async function findFreePort(start: number) {
    for (let port = start; port < start + 100; port++) {
        const isFree = await new Promise<boolean>((done) => {
            const probe = createServer()
                .once("error", () => done(false))
                .once("listening", () => probe.close(() => done(true)))
                .listen(port, "127.0.0.1");
        });
        if (isFree) return port;
    }
    throw new Error(`No free port from ${start} to ${start + 99}. Set TRILIUM_PORT to a free port.`);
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
    const warnings = getPluginManifestWarnings(manifest);
    for (const warning of warnings) {
        console.warn(`Warning: ${warning}`);
    }
    console.log(warnings.length
        ? `${manifest.id} ${manifest.version}: ${warnings.length} warning(s).`
        : `${manifest.id} ${manifest.version}: no problems found.`);
}
