import { createHash } from "crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { describe, expect, it } from "vitest";

import { normalizeLineEndings, writeHelpArtifacts } from "./docs_pipeline.js";

describe("normalizeLineEndings", () => {
    const encoder = new TextEncoder();
    const decoder = new TextDecoder();

    it("rewrites CRLF to LF and keeps a lone CR, LF and trailing CR", () => {
        const input = encoder.encode("# Title\r\n\r\nA line.\nAnother\rline.\r");
        expect(decoder.decode(normalizeLineEndings(input))).toBe("# Title\n\nA line.\nAnother\rline.\r");
    });

    it("keeps multi-byte characters intact", () => {
        const input = encoder.encode("Ștergere\r\nnotițe 😀\r\n");
        expect(decoder.decode(normalizeLineEndings(input))).toBe("Ștergere\nnotițe 😀\n");
    });

    it("returns the same content when there is no CRLF to rewrite", () => {
        const input = encoder.encode("Already normalized.\n");
        expect(normalizeLineEndings(input)).toBe(input);
    });

    it("leaves binary content untouched", () => {
        // A PNG header, whose byte 4 is the NUL that marks the content as binary, followed by
        // pixel data that happens to contain a CRLF pair.
        const input = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x0d, 0x0a, 0xff]);
        expect(normalizeLineEndings(input)).toBe(input);
    });

    it("normalizes content whose NUL sits past the 8000-byte detection window", () => {
        const prefix = "a".repeat(8000);
        const input = encoder.encode(`${prefix}\r\n\0`);
        expect(decoder.decode(normalizeLineEndings(input))).toBe(`${prefix}\n\0`);
    });
});

describe("translated help", () => {
    it("marks changed sources without modifying the saved translation hash", async () => {
        const temp = await mkdtemp(join(tmpdir(), "trilium-help-"));
        const ru = join(temp, "ru");
        const source = "User Guide/Example.md";
        const english = "An example.\n";
        const hash = createHash("sha256").update(english).digest("hex");
        const hashes = JSON.stringify({ [source]: hash });
        const hashFile = join(ru, ".translation-hashes.json");
        const out = join(temp, "out.json");
        const meta = {
            files: [ {
                noteId: "root", dirFileName: "User Guide", attributes: [],
                children: [ {
                    noteId: "test", title: "Пример", type: "text", attributes: [],
                    dataFileName: "Example.md", children: []
                } ]
            } ]
        };
        try {
            for (const dir of [ temp, ru ]) {
                await mkdir(join(dir, "User Guide"), { recursive: true });
            }
            await writeFile(join(ru, "!!!meta.json"), JSON.stringify(meta));
            await writeFile(hashFile, hashes);
            await writeFile(join(ru, source), "Русский текст.");
            await writeFile(join(temp, source), "An example.\r\n");
            await writeHelpArtifacts(ru, undefined, out, undefined, temp, "ru");
            expect(await readFile(out, "utf8")).not.toContain("help-outdated-banner");

            await writeFile(join(temp, source), "Changed.");
            await writeHelpArtifacts(ru, undefined, out, undefined, temp, "ru");
            const html = JSON.parse(await readFile(out, "utf8"))._help_test;
            expect(html).toContain("help-outdated-banner");
            expect(html).toContain("#help-locale:_help_test:en");
            expect(html).toContain("Открыть актуальную английскую версию");
            expect(html).toContain("Русский текст.");
            expect(await readFile(hashFile, "utf8")).toBe(hashes);
        } finally {
            await rm(temp, { recursive: true, force: true });
        }
    });
});
