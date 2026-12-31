import i18next from "i18next";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import becca from "../becca/becca.js";
import BAttachment from "../becca/entities/battachment.js";
import type BNote from "../becca/entities/bnote.js";
import { buildVisibleScriptBundle } from "../share/froca_payload.js";
import bulkActions from "./bulk_actions.js";
import config from "./config.js";
import { getContext } from "./context.js";
import { getLog } from "./log.js";
import noteService from "./notes.js";
import {
    collectChannel, getFrontendBundle, getScriptChannel
} from "./notifications/channels/script_channels.js";
import protectedSession from "./protected_session.js";
import scriptService, { executeBundle, getScriptBundle } from "./script.js";
import { readTranslationFile } from "./script_translations.js";
import { getSql } from "./sql/index.js";

const FRONTEND = "application/javascript;env=frontend";
const BACKEND = "application/javascript;env=backend";
const SCRIPT = `
const t = api.useCustomTranslations({
    en: "translation.json", // Using a JSON from attachments
    de: "translation-de.json",
    'es': "rel:spanishTranslation" // Isn't "an attachment": a relation
}, "en");
return t("greet", { name: "A/B" });`;

const inContext = <T>(callback: () => T) => getContext().init(callback);

function createNote(title: string, content: string, mime: string, parentNoteId = "root") {
    return noteService.createNewNote({ parentNoteId, title, content, type: "code", mime }).note;
}

function attach(note: BNote, title: string, content: string, mime = "application/json") {
    note.saveAttachment({ role: "file", mime, title, content });
}

function createScript(mime: string, content = SCRIPT) {
    const note = createNote("Script", content, mime);
    attach(note, "translation.json", "{ \"greet\": \"Hello, {{name}}!\" }");
    attach(note, "translation-de.json", "{ \"greet\": \"Hallo, {{name}}!\" }");
    attach(note, "data.json", "[ 1, 2, 3 ]");
    const spanish =
        createNote("Spanish", "{ \"greet\": \"¡Hola, {{name}}!\" }", "application/json");
    note.setRelation("spanishTranslation", spanish.noteId);
    return { note, spanish };
}

function getFiles(note: BNote) {
    return scriptService.getScriptBundleForFrontend(note)?.translations?.[note.noteId] ?? {};
}

/** The names that a script gets files for, or the reasons why not. */
function findNames(code: string) {
    return Object.keys(getFiles(createNote("Script", code, FRONTEND)));
}

