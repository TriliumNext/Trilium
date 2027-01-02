/// <reference types='vitest' />
import { resolve } from "node:path";
import { defineConfig } from "vite";

/** They run a second time with the stores in SQLite, by `src/test_stores.ts`. */
const SPECS_WITH_STORES = [ "contents", "relay", "relay_chunks", "relay_hub", "replica", "simulation", "snapshot", "sync_client" ];

export default defineConfig(() => ({
    root: import.meta.dirname,
    cacheDir: "../../node_modules/.vite/packages/sync-protocol",
    test: {
        watch: false,
        passWithNoTests: true,
        projects: [
            { extends: true as const, test: { name: "memory", environment: "node", include: [ "{src,dev}/**/*.spec.ts" ] } },
            {
                extends: true as const,
                test: { name: "sqlite", environment: "node", include: SPECS_WITH_STORES.map((name) => `src/${name}.spec.ts`), env: { TEST_STORES: "sqlite" } }
            }
        ],
        reporters: [
            "default",
            [ "junit", { outputFile: "./test-output/vitest/junit.xml", addFileAttribute: true } ]
        ],
        coverage: {
            reportsDirectory: "./test-output/vitest/coverage",
            provider: "v8" as const,
            include: [ "src/**/*.ts" ],
            exclude: [ "**/*.spec.ts", "src/test_*.ts" ],
            thresholds: {
                lines: 100,
                functions: 100,
                branches: 100,
                statements: 100
            },
            reporter: [ "text", [ "lcov", { projectRoot: resolve(import.meta.dirname, "../..") } ] ]
        }
    }
}));
