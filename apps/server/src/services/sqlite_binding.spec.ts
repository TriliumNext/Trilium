import fs from "fs";
import { createRequire } from "module";
import os from "os";
import path from "path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

import { findPrebuild, getNativeBinding, getPrebuildTarget } from "./sqlite_binding.js";

const require = createRequire(import.meta.url);
const realModuleDir = path.dirname(require.resolve("better-sqlite3/package.json"));
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "trilium-sqlite-binding-spec-"));

afterAll(() => fs.rmSync(tempRoot, { recursive: true, force: true }));
afterEach(() => vi.unstubAllEnvs());

describe("getNativeBinding", () => {
    it("prefers BETTERSQLITE3_NATIVE_PATH, then the shipped prebuild", () => {
        vi.stubEnv("BETTERSQLITE3_NATIVE_PATH", "/custom/better_sqlite3.node");
        expect(getNativeBinding()).toBe("/custom/better_sqlite3.node");

        vi.stubEnv("BETTERSQLITE3_NATIVE_PATH", "");
        expect(getNativeBinding()).toBe(
            path.join(realModuleDir, "prebuilds", `${getPrebuildTarget()}.node`));
    });
});

describe("findPrebuild", () => {
    it("skips a stale build/Release binary left over from an older install", () => {
        const moduleDir = path.join(tempRoot, "better-sqlite3");
        const prebuild = `${getPrebuildTarget()}.node`;
        fs.cpSync(path.join(realModuleDir, "lib"), path.join(moduleDir, "lib"), { recursive: true });
        fs.cpSync(path.join(realModuleDir, "package.json"), path.join(moduleDir, "package.json"));
        fs.mkdirSync(path.join(moduleDir, "prebuilds"));
        fs.cpSync(path.join(realModuleDir, "prebuilds", prebuild),
            path.join(moduleDir, "prebuilds", prebuild));
        fs.mkdirSync(path.join(moduleDir, "build", "Release"), { recursive: true });
        fs.writeFileSync(path.join(moduleDir, "build", "Release", "better_sqlite3.node"), "stale");

        const Database = require(moduleDir) as typeof import("better-sqlite3");
        expect(() => new Database(":memory:")).toThrow();

        const nativeBinding = findPrebuild(moduleDir, getPrebuildTarget());
        expect(nativeBinding).toBe(path.join(moduleDir, "prebuilds", prebuild));
        const db = new Database(":memory:", { nativeBinding });
        expect(db.prepare("SELECT 1 AS one").get()).toEqual({ one: 1 });
        db.close();
    });

    it("leaves the choice to better-sqlite3 when no prebuild matches", () => {
        expect(findPrebuild(realModuleDir, "linux-arm")).toBeUndefined();
    });
});
