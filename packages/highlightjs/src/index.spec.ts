import { type MimeType, resolveEnabledMimeTypes } from "@triliumnext/commons";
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

    it("detects INI, and reads other code as it does without INI", async () => {
        const mimeTypes = resolveEnabledMimeTypes(null).filter(({ enabled }) => enabled);
        await loadGrammars(mimeTypes);
        const ini = "[server]\nhost = example.com\nport = 8080\n";
        expect(detectLanguage(ini, toMimeTypes("text/x-python", "text/x-ini"))).toBe("text-x-ini");
        expect(detectLanguage(ini, mimeTypes)).toBe("text-x-ini");

        const others = mimeTypes.filter(({ mime }) => mime !== "text/x-ini");
        for (const code of [
            PYTHON,
            "const port = 8080;\nfunction start() {\n    return server.listen(port);\n}\n",
            "SELECT noteId, title FROM notes WHERE isDeleted = 0 ORDER BY title;\n",
            "server:\n  host: 0.0.0.0\n  port: 8080\nlogging:\n  level: info\n"
        ]) {
            expect(detectLanguage(code, mimeTypes), code).toBe(detectLanguage(code, others));
        }
    });

    it("reads only the first 2,000 characters of long code", async () => {
        const mimeTypes = toMimeTypes("text/x-python");
        await loadGrammars(mimeTypes);
        const blankLines = (count: number) => "\n".repeat(count);

        expect(detectLanguage(blankLines(1900) + PYTHON, mimeTypes)).toBe("text-x-python");
        expect(detectLanguage(blankLines(2000) + PYTHON, mimeTypes)).toBeNull();
    });
});
