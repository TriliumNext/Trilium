import { join } from "node:path";

import { defineConfig, devices } from "@playwright/test";

/**
 * The Playwright configuration of `trilium-plugin test`, which sets the environment read here
 * and starts the Trilium instance before it runs Playwright.
 */

const pluginDir = process.env.TRILIUM_PLUGIN_DIR ?? process.cwd();
const outputDir = join(pluginDir, "test-output");

export default defineConfig({
    testDir: join(pluginDir, "e2e"),
    outputDir: join(outputDir, "results"),
    reporter: [ [ "list" ], [ "html", { outputFolder: join(outputDir, "report"), open: "never" } ] ],
    // The specs share one Trilium instance, whose open tabs are a single piece of state.
    workers: 1,
    forbidOnly: !!process.env.CI,
    // The instance serves the client unbundled, so the first page takes a while to load.
    timeout: 90_000,
    expect: { timeout: 15_000 },
    use: {
        ...devices["Desktop Chrome"],
        baseURL: `http://127.0.0.1:${process.env.TRILIUM_PORT}`,
        trace: "retain-on-failure",
        // Where the browsers of Playwright cannot run, such as on NixOS, a system Chromium is used.
        launchOptions: { executablePath: process.env.CHROME_BIN || undefined }
    }
});
