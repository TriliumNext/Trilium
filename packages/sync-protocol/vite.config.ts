/// <reference types='vitest' />
import { resolve } from "node:path";
import { defineConfig } from "vite";

export default defineConfig(() => ({
    root: import.meta.dirname,
    cacheDir: "../../node_modules/.vite/packages/sync-protocol",
    test: {
        watch: false,
        passWithNoTests: true,
        environment: "node",
        include: [ "{src,dev}/**/*.spec.ts" ],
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
