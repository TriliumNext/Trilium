import fs from "fs";
import { createRequire } from "module";
import path from "path";

let resolved: { binding: string | undefined } | undefined;

/**
 * Returns the `nativeBinding` option for every `better-sqlite3` connection.
 *
 * `BETTERSQLITE3_NATIVE_PATH` wins when set. Otherwise this picks the prebuild that
 * better-sqlite3 ships for this platform, because from 13.2.0 its own resolver prefers
 * `build/Release/better_sqlite3.node`, and a release unpacked over an older install can
 * still hold a pre-v13 binary there. Without a matching prebuild (such as on 32-bit ARM),
 * this returns `undefined` and leaves the choice to better-sqlite3.
 */
export function getNativeBinding(): string | undefined {
    const fromEnv = process.env.BETTERSQLITE3_NATIVE_PATH;
    if (fromEnv) {
        return fromEnv;
    }

    resolved ??= { binding: findPrebuild(getModuleDir(), getPrebuildTarget()) };
    return resolved.binding;
}

/** Returns the path of `prebuilds/<target>.node` under `moduleDir`, if that file exists. */
export function findPrebuild(moduleDir: string, target: string) {
    const filename = path.join(moduleDir, "prebuilds", `${target}.node`);
    return fs.existsSync(filename) ? filename : undefined;
}

/** Returns the prebuild name better-sqlite3 uses for this process, such as `linuxmusl-x64`. */
export function getPrebuildTarget() {
    const platform = process.platform === "linux" && isMusl() ? "linuxmusl" : process.platform;
    return `${platform}-${process.arch}`;
}

function getModuleDir() {
    const require = createRequire(import.meta.url);
    return path.dirname(require.resolve("better-sqlite3/package.json"));
}

function isMusl() {
    try {
        const maps = fs.readFileSync("/proc/self/maps", "latin1");
        if (/\/ld-musl-[^/\s]*\.so/.test(maps)) return true;
        if (/\/(?:ld-linux[^/\s]*|libc)\.so\.\d/.test(maps)) return false;
    } catch {
        // `/proc` is not mounted; ask the process report instead.
    }

    const header = process.report.getReport() as { header?: { glibcVersionRuntime?: string } };
    return !header.header?.glibcVersionRuntime;
}
