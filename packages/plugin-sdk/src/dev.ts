import { existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";

import { bundle } from "./bundle.ts";

const pluginDir = resolve(process.argv[2] ?? ".");
const dataDir = join(pluginDir, ".trilium-dev");
const port = process.env.TRILIUM_PORT ?? "37843";
// Read before the server opens the database, which creates the file.
const isFirstRun = !existsSync(join(dataDir, "document.db"));
mkdirSync(dataDir, { recursive: true });

// The server reads its environment when its modules load, hence the dynamic imports below.
Object.assign(process.env, {
    TRILIUM_DATA_DIR: dataDir,
    TRILIUM_PORT: port,
    TRILIUM_RESOURCE_DIR: resolve(import.meta.dirname, "../../../apps/server/src"),
    TRILIUM_GENERAL_NOAUTHENTICATION: "true",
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

await bundle(pluginDir, true, async (manifest, pluginPackage) => {
    await cls.init(() => installPlugin(pluginPackage));
    ws.reloadFrontend(`plugin '${manifest.id}' was rebuilt`);
    console.log(`Installed ${manifest.id} ${manifest.version}`);
});

console.log(`\nTrilium with the plugin is running at http://localhost:${port}\n`);
