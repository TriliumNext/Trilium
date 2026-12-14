import { existsSync, mkdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";

import { bundle } from "./bundle.ts";

const pluginDir = resolve(process.argv[2] ?? ".");
// `trilium-plugin test` sets this: the instance then starts from an empty database on every run,
// and holds the plugin as `build` makes it, without watching its sources.
const isTestRun = !!process.env.TRILIUM_PLUGIN_TEST;
const port = process.env.TRILIUM_PORT ?? "37843";
// A test run has a directory for its port, so that two runs of a plugin at once, each on a port of its own, share no database.
const dataDir = isTestRun ? join(pluginDir, ".trilium-test", port) : join(pluginDir, ".trilium-dev");
if (isTestRun) {
    rmSync(dataDir, { recursive: true, force: true });
}
// Read before the server opens the database, which creates the file.
const isFirstRun = !existsSync(join(dataDir, "document.db"));
mkdirSync(dataDir, { recursive: true });

// The server reads its environment when its modules load, hence the dynamic imports below.
Object.assign(process.env, {
    TRILIUM_DATA_DIR: dataDir,
    TRILIUM_PORT: port,
    // A test run starts from an empty database, but keeps what it downloaded, which is verified by hash.
    ...(isTestRun && { TRILIUM_RESOURCES_DIR: join(pluginDir, ".trilium-test-resources") }),
    TRILIUM_RESOURCE_DIR: resolve(import.meta.dirname, "../../../apps/server/src"),
    // Without authentication, the instance must not be reachable from other machines.
    TRILIUM_HOST: "127.0.0.1",
    TRILIUM_GENERAL_NOAUTHENTICATION: "true",
    // Every rebuild reloads the page, as does every test, which soon exceeds the limit on page loads.
    TRILIUM_NO_RATE_LIMIT: "true",
    TRILIUM_SECURITY_PLUGINS_ENABLED: "true",
    TRILIUM_ENV: "dev",
    NODE_ENV: "development"
});

const { initializeServerCore } = await import("@triliumnext/server/src/core_init.js");
await initializeServerCore();
const { cls, installPlugin, ws } = await import("@triliumnext/core");

if (isFirstRun) {
    const { default: sqlInit } = await import("@triliumnext/server/src/services/sql_init.js");
    await cls.init(() => sqlInit.createInitialDatabase(true));
}

const { default: startTriliumServer } = await import("@triliumnext/server/src/www.js");
await startTriliumServer();

const succeeded = await bundle(pluginDir, !isTestRun, async (manifest, pluginPackage) => {
    await cls.init(() => installPlugin(pluginPackage));
    ws.reloadFrontend(`plugin '${manifest.id}' was rebuilt`);
    console.log(`Installed ${manifest.id} ${manifest.version}`);
});

if (!succeeded) {
    process.exit(1);
}

console.log(`\nTrilium with the plugin is running at http://localhost:${port}\n`);
