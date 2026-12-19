import { strToU8, zipSync } from "fflate";
import { describe, expect, it, vi } from "vitest";

vi.mock("../services/i18n", () => ({ t: (key: string) => key }));

import { readPluginPackageManifest } from "./plugin_package";

const MANIFEST = { id: "music_sheet", name: "Music Sheet", version: "1.0.0", apiVersion: 1 };

function zip(files: Record<string, Uint8Array>, level: 0 | 6 = 6) {
    return new Blob([ zipSync(files, { level }) ]);
}

describe("readPluginPackageManifest", () => {
    it("reads a stored or a deflated manifest", async () => {
        for (const level of [ 0, 6 ] as const) {
            const file = zip({ "index.js": strToU8("run();"), "manifest.json": strToU8(JSON.stringify(MANIFEST)) }, level);
            expect(await readPluginPackageManifest(file)).toMatchObject(MANIFEST);
        }
    });

    it("reads only the end of the archive and the manifest, however large the package", async () => {
        const archive = zip({
            "manifest.json": strToU8(JSON.stringify(MANIFEST)),
            "vendor/editor.zip": new Uint8Array(4 * 1024 * 1024).fill(7)
        }, 0);
        let bytesRead = 0;
        const counting = {
            size: archive.size,
            slice(start?: number, end?: number) {
                const part = archive.slice(start, end);
                bytesRead += part.size;
                return part;
            }
        } as unknown as Blob;

        expect(await readPluginPackageManifest(counting)).toMatchObject(MANIFEST);
        expect(bytesRead).toBeLessThan(80 * 1024);
    });

    it("says what is wrong with a file that is no plugin package", async () => {
        await expect(readPluginPackageManifest(new Blob([ "not a zip" ]))).rejects.toThrow("install_dialog.not_a_package");
        await expect(readPluginPackageManifest(zip({ "index.js": strToU8("") }))).rejects.toThrow("install_dialog.no_manifest");
        await expect(readPluginPackageManifest(zip({ "manifest.json": strToU8("{") }))).rejects.toThrow("install_dialog.invalid_manifest");
        await expect(readPluginPackageManifest(zip({ "manifest.json": strToU8(JSON.stringify({ ...MANIFEST, apiVersion: 99 })) })))
            .rejects.toThrow("apiVersion");

        const archive = new Uint8Array(await zip({ "manifest.json": strToU8(JSON.stringify(MANIFEST)) }).arrayBuffer());
        await expect(readPluginPackageManifest(new Blob([ archive.slice(0, archive.length - 30) ])))
            .rejects.toThrow("install_dialog.not_a_package");
    });
});
