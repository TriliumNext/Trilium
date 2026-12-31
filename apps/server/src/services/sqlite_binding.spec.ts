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

describe("getPrebuildTarget", () => {
    it("names the C library of a Linux process from its memory maps, or else from its process report", () => {
        const platform = Object.getOwnPropertyDescriptor(process, "platform");
        Object.defineProperty(process, "platform", { value: "linux" });
        const readFileSync = vi.spyOn(fs, "readFileSync");
        const getReport = vi.spyOn(process.report, "getReport");
        const target = (maps: string | Error, glibcVersionRuntime?: string) => {
            readFileSync.mockImplementation(() => {
                if (maps instanceof Error) {
                    throw maps;
                }
                return maps;
            });
            getReport.mockReturnValue({ header: { glibcVersionRuntime } });
            return getPrebuildTarget();
        };

        try {
            expect(target("7f00-7f01 r-xp 00000000 08:01 1 /lib/ld-musl-x86_64.so.1")).toBe(`linuxmusl-${process.arch}`);
            expect(target("7f00-7f01 r-xp 00000000 08:01 1 /usr/lib/libc.so.6")).toBe(`linux-${process.arch}`);
            expect(getReport).not.toHaveBeenCalled();

            expect(target("7f00-7f01 r-xp 00000000 08:01 1 /usr/bin/node", "2.39")).toBe(`linux-${process.arch}`);
            expect(target(new Error("ENOENT: no such file or directory, open '/proc/self/maps'"))).toBe(`linuxmusl-${process.arch}`);
            expect(getReport).toHaveBeenCalledTimes(2);
        } finally {
            readFileSync.mockRestore();
            getReport.mockRestore();
            if (platform) {
                Object.defineProperty(process, "platform", platform);
            }
        }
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
