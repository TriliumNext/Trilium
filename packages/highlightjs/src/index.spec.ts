import type { MimeType } from "@triliumnext/commons";
import hljs from "highlight.js/lib/core";
import { describe, expect, it } from "vitest";

import { detectLanguage, loadGrammars } from "./index.js";

const toMimeTypes = (...mimes: string[]): MimeType[] =>
    mimes.map((mime) => ({ title: mime, mime, enabled: true }));

const PYTHON = "def greet(name):\n    return f\"Hello, {name}\"\n";

describe("loadGrammars", () => {
    it("registers each grammar once, under the language of a code block", async () => {
        await loadGrammars(toMimeTypes("application/json", "text/x-python"));
        const python = hljs.getLanguage("text-x-python");
        expect(python).toBeDefined();
        expect(hljs.getLanguage("application-json")).toBeDefined();

        await loadGrammars(toMimeTypes("text/x-python"));
        expect(hljs.getLanguage("text-x-python")).toBe(python);
    });

    it("skips the languages that highlight.js has no grammar for", async () => {
        // `null` in the table, and not in it.
        await loadGrammars(toMimeTypes("application/mbox", "text/x-later"));
        expect(hljs.getLanguage("application-mbox")).toBeUndefined();
        expect(hljs.getLanguage("text-x-later")).toBeUndefined();
    });
});

describe("detectLanguage", () => {
    it("reads code as one of the given languages, or as none", async () => {
        const mimeTypes = toMimeTypes("text/x-python", "application/json", "application/mbox");
        await loadGrammars(mimeTypes);

        expect(detectLanguage(PYTHON, mimeTypes)).toBe("text-x-python");
        expect(detectLanguage(PYTHON, toMimeTypes("application/json"))).toBeNull();
        expect(detectLanguage(PYTHON, [])).toBeNull();
        expect(detectLanguage(" \n", mimeTypes)).toBeNull();
    });

    it("picks the first of the languages that share a grammar", async () => {
        const variants = [ "text/javascript", "application/javascript;env=backend" ];
        await loadGrammars(toMimeTypes(...variants));
        const code = "const total = items.filter((item) => item.price > 10);";

        expect(detectLanguage(code, toMimeTypes(...variants))).toBe("text-javascript");
        expect(detectLanguage(code, toMimeTypes(...variants.toReversed())))
            .toBe("application-javascript-env-backend");
    });

    it("reads only the first 2,000 characters of long code", async () => {
        const mimeTypes = toMimeTypes("text/x-python");
        await loadGrammars(mimeTypes);
        const blankLines = (count: number) => "\n".repeat(count);

        expect(detectLanguage(blankLines(1900) + PYTHON, mimeTypes)).toBe("text-x-python");
        expect(detectLanguage(blankLines(2000) + PYTHON, mimeTypes)).toBeNull();
    });
});