describe("translations of scripts", () => {
    const isEnabled = config.Security.backendScriptingEnabled;
    let language = "en";

    beforeAll(() => {
        config.Security.backendScriptingEnabled = true;
    });

    afterAll(() => {
        config.Security.backendScriptingEnabled = isEnabled;
    });

    beforeEach(() => {
        vi.restoreAllMocks();
        language = "en";
        vi.spyOn(i18next, "language", "get").mockImplementation(() => language);
    });

    describe("in a backend script", () => {
        const run = (note: BNote) => {
            const bundle = getScriptBundle(note, true, "backend");
            return bundle && executeBundle(bundle);
        };

        it("reads the file of the display language", () => inContext(() => {
            const { note } = createScript(BACKEND);
            const texts = [ "en", "de", "es", "ro" ].map((id) => {
                language = id;
                return run(note);
            });
            expect(texts).toEqual([ "Hello, A/B!", "Hallo, A/B!", "¡Hola, A/B!", "Hello, A/B!" ]);
        }));

        it("gives each module the files of its own note", () => inContext(() => {
            const { note } = createScript(BACKEND, `
                const t = api.useCustomTranslations({ en: "translation.json" });
                return [ t("greet", { name: "Ada" }), Helper.name() ];`);
            const helper = createNote("Helper", `
                const t = api.useCustomTranslations({ en: "translation.json" });
                exports.name = () => t("name");`, BACKEND, note.noteId);
            attach(helper, "translation.json", "{ \"name\": \"Helper text\" }");
            expect(run(note)).toEqual([ "Hello, Ada!", "Helper text" ]);
        }));

        it("works in the backend part of a frontend script", () => inContext(() => {
            const { note } = createScript(FRONTEND, "");
            language = "de";
            const func = `(name) => api.useCustomTranslations({
                en: "translation.json", de: "translation-de.json"
            })("greet", { name })`;
            expect(scriptService.executeScript(
                func, [ "Ada" ], note.noteId, note.noteId, "notes", note.noteId, becca
            )).toBe("Hallo, Ada!");
        }));

        it("tells what is wrong with a file", () => inContext(() => {
            const { note, spanish } = createScript(BACKEND);
            const read = (name: string) => () => readTranslationFile(note, name);
            expect(read("none.json")).toThrow("Translation file \"none.json\" not found: "
                + "the script note has no such attachment.");
            expect(read("rel:none")).toThrow("Translation file \"rel:none\" not found: "
                + "the script note has no such relation to a note.");
            note.saveAttachment({
                role: "file", mime: "image/png", title: "logo.png", content: new Uint8Array([ 1 ])
            });
            expect(read("logo.png")).toThrow("Translation file \"logo.png\" is not a text file.");

            getSql().execute("DELETE FROM blobs WHERE blobId = ?", [ spanish.blobId ]);
            expect(read("rel:spanishTranslation")).toThrow("Translation file "
                + "\"rel:spanishTranslation\" is not synced to this device yet.");
            spanish.isProtected = true;
            vi.spyOn(protectedSession, "isProtectedSessionAvailable").mockReturnValue(false);
            expect(read("rel:spanishTranslation"))
                .toThrow("Translation file \"rel:spanishTranslation\" is protected.");

            // The script goes on in the fallback language, and its log says why.
            language = "es";
            const log = vi.spyOn(getLog(), "info").mockImplementation(() => {});
            expect(run(note)).toBe("Hello, A/B!");
            expect(log.mock.calls.flat().join("\n"))
                .toContain("Translation file \"rel:spanishTranslation\" is protected.");
        }));

        it("reads the files of each note that a bulk action changes", () => inContext(() => {
            const { note } = createScript("text/plain", "");
            const other = createNote("Other", "", "text/plain");
            const run = (list: string) => {
                const script =
                    `note.setLabel("result", api.useCustomTranslations(${list})("greet"));`;
                bulkActions.executeActions(
                    [ { name: "executeScript", script } ], [ note.noteId, other.noteId ]);
                return [ note, other ].map((target) => target.getLabelValue("result"));
            };
            expect(run(`{ en: "translation.json" }`)).toEqual([ "Hello, {{name}}!", null ]);
            expect(run(`{ en: { greet: "Hi" } }`)).toEqual([ "Hi", "Hi" ]);
        }));

        it("reads Trilium's own texts, without escaping the values", () => inContext(() => {
            const note = createNote("App texts", `return [
                api.getAppTranslation("weekdays.monday"),
                api.getAppTranslation("none", { defaultValue: "{{text}}", text: "<b>'a'</b>" }),
                api.getCurrentLanguage()
            ];`, BACKEND);
            vi.restoreAllMocks();
            expect(run(note)).toEqual([ "Monday", "<b>'a'</b>", "en" ]);
            vi.spyOn(i18next, "language", "get").mockReturnValue("pt_br");
            expect(run(note)?.[2]).toBe("pt-BR");
        }));
    });

    describe("in a frontend bundle", () => {
        it("sends the files that the script names after a language", () => inContext(() => {
            const { note } = createScript(FRONTEND);
            expect(getFiles(note)).toEqual({
                "translation.json": "{ \"greet\": \"Hello, {{name}}!\" }",
                "translation-de.json": "{ \"greet\": \"Hallo, {{name}}!\" }",
                "rel:spanishTranslation": "{ \"greet\": \"¡Hola, {{name}}!\" }"
            });
        }));

        it("sends nothing for a script without translations", () => inContext(() => {
            const { note } = createScript(FRONTEND, `const files = { en: "translation.json" };`);
            const bundle = scriptService.getScriptBundleForFrontend(note);
            expect(bundle?.translations).toBeUndefined();
            expect(JSON.stringify(bundle)).not.toContain("translations");
        }));

        it("reads the names from JSX and from a list in a variable", () => inContext(() => {
            const { note } = createScript("text/jsx", `
                import { useCustomTranslations } from "trilium:api";
                const files = { "en": "translation.json", 'zh-Hans': 'data.json' };
                const t = useCustomTranslations(files, "en");
                export default () => <p>{t("greet", { name: "Ada" })}</p>;`);
            expect(Object.keys(getFiles(note))).toEqual([ "translation.json", "data.json" ]);
        }));

        it("sends each note only the files that its own code names", () => inContext(() => {
            const { note } = createScript(FRONTEND);
            const child = createNote("Child", "exports.x = 1;", FRONTEND, note.noteId);
            const library = createNote("Library",
                `exports.t = api.useCustomTranslations({ en: "translation.json" });`,
                FRONTEND, note.noteId);
            const markup = createNote("Markup", SCRIPT, "text/html", note.noteId);
            for (const owner of [ child, library, markup ]) {
                attach(owner, "translation.json", `{ "greet": "${owner.title}" }`);
            }

            const { translations } = scriptService.getScriptBundleForFrontend(note) ?? {};
            expect(Object.keys(translations ?? {})).toEqual([ note.noteId, library.noteId ]);
            expect(translations?.[library.noteId])
                .toEqual({ "translation.json": "{ \"greet\": \"Library\" }" });
        }));

        it("finds the names in the list alone, as JavaScript reads them", () => inContext(() => {
            const call = (list: string) => findNames(`api.useCustomTranslations(${list}, "en");`);

            expect(findNames(`const source = { url: "data.json", en: "x.json" };
                api.useCustomTranslations({ en: "a.json" })("key", { de: "y.json" });`))
                .toEqual([ "a.json" ]);
            expect(call(`{ en: 'it\\'s.json', de: "\\u00fc\\u{0001F600}\\x21\\
.json", fr: \`c.json\`, es: "d\\\r\n.json" }`))
                .toEqual([ "it's.json", "ü😀!.json", "c.json", "d.json" ]);
            expect(call(`/* The texts */ { // {
                "en": /* } */ "a.json", // de: "b.json",
                ...more, fr, [name]: "c" + ".json",
                it: { a: 1, url: "d.json", b: 2 }, es: \`\${x}.json\`,
                ro: isNew ? "e.json" : "f.json", pl: get("g.json"), uk: name, tr: "i" + ".json",
                sv: \`{\`, ja: "h.json",
            }`)).toEqual([ "a.json", "{", "h.json" ]);
            // The script reports the wrong codes itself. The fallback comes first.
            expect(call(`{ d: "a.json", e: "c.json", en: "b.json" }`))
                .toEqual([ "b.json", "a.json", "c.json" ]);
        }));

        it("finds no names in comments, strings and other code", () => inContext(() => {
            const example = `api.useCustomTranslations({ en: "no.json" })`;
            expect(findNames(`
                // ${example}
                /* ${example} */
                const help = 'Call ${example}', more = \`${example}\`, pattern = /'${"\\/"}"/;
                other.push({ en: "no.json" }); await 1;
                const t = ${example.replace("no", "yes")};
                return help;`)).toEqual([ "yes.json" ]);
            for (const code of [ "useCustomTranslations", "useCustomTranslations(files)",
                "useCustomTranslations({ en: \"a.json\" }",
                "useCustomTranslations(get(\"a.json\"))",
                "useCustomTranslations({ en: \"\\u{FFFFFFF}\" })",
                "const use = api.useCustomTranslations; { en: \"no.json\" }" ]) {
                expect(findNames(code)).toEqual([]);
            }

            // The text in JSX is no code either.
            const { note } = createScript("text/jsx", `
                export default () => <p title="it's">Isn't {t("a")} "{${example}}" //</p>;
                api.useCustomTranslations({ de: <b>(</b>, en: "a.json" });`);
            expect(Object.keys(getFiles(note))).toEqual([ "no.json", "a.json" ]);
        }));

        it("reads the whole argument of the function itself", () => inContext(() => {
            // Only Trilium's function counts: by its name, or as a member of `api`.
            expect(findNames(`other.useCustomTranslations({ en: "no.json" });
                other?.useCustomTranslations({ en: "no.json" });
                api.useCustomTranslations[{ en: "no.json" }];
                this.api.useCustomTranslations({ en: "no.json" });
                api?.useCustomTranslations({ en: "a.json" });`)).toEqual([ "a.json" ]);

            const config = `const config = { en: "no.json", files: { en: "no.json" } };`;
            for (const argument of [ "config.files", "config && other", "config()", "[ config ]",
                `{ en: "no.json", x }.files`, `{ en: "no.json", x } && other`, "", "...config" ]) {
                expect(findNames(`${config} api.useCustomTranslations(${argument});`)).toEqual([]);
            }
            expect(findNames(`const files = { en: "no.json", x }.other;
                const more = { en: "no.json", x } || x;
                api.useCustomTranslations(files); api.useCustomTranslations(more);`)).toEqual([]);

            // Parentheses change nothing.
            for (const code of [ `api.useCustomTranslations(({ en: ("a.json") }), ("en"))`,
                `const files = (({ en: "a.json" })); api.useCustomTranslations((files))`,
                `const files = { en: "a.json" }\napi.useCustomTranslations(files)` ]) {
                expect(findNames(code)).toEqual([ "a.json" ]);
            }
            expect(findNames(`api.useCustomTranslations((x)({ en: "no.json" })(y))`)).toEqual([]);
        }));

        it("knows Trilium's function from others with its name", () => inContext(() => {
            const call = `useCustomTranslations({ en: "a.json" });`;
            for (const code of [
                `const { log, useCustomTranslations } = api; ${call}`,
                `const { useCustomTranslations, ...rest } = (api); (() => { ${call} })();`,
                `const { useCustomTranslations = 1, a: { b } } = api; ${call}`,
                `const useCustomTranslations = api.useCustomTranslations; ${call}`,
                `let api2 = api; { const api = 1; } api.${call}`,
                `function show(api) { api.log(); } api.${call}`
            ]) {
                expect([ code, findNames(code) ]).toEqual([ code, [ "a.json" ] ]);
            }
            for (const code of [
                call, `function useCustomTranslations() {} ${call}`,
                `function f(api) { api.${call} }`,
                `function f(useCustomTranslations) { ${call} }`, `const api = other; api.${call}`,
                `const { useCustomTranslations } = other; ${call}`,
                `const { log: useCustomTranslations } = api; ${call}`,
                `const { a: { useCustomTranslations } } = api; ${call}`,
                `function f({ useCustomTranslations }) { ${call} }`,
                `const useCustomTranslations = other.useCustomTranslations; ${call}`,
                `{ const { useCustomTranslations } = api; } ${call}`,
                `{ const api = other; const { useCustomTranslations } = api; ${call} }`,
                `{ const api = other, useCustomTranslations = api.useCustomTranslations; ${call} }`
            ]) {
                expect([ code, findNames(code) ]).toEqual([ code, [] ]);
            }

            const findInJsx = (code: string) =>
                Object.keys(getFiles(createNote("Script", code, "text/jsx")));
            for (const code of [
                `import { log, useCustomTranslations } from "trilium:api"; ${call}`,
                `import api, { useCustomTranslations } from 'trilium:api'; ${call}`,
                `import * as api from "trilium:api"; api.${call}`
            ]) {
                expect([ code, findInJsx(code) ]).toEqual([ code, [ "a.json" ] ]);
            }
            for (const code of [
                `import { useCustomTranslations } from "trilium:preact"; ${call}`,
                `import { log as useCustomTranslations } from "trilium:api"; ${call}`,
                `import useCustomTranslations from "trilium:api"; ${call}`,
                `import api from "trilium:preact"; api.${call}`,
                `function f(api) { api.${call} } import { log } from "trilium:api";`
            ]) {
                expect([ code, findInJsx(code) ]).toEqual([ code, [] ]);
            }
        }));

        it("follows another name of Trilium's function", () => inContext(() => {
            const call = `translate({ en: "a.json" });`;
            const find = (code: string, mime: string) =>
                Object.keys(getFiles(createNote("Script", code, mime)));
            for (const [ mime, code ] of [
                [ "text/jsx", `import { useCustomTranslations as translate } from "trilium:api";` ],
                [ "text/jsx", `import api, { log, useCustomTranslations as translate, showError }
                    from "trilium:api";` ],
                [ FRONTEND, `const { useCustomTranslations: translate } = api;` ],
                [ FRONTEND, `const { log, useCustomTranslations: translate = 1, a: { b } } = api;` ],
                [ FRONTEND, `const translate = api.useCustomTranslations;` ],
                [ FRONTEND, `const log = api.log, translate = (api.useCustomTranslations);` ]
            ]) {
                expect([ code, find(`${code} ${call}`, mime) ]).toEqual([ code, [ "a.json" ] ]);
                // An inner variable hides the name, and a member with this name is another function.
                for (const other of [ `{ const translate = other; ${call} }`,
                    `function f(translate) { ${call} }`, `other.${call}`, `api.${call}` ]) {
                    expect([ code, other, find(`${code} ${other}`, mime) ])
                        .toEqual([ code, other, [] ]);
                }
            }
            for (const [ mime, code ] of [
                [ "text/jsx", `import { useCustomTranslations as translate } from "other";` ],
                [ "text/jsx", `import { useCustomTranslations, translate } from "trilium:api";` ],
                [ "text/jsx", `import { useCustomTranslations, log as translate }
                    from "trilium:api";` ],
                [ "text/jsx", `import translate, { useCustomTranslations } from "trilium:api";` ],
                [ FRONTEND, `const { useCustomTranslations, translate } = api;` ],
                [ FRONTEND, `const { useCustomTranslations, log: translate } = api;` ],
                [ FRONTEND, `const { useCustomTranslations: translate } = other;` ],
                [ FRONTEND, `const { a: { useCustomTranslations: translate } } = api;` ],
                [ FRONTEND, `const translate = other.useCustomTranslations;` ],
                [ FRONTEND, `const api = other, translate = api.useCustomTranslations;` ]
            ]) {
                expect([ code, find(`${code} ${call}`, mime) ]).toEqual([ code, [] ]);
            }
        }));

        it("takes the last value of a language, as JavaScript does", () => inContext(() => {
            expect(findNames(`api.useCustomTranslations({
                en: "no.json", de: "no.json", "en": "a.json", de: get(), fr: "b.json", fr: "b.json"
            });`)).toEqual([ "a.json", "b.json" ]);
            // Two spellings of a language are one.
            const find = (list: string) =>
                findNames(`api.useCustomTranslations(${list}, "zh-CN");`);
            expect(find(`{ cn: "no.json", "zh-CN": "a.json" }`)).toEqual([ "a.json" ]);
            expect(find(`{ "zh-cn": "no.json", cn: "a.json" }`)).toEqual([ "a.json" ]);
            expect(find(`{ cn: "no.json", "zh-CN": { greet: "你好" } }`)).toEqual([]);
            // An equal key keeps the place of the first one.
            expect(find(`{ cn: "no.json", "zh-CN": "a.json", cn: "no.json" }`))
                .toEqual([ "a.json" ]);
        }));

        it("finds the names in the variable that a call means", () => inContext(() => {
            const find = (code: string) => findNames(code).sort();
            expect(find(`const $files = { en: "a.json" };
                other.$files = { en: "no.json" }; function f(files) { return $files; }
                const t = api.useCustomTranslations($files);`)).toEqual([ "a.json" ]);
            // An inner variable hides the outer one, also a parameter without a value.
            expect(find(`const files = { en: "outer.json" };
                if (x) { const files = { en: "inner.json" }; api.useCustomTranslations(files); }
                function make(files) { return api.useCustomTranslations(files); }`))
                .toEqual([ "inner.json" ]);
            expect(find(`const files = { en: "outer.json" };
                function f() {
                    if (x) { const files = { en: "no.json" }; }
                    api.useCustomTranslations(files);
                }`)).toEqual([ "outer.json" ]);
            expect(find(`{ const files = { en: "inner.json" }; api.useCustomTranslations(files); }
                const files = { en: "outer.json" };`)).toEqual([ "inner.json" ]);
            // Only an object that is the first value counts.
            for (const code of [ `let files; { en: "no.json" }`,
                `const files = get(), a = "no.json", b = 1;` ]) {
                expect(find(`${code} api.useCustomTranslations(files);`)).toEqual([]);
            }
            // `var` belongs to its function, not to the block, and can be there twice.
            expect(find(`var files = { en: "a.json" }; if (x) { var files = { en: "b.json" }; }
                api.useCustomTranslations(files);`)).toEqual([ "a.json", "b.json" ]);
            expect(find(`const files = { en: "no.json" };
                function f() {
                    { var files = { en: "a.json" }; }
                    api.useCustomTranslations(files);
                }`)).toEqual([ "a.json" ]);
        }));

        it("sends the files of a backend script that runs a function in the page", () =>
            inContext(() => {
                const { note } = createScript(BACKEND, "");
                const func = `() => api.useCustomTranslations({ en: "translation.json" })("greet")`;
                const bundle = scriptService.getScriptBundleForFrontend(note, func, []);
                expect(Object.keys(bundle?.translations?.[note.noteId] ?? {}))
                    .toEqual([ "translation.json" ]);
                // The content of the note does not run then.
                note.setContent(SCRIPT);
                expect(scriptService.getScriptBundleForFrontend(note, "() => 1", [])?.translations)
                    .toBeUndefined();
            }));

        it("sends the reason for a file that it cannot send", () => inContext(() => {
            const { note, spanish } = createScript(FRONTEND, `
                const t = api.useCustomTranslations({
                    en: "translation.json", fr: "picture.png", it: "none.json",
                    es: "rel:spanishTranslation", ro: "rel:none"
                });`);
            const content = new Uint8Array([ 1, 2 ]);
            note.saveAttachment({ role: "file", mime: "image/png", title: "picture.png", content });
            spanish.isProtected = true;
            vi.spyOn(protectedSession, "isProtectedSessionAvailable").mockReturnValue(false);

            const error = (text: string) => ({ error: `Translation file ${text}` });
            expect(getFiles(note)).toEqual({
                "translation.json": "{ \"greet\": \"Hello, {{name}}!\" }",
                "picture.png": error("\"picture.png\" is not a text file."),
                "none.json": error(
                    "\"none.json\" not found: the script note has no such attachment."),
                "rel:spanishTranslation": error(
                    "\"rel:spanishTranslation\" is protected. Enter the protected session."),
                "rel:none": error(
                    "\"rel:none\" not found: the script note has no such relation to a note.")
            });
        }));

        it("sends 2 MB at most, in bytes, and does not read what is larger", () => inContext(() => {
            const { note } = createScript(FRONTEND, `
                api.useCustomTranslations({ en: "en.json", de: "de.json", fr: "fr.json" });`);
            const helper = createNote("Helper",
                `api.useCustomTranslations({ en: "en.json", de: "de.json" });`,
                FRONTEND, note.noteId);
            // Two bytes for each character: 1.4 MB, 1.4 MB and 0.2 MB.
            const long = "é".repeat(700_000), short = "é".repeat(100_000);
            for (const [ title, content ] of Object.entries({ en: long, de: long, fr: short })) {
                attach(note, `${title}.json`, content);
            }
            attach(helper, "en.json", long);
            attach(helper, "de.json", short);

            const read = vi.spyOn(BAttachment.prototype, "getContent");
            const { translations } = scriptService.getScriptBundleForFrontend(note) ?? {};
            const tooLarge = (name: string) => ({
                error: `Translation file "${name}" is too large. The files of a script can have `
                    + "2 MB together."
            });
            expect(translations?.[note.noteId])
                .toEqual({ "en.json": long, "de.json": tooLarge("de.json"), "fr.json": short });
            expect(translations?.[helper.noteId])
                .toEqual({ "en.json": tooLarge("en.json"), "de.json": short });
            expect(read).toHaveBeenCalledTimes(3);
        }));

        it("shows a visitor of a shared page no note that isn't shared", () => inContext(() => {
            const { note, spanish } = createScript(FRONTEND);
            const getSpanish = (isVisible: (noteId: string) => boolean) =>
                buildVisibleScriptBundle(note, isVisible)
                    ?.translations?.[note.noteId]?.["rel:spanishTranslation"];

            expect(getSpanish(() => true)).toBe("{ \"greet\": \"¡Hola, {{name}}!\" }");
            spanish.isProtected = true;
            expect(getSpanish((noteId) => noteId !== spanish.noteId)).toEqual({
                error: "The note of translation file \"rel:spanishTranslation\" is not published. "
                    + "Share or export it with the script, or use an attachment."
            });
        }));

        it("sends the other files if a content has not arrived yet", () => inContext(() => {
            const { note, spanish } = createScript(FRONTEND);
            getSql().execute("DELETE FROM blobs WHERE blobId = ?", [ spanish.blobId ]);
            expect(getFiles(note)).toMatchObject({
                "translation.json": expect.any(String), "translation-de.json": expect.any(String),
                "rel:spanishTranslation": {
                    error: "Translation file \"rel:spanishTranslation\" is not synced to this "
                        + "device yet."
                }
            });
        }));

        it("sends the files with a notification channel, whose review they don't change", () =>
            inContext(() => {
                const { note } = createScript(FRONTEND);
                note.setLabel("notificationChannel");
                note.setRelation("configWidget", createScript("text/jsx").note.noteId);
                const collect = () => {
                    const channel = getScriptChannel(note.noteId);
                    const collected = channel && collectChannel(channel);
                    if (!collected) {
                        throw new Error("No channel");
                    }
                    return collected;
                };

                const { revision } = collect();
                attach(note, "translation-fr.json", "{}");
                expect(collect().revision).toBe(revision);
                for (const part of [ "script", "configWidget" ] as const) {
                    const { noteId, translations } = getFrontendBundle(collect(), part) ?? {};
                    expect(Object.keys(translations?.[noteId ?? ""] ?? {})).toHaveLength(3);
                }
            }));

        it("sends the fallback files of all notes before the others", () => inContext(() => {
            const large = "x".repeat(2 * 1024 * 1024 - 1), small = "{}";
            const isLarge = { error: expect.stringContaining("is too large") };
            const setup = (code: string, childCode: string) => {
                const note = createNote("Script", code, FRONTEND);
                const child = createNote("Child", childCode, FRONTEND, note.noteId);
                for (const owner of [ note, child ]) {
                    attach(owner, "de.json", large);
                    attach(owner, "en.json", small);
                }
                const { translations } = scriptService.getScriptBundleForFrontend(note) ?? {};
                return [ translations?.[note.noteId], translations?.[child.noteId] ];
            };

            for (const [ list, fallback ] of [
                [ `{ de: "de.json", en: "en.json" }`, "" ],
                [ `{ de: "de.json", 'EN': "en.json" }`, "," ],
                [ `{ de: "de.json", pt_br: "en.json" }`, `, "pt-BR"` ],
                [ `{ "de": "de.json", "en-GB": "en.json", "en": "en.json" }`, `, 'en',` ],
                [ `{ "de": "de.json", "en": "en.json", "en-GB": "en.json" }`, "" ],
                [ `{ de: "de.json", en: "en.json" }`, ", undefined" ],
                [ `{ de: "de.json", pt_br: "de.json", "pt-BR": "en.json" }`, `, "pt-br"` ],
                // The first file is not used, so it takes no space.
                [ `{ en: "de.json", en: "en.json", de: "de.json" }`, "" ]
            ]) {
                const code = `api.useCustomTranslations(${list}${fallback});`;
                const inVariable =
                    `const files = ${list}; api.useCustomTranslations(files${fallback});`;
                const expected = { "en.json": small, "de.json": isLarge };
                expect(setup(code, inVariable)).toEqual([ expected, expected ]);
                expect(setup(inVariable, "")).toEqual([ expected, undefined ]);
            }
            // A call of another function takes no space.
            for (const other of [
                `(useCustomTranslations) => { useCustomTranslations({ en: "de.json" }); };`,
                `(api) => { api.useCustomTranslations({ en: "de.json" }); };`
            ]) {
                const code = `${other} api.useCustomTranslations({ en: "en.json" });`;
                expect(setup(code, "")[0]).toEqual({ "en.json": small });
            }
            // A large fallback takes the space. If the code computes it, the order counts.
            const german = `api.useCustomTranslations({ en: "en.json", de: "de.json" }, "de");`;
            expect(setup(german, "")[0]).toEqual({ "en.json": isLarge, "de.json": large });
            for (const [ parameter, fallback ] of [
                [ "", "language" ], [ "", `undefined || "de"` ], [ "undefined", "undefined" ]
            ]) {
                const unknown = `(function (${parameter}) {
                    api.useCustomTranslations({ de: "de.json", en: "en.json" }, ${fallback});
                })("de");`;
                expect(setup(unknown, unknown)).toEqual([
                    { "de.json": large, "en.json": isLarge },
                    { "de.json": isLarge, "en.json": isLarge }
                ]);
            }
        }));
    });
});
