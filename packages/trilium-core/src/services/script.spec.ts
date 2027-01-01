import { trimIndentation } from "@triliumnext/commons";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import becca from "../becca/becca.js";
import type BNote from "../becca/entities/bnote.js";
import { buildNote } from "../test/becca_easy_mocking.js";
import { expectCode } from "../test/keyring_contract.js";
import { MemoryKeyring } from "../test/memory_keyring.js";
import config from "./config.js";
import { getContext } from "./context.js";
import { createUnavailableKeyring, initKeyring } from "./keyring/keyring.js";
import { approvalStateName, scriptOwnerOf, serializeSecret } from "./keyring/script_secrets.js";
import { getNotificationService } from "./notifications/index.js";
import optionService from "./options.js";
import scriptService, {
    buildJsx, collectScriptRecord, describeScriptFailure, digestOfRecord, executeBundle,
    getScriptBundle, toBundle
} from "./script.js";
import ScriptContext from "./script_context.js";
import ws from "./ws.js";

vi.mock("./sql.js", () => {
    return {
        default: {
            transactional: (cb: Function) => {
                cb();
            },
            execute: () => {},
            replace: () => {},
            getMap: () => {}
        }
    };
});

vi.mock("./sql_init.js", () => {
    const mock = {
        initializeDb: () => {},
        dbReady: Promise.resolve()
    };
    return { default: mock, ...mock };
});

describe("Script", () => {
    // executeBundle enforces the backendScriptingEnabled security toggle (default false).
    const originalScriptingEnabled = config.Security.backendScriptingEnabled;

    beforeAll(() => {
        config.Security.backendScriptingEnabled = true;
    });

    afterAll(() => {
        config.Security.backendScriptingEnabled = originalScriptingEnabled;
    });

    beforeEach(() => {

        becca.reset();
        vi.spyOn(ws, "sendMessageToAllClients").mockImplementation(() => {}).mockClear();

        buildNote({ id: "root", title: "root" });
    });

    it("returns result from script", () => {
        getContext().init(() => {
            const result = executeBundle({
                script: `return "world";`,
                html: "",
            });
            expect(result).toBe("world");
        });
    });

    it("executes runOnFrontend from a backend script", () => {
        const note = buildNote({
            type: "code",
            mime: "application/javascript;env=backend",
            content: ""
        });

        getContext().init(() => {
            const bundle = getScriptBundle(note, true, "backend", [], `
                api.runOnFrontend(() => {
                    api.showMessage("Hello frontend");
                });
            `);
            expect(bundle).toBeDefined();
            executeBundle(bundle!);

            expect(ws.sendMessageToAllClients).toHaveBeenCalledOnce();
            expect(ws.sendMessageToAllClients).toHaveBeenCalledWith(
                expect.objectContaining({
                    type: "execute-script",
                    script: expect.stringContaining("Hello frontend")
                })
            );
        });
    });

    describe("dayjs in backend scripts", () => {
        // buildNote() is called inside beforeAll (not at describe-collection
        // time) so that the test setup's initializeCore() has run first.
        // buildNote generates random IDs via getCrypto(), which crashes with
        // "Crypto not initialized" if invoked during describe collection.
        let scriptNote: ReturnType<typeof buildNote>;

        beforeAll(() => {
            scriptNote = buildNote({
                type: "code",
                mime: "application/javascript;env=backend",
                content: ""
            });
        });

        it("dayjs is available", () => {
            getContext().init(() => {
                const bundle = getScriptBundle(scriptNote, true, "backend", [], `return api.dayjs().format("YYYY-MM-DD");`);
                expect(bundle).toBeDefined();
                const result = executeBundle(bundle!);
                expect(result).toMatch(/^\d{4}-\d{2}-\d{2}$/);
            });
        });

        it("dayjs is-same-or-before plugin exists", () => {
            getContext().init(() => {
                const bundle = getScriptBundle(scriptNote, true, "backend", [], `return api.dayjs("2023-10-01").isSameOrBefore(api.dayjs("2023-10-02"));`);
                expect(bundle).toBeDefined();
                const result = executeBundle(bundle!);
                expect(result).toBe(true);
            });
        });
    });
});

describe("getScriptBundle", () => {
    beforeEach(() => {
        becca.reset();
    });

    it("returns a bundle for a backend script", () => {
        const note = buildNote({
            type: "code",
            mime: "application/javascript;env=backend",
            content: "api.log('hello');"
        });

        const bundle = getScriptBundle(note, true, "backend");
        expect(bundle).toBeDefined();
        expect(bundle!.script).toContain("api.log('hello');");
        expect(bundle!.note).toBe(note);
        expect(bundle!.allNotes).toContain(note);
    });

    it("returns a bundle for a frontend script", () => {
        const note = buildNote({
            type: "code",
            mime: "application/javascript;env=frontend",
            content: "api.log('hello');"
        });

        const bundle = getScriptBundle(note, true, "frontend");
        expect(bundle).toBeDefined();
        expect(bundle!.script).toContain("api.log('hello');");
    });

    it("returns undefined for non-script notes", () => {
        const note = buildNote({ type: "text", content: "just text" });

        const bundle = getScriptBundle(note, true, "backend");
        expect(bundle).toBeUndefined();
    });

    it("skips child notes with mismatched script env", () => {
        const parent = buildNote({
            type: "code",
            mime: "application/javascript;env=backend",
            content: "api.log('backend');",
            children: [{
                type: "code",
                mime: "application/javascript;env=frontend",
                content: "api.log('frontend');"
            }]
        });

        const bundle = getScriptBundle(parent, true, "backend");
        expect(bundle).toBeDefined();
        expect(bundle!.script).toContain("api.log('backend');");
        expect(bundle!.script).not.toContain("api.log('frontend');");
    });

    it("builds an HTML bundle for an HTML note", () => {
        const note = buildNote({ type: "render", mime: "text/html", content: "<p>hi</p>" });

        const bundle = getScriptBundle(note, true, "frontend");
        expect(bundle).toBeDefined();
        expect(bundle?.html).toContain("<p>hi</p>");
    });

    it("throws when the note's content is not available (protected)", () => {
        const note = buildNote({ type: "code", mime: "application/javascript;env=backend", content: "" });
        note.isContentAvailable = () => false;

        expect(() => getScriptBundle(note)).toThrow(/protected/);
    });
});

describe("executeNote", () => {
    beforeEach(() => {
        becca.reset();
        vi.spyOn(ws, "sendMessageToAllClients").mockImplementation(() => {}).mockClear();
    });

    it("sends a toast when trying to execute a frontend script in the backend", () => {
        const note = buildNote({
            type: "code",
            mime: "application/javascript;env=frontend",
            content: "api.log('hello');"
        });

        scriptService.executeNote(note, {});
        expect(ws.sendMessageToAllClients).toHaveBeenCalledOnce();
        expect(ws.sendMessageToAllClients).toHaveBeenCalledWith(
            expect.objectContaining({ type: "toast" })
        );
    });

    it("throws when the note is protected and unavailable", () => {
        const note = buildNote({ type: "code", mime: "application/javascript;env=backend", content: "" });
        note.isContentAvailable = () => false;

        expect(() => scriptService.executeNote(note, {})).toThrow(/protected/);
    });
});

describe("getScriptBundleForFrontend", () => {
    beforeEach(() => {
        becca.reset();
        vi.spyOn(ws, "sendMessageToAllClients").mockImplementation(() => {}).mockClear();
    });

    it("returns a bundle with noteIds instead of note objects", () => {
        const note = buildNote({
            type: "code",
            mime: "application/javascript;env=frontend",
            content: "api.log('hello');"
        });

        const bundle = scriptService.getScriptBundleForFrontend(note);
        expect(bundle).toBeDefined();
        expect(bundle!.noteId).toBe(note.noteId);
        expect(bundle!.note).toBeUndefined();
        expect(bundle!.allNoteIds).toContain(note.noteId);
        expect(bundle!.allNotes).toBeUndefined();
    });

    it("returns undefined and sends a toast for backend scripts", () => {
        const note = buildNote({
            type: "code",
            mime: "application/javascript;env=backend",
            content: "api.log('hello');"
        });

        const bundle = scriptService.getScriptBundleForFrontend(note);
        expect(bundle).toBeUndefined();
        expect(ws.sendMessageToAllClients).toHaveBeenCalledOnce();
        expect(ws.sendMessageToAllClients).toHaveBeenCalledWith(
            expect.objectContaining({ type: "toast" })
        );
    });

    it("returns a bundle when a backend note uses runOnFrontend with an override script", () => {
        const note = buildNote({
            type: "code",
            mime: "application/javascript;env=backend",
            content: `
                api.runOnFrontend(() => {
                    api.showMessage("Hello frontend");
                });
            `
        });

        const frontendScript = `() => { api.showMessage("Hello frontend"); }`;
        const bundle = scriptService.getScriptBundleForFrontend(note, frontendScript);
        expect(bundle).toBeDefined();
        expect(bundle!.script).toContain("Hello frontend");
    });
});

describe("JSX building", () => {
    it("processes basic JSX", () => {
        const script = trimIndentation`\
            function MyComponent() {
                return <p>Hello world.</p>;
            }
        `;
        const expected = trimIndentation`\
            "use strict";function MyComponent() {
                return api.preact.h('p', null, "Hello world." );
            }
        `;
        expect(buildJsx(script).code).toStrictEqual(expected);
    });

    it("processes fragments", () => {
        const script = trimIndentation`\
            function MyComponent() {
                return <>
                    <p>Hi</p>
                    <p>there</p>
                </>;
            }
        `;
        const expected = trimIndentation`\
            "use strict";function MyComponent() {
                return api.preact.h(api.preact.Fragment, null
                    , api.preact.h('p', null, "Hi")
                    , api.preact.h('p', null, "there")
                );
            }
        `;
        expect(buildJsx(script).code).toStrictEqual(expected);
    });

    it("rewrites export", () => {
        const script = trimIndentation`\
            const { defineWidget } = api.preact;

            export default defineWidget({
                parent: "right-pane",
                render() {
                    return <></>;
                }
            });
        `;
        const expected = trimIndentation`\
            "use strict";Object.defineProperty(exports, "__esModule", {value: true});const { defineWidget } = api.preact;

            module.exports = defineWidget({
                parent: "right-pane",
                render() {
                    return api.preact.h(api.preact.Fragment, null);
                }
            });
        `;
        expect(buildJsx(script).code).toStrictEqual(expected);
    });

    it("rewrites React API imports", () => {
        const script = trimIndentation`\
            import { defineWidget, RightPanelWidget} from "trilium:preact";
            defineWidget({
                render() {
                    return <RightPanelWidget />;
                }
            });
        `;
        const expected = trimIndentation`\
            "use strict";const _triliumpreact = api.preact;
            _triliumpreact.defineWidget.call(void 0, {
                render() {
                    return api.preact.h(_triliumpreact.RightPanelWidget, null );
                }
            });
        `;
        expect(buildJsx(script).code).toStrictEqual(expected);
    });

    it("rewrites internal API imports", () => {
        const script = trimIndentation`\
            import { log } from "trilium:api";
            log("Hi");
        `;
        const expected = trimIndentation`\
            "use strict";const _triliumapi = api;
            _triliumapi.log.call(void 0, "Hi");
        `;
        expect(buildJsx(script).code).toStrictEqual(expected);
    });
});

describe("executeScript", () => {
    // executeScript funnels through executeBundle, which enforces backendScriptingEnabled.
    const originalScriptingEnabled = config.Security.backendScriptingEnabled;

    beforeAll(() => {
        config.Security.backendScriptingEnabled = true;
    });

    afterAll(() => {
        config.Security.backendScriptingEnabled = originalScriptingEnabled;
    });

    beforeEach(() => {
        becca.reset();
    });

    it("executes a frontend script excerpt in the backend context", () => {
        const note = buildNote({ type: "code", mime: "application/javascript;env=backend", content: "" });

        getContext().init(() => {
            const result = scriptService.executeScript(`() => "hello from excerpt"`, [], note.noteId, note.noteId, "notes", note.noteId, becca);
            expect(result).toBe("hello from excerpt");
        });
    });

    it("serializes params and passes them to the excerpt", () => {
        const note = buildNote({ type: "code", mime: "application/javascript;env=backend", content: "" });

        getContext().init(() => {
            const result = scriptService.executeScript(`(count, label) => label + ":" + (count + 1)`, [4, "n"], note.noteId, note.noteId, "notes", note.noteId, becca);
            expect(result).toBe("n:5");
        });
    });

    it("throws when the current note cannot be found", () => {
        getContext().init(() => {
            expect(() => scriptService.executeScript(`() => 1`, [], "missing", "missing", "notes", "missing", becca)).toThrow(/Cannot find note/);
        });
    });
});

describe("executeNoteNoException", () => {
    const originalScriptingEnabled = config.Security.backendScriptingEnabled;

    beforeAll(() => {
        config.Security.backendScriptingEnabled = true;
    });

    afterAll(() => {
        config.Security.backendScriptingEnabled = originalScriptingEnabled;
    });

    beforeEach(() => {
        becca.reset();
    });

    it("swallows runtime errors thrown by the script", () => {
        const note = buildNote({
            type: "code",
            mime: "application/javascript;env=backend",
            content: `throw new Error("boom");`
        });

        getContext().init(() => {
            expect(() => scriptService.executeNoteNoException(note, {})).not.toThrow();
        });
    });
});

describe("describeScriptFailure", () => {
    /** A failure as the bundle wraps one: the note it stands for, and what it wrapped. */
    const wrapped = (noteId: string, message: string, cause: unknown) =>
        Object.assign(new Error(message, { cause }), { scriptNoteId: noteId });

    it("answers the failure itself and the note nearest it", () => {
        const failure = new Error("Module 'axioss' could not be loaded.", { cause: new Error("Cannot find module") });
        const outer = wrapped("parent", "Load of script note \"Parent\" (parent) failed with: ...",
            wrapped("child", "Load of script note \"Child\" (child) failed with: ...", failure));

        expect(describeScriptFailure(outer)).toEqual({
            message: "Module 'axioss' could not be loaded.",
            noteId: "child"
        });
    });

    it("stops at the failure rather than at what the failure wrapped", () => {
        // Node answers a missing module with a require stack of Trilium's own files; the message
        // above it was written to keep that out of the way, so the walk must not go past it.
        const nodeError = new Error("Cannot find module 'x'\nRequire stack:\n- becca.ts");
        const failure = new Error("Module 'x' could not be loaded.", { cause: nodeError });

        expect(describeScriptFailure(wrapped("n1", "wrapped", failure)).message)
            .toBe("Module 'x' could not be loaded.");
    });

    it("answers a failure that was never wrapped, without a note", () => {
        expect(describeScriptFailure(new Error("scripting is disabled")))
            .toEqual({ message: "scripting is disabled" });
        expect(describeScriptFailure("just a string")).toEqual({ message: "just a string" });
    });

    it("survives a cycle in the chain", () => {
        const looped = wrapped("n1", "outer", undefined);
        looped.cause = looped;

        expect(describeScriptFailure(looped)).toEqual({ message: "outer", noteId: "n1" });
    });
});

describe("script bundles with child modules", () => {
    const originalScriptingEnabled = config.Security.backendScriptingEnabled;

    beforeAll(() => {
        config.Security.backendScriptingEnabled = true;
    });

    afterAll(() => {
        config.Security.backendScriptingEnabled = originalScriptingEnabled;
    });

    beforeEach(() => {
        becca.reset();
        vi.spyOn(ws, "sendMessageToAllClients").mockImplementation(() => {}).mockClear();
    });

    it("injects matching child notes as modules, skipping excluded children", () => {
        const parent = buildNote({
            type: "code",
            mime: "application/javascript;env=backend",
            content: "return helper.value + 1;",
            children: [
                {
                    title: "help-er",
                    type: "code",
                    mime: "application/javascript;env=backend",
                    content: "module.exports = { value: 41 };"
                },
                {
                    "title": "excluded",
                    "type": "code",
                    "mime": "application/javascript;env=backend",
                    "content": "throw new Error('should not be included');",
                    "#disableInclusion": ""
                }
            ]
        });

        const bundle = getScriptBundle(parent, true, "backend");
        expect(bundle?.script).toContain("function(exports, module, require, api, helper)");
        expect(bundle?.script).not.toContain("should not be included");
        expect(bundle?.allNotes?.map((n) => n.title)).toEqual([ "New note", "help-er" ]);

        getContext().init(() => {
            expect(scriptService.executeNote(parent, {})).toBe(42);
        });
    });

    it("collects the HTML of child notes", () => {
        const parent = buildNote({
            type: "code",
            mime: "application/javascript;env=frontend",
            content: "",
            children: [ { title: "markup", type: "file", mime: "text/html", content: "<b>child html</b>" } ]
        });

        const bundle = getScriptBundle(parent, true, "frontend");
        expect(bundle?.html).toBe("<b>child html</b>");
        expect(bundle?.allNotes?.map((n) => n.title)).toEqual([ "New note", "markup" ]);
    });

    it("runs a script whose children include HTML, passing only script children as modules", () => {
        const parent = buildNote({
            type: "code",
            mime: "application/javascript;env=backend",
            content: "return typeof markup + ':' + helper.value;",
            children: [
                { title: "markup", type: "file", mime: "text/html", content: "<b>child html</b>" },
                { title: "helper", type: "code", mime: "application/javascript;env=backend", content: "module.exports = { value: 7 };" }
            ]
        });

        const bundle = getScriptBundle(parent, true, "backend");
        expect(bundle?.html).toBe("<b>child html</b>");
        expect(bundle?.script).toContain("function(exports, module, require, api, helper)");
        getContext().init(() => {
            expect(scriptService.executeNote(parent, {})).toBe("undefined:7");
        });
    });

    it("returns a stub bundle for a note that is already part of the bundle", () => {
        const note = buildNote({ type: "code", mime: "application/javascript;env=backend", content: "return 1;" });

        const bundle = getScriptBundle(note, true, "backend", [ note.noteId ]);
        expect(bundle).toEqual({ note, script: "", html: "", allNotes: [ note ] });
    });

    it("builds the bundle of a record with the notes that its map of notes has", () => {
        const parent = buildNote({
            type: "code",
            mime: "application/javascript;env=backend",
            content: "return helper.value;",
            children: [ {
                title: "helper",
                type: "code",
                mime: "application/javascript;env=backend",
                content: "module.exports = { value: 7 };"
            } ]
        });
        const [ helper ] = parent.getChildNotes();
        const record = collectScriptRecord(parent, "backend");
        if (!record) throw new Error("expected a record");

        const notes = new Map<string, BNote | null>([
            [ parent.noteId, null ], [ helper.noteId, helper ]
        ]);
        expect(toBundle(record, notes, "backend")).toEqual({
            note: undefined,
            script: getScriptBundle(parent, true, "backend")?.script,
            html: "",
            allNotes: [ helper ],
            digest: digestOfRecord(record)
        });
        expect(toBundle(record, new Map(), "backend"))
            .toMatchObject({ note: undefined, allNotes: [] });
    });

    it("compiles a JSX note", () => {
        const note = buildNote({ type: "code", mime: "text/jsx", content: "return <p>hi</p>;" });

        const bundle = getScriptBundle(note, true, "frontend");
        expect(bundle?.script).toContain("api.preact.h('p'");
        expect(bundle?.script).toContain("return await ((async function(exports, module, require, api)");
    });

    it("does nothing for notes that are not a backend script, warning only for frontend scripts", () => {
        const textNote = buildNote({ type: "text", content: "hi" });
        const envlessScript = buildNote({ type: "code", mime: "application/javascript", content: "" });

        expect(scriptService.executeNote(textNote, {})).toBeUndefined();
        expect(scriptService.executeNote(envlessScript, {})).toBeUndefined();
        expect(ws.sendMessageToAllClients).not.toHaveBeenCalled();
    });

    it("gives no bundle for a note that is not a script", () => {
        const textNote = buildNote({ type: "text", content: "hi" });

        expect(scriptService.getScriptBundleForFrontend(textNote)).toBeUndefined();
        getContext().init(() => {
            expect(() => scriptService.executeScript("() => 1", [], textNote.noteId, textNote.noteId, "notes", textNote.noteId, becca))
                .toThrow(/Unable to determine script bundle/);
        });
    });

    it("passes function parameters through as source", () => {
        const note = buildNote({ type: "code", mime: "application/javascript;env=backend", content: "" });

        getContext().init(() => {
            const result = scriptService.executeScript("(fn) => fn(2)", [ "!@#Function: (x) => x * 10" ], note.noteId, note.noteId, "notes", note.noteId, becca);
            expect(result).toBe(20);
        });
    });
});

describe("names of child modules", () => {
    const originalScriptingEnabled = config.Security.backendScriptingEnabled;

    beforeAll(() => {
        config.Security.backendScriptingEnabled = true;
    });

    afterAll(() => {
        config.Security.backendScriptingEnabled = originalScriptingEnabled;
    });

    beforeEach(() => {
        becca.reset();
    });

    /** A script that returns the exports of its modules, read by name and through `require()`. */
    function buildParent(env: "backend" | "frontend", modules: [string, string | null][]) {
        const mime = `application/javascript;env=${env}`;
        const names = modules.flatMap(([ , name ]) => name ?? []);
        const requires = modules.map(([ title ]) => `require(${JSON.stringify(title)})`);
        return buildNote({
            type: "code",
            mime,
            content: `return {
                byName: [ ${names.join(", ")} ], byTitle: [ ${requires.join(", ")} ]
            };`,
            children: modules.map(([ title ]) => ({
                title, type: "code", mime, content: `module.exports = ${JSON.stringify(title)};`
            }))
        });
    }

    /** Runs a frontend bundle as `executeBundleWithoutErrorHandling()` of the client does. */
    function runFrontend(bundle: ReturnType<typeof getScriptBundle>) {
        return new Function(
            `"use strict"; const apiContext = this;
            return (async function() { ${bundle?.script}\r\n})();`
        ).call(new ScriptContext(bundle?.allNotes ?? [], {}));
    }

    it.each<[string, [string, string | null][]]>([
        [ "ASCII letters and digits, if they make a valid name", [
            [ "My Nice Note!", "MyNiceNote" ], [ "Отчёт v2", "v2" ], [ "café", "caf" ]
        ] ],
        [ "letters of any script, if nothing else is left", [
            [ "привет", "привет" ], [ "二〇二六年・日期", "二〇二六年日期" ], [ "हिन्दी", "हिन्दी" ]
        ] ],
        [ "letters of any script, if only digits are left", [
            [ "Дата 1", "Дата1" ], [ "Счёт 1", "Счёт1" ]
        ] ],
        [ "letters of any script, if the ASCII letters repeat", [
            [ "utils дат", "utilsдат" ], [ "utils строк", "utilsстрок" ], [ "utils", "utils" ]
        ] ],
        [ "letters of any script, if the ASCII letters are reserved", [
            [ "Шаблон api", "Шаблонapi" ], [ "Новый class", "Новыйclass" ]
        ] ],
        [ "composed letters, and no invisible character of an emoji", [
            [ "и\u0306од", "йод" ], [ "❤\ufe0f сердце \u{1f468}\u200d\u{1f469}", "сердце" ]
        ] ],
        [ "nothing of a title without a valid name", [
            [ "🎉", null ], [ "🚀", null ], [ "2024 отчёт", null ], [ "1st", null ],
            [ "api", null ], [ "default", null ], [ "helper", "helper" ]
        ] ],
        [ "a repeated name for its first module only", [
            [ "My Utils", "MyUtils" ], [ "My-Utils", null ],
            [ "Дата 1", "Дата1" ], [ "Дата-1", null ]
        ] ]
    ])("keep %s", async (_, modules) => {
        const names = modules.flatMap(([ , name ]) => name ?? []);
        const parameters = [ "exports", "module", "require", "api", ...names ].join(", ");
        const expected = {
            byName: modules.flatMap(([ title, name ]) => name ? title : []),
            byTitle: modules.map(([ title ]) => title)
        };

        const backendNote = buildParent("backend", modules);
        expect(getScriptBundle(backendNote, true, "backend")?.script)
            .toContain(`function(${parameters}) {`);
        getContext().init(() => {
            expect(scriptService.executeNote(backendNote, {})).toEqual(expected);
        });

        const frontendBundle = getScriptBundle(buildParent("frontend", modules), true, "frontend");
        expect(frontendBundle?.script).toContain(`function(${parameters}) {`);
        expect(await runFrontend(frontendBundle)).toEqual(expected);
    });

    it("keep `await` in a backend script, where it is not reserved", async () => {
        getContext().init(() => {
            expect(scriptService.executeNote(buildParent("backend", [ [ "await", "await" ] ]), {}))
                .toEqual({ byName: [ "await" ], byTitle: [ "await" ] });
        });

        const frontendNote = buildParent("frontend", [ [ "await", null ] ]);
        expect(await runFrontend(getScriptBundle(frontendNote, true, "frontend")))
            .toEqual({ byName: [], byTitle: [ "await" ] });
    });
});

describe("script bundles of titles and IDs with quotes, backslashes and line breaks", () => {
    const BACKEND = "application/javascript;env=backend";
    /** A title that sets a global if the generated code runs it. */
    const INJECTING_TITLE = `a" + (globalThis.injectedByTitle = 1) + "`;
    const injected = () => (globalThis as { injectedByTitle?: number }).injectedByTitle;
    const originalScriptingEnabled = config.Security.backendScriptingEnabled;

    beforeAll(() => {
        config.Security.backendScriptingEnabled = true;
    });

    afterAll(() => {
        config.Security.backendScriptingEnabled = originalScriptingEnabled;
    });

    beforeEach(() => {
        becca.reset();
        delete (globalThis as { injectedByTitle?: number }).injectedByTitle;
    });

    it("runs the script with each note as a module, and nothing of a title", () => {
        const children = [
            { id: "quote'\"id", title: INJECTING_TITLE },
            { id: "back\\slash\\", title: "ends with \\" },
            { id: "line\nbreak", title: "line\nbreak" }
        ];
        const requires = children.map(({ title }) => `require(${JSON.stringify(title)}).value`);
        const parent = buildNote({
            id: "parent\"'\\\n",
            type: "code",
            mime: BACKEND,
            content: `return ${requires.join(" + ")};`,
            children: children.map(({ id, title }, index) => ({
                id,
                title,
                type: "code",
                mime: BACKEND,
                content: `module.exports = { value: ${index + 1} };`
            }))
        });

        getContext().init(() => {
            expect(scriptService.executeNote(parent, {})).toBe(6);
        });
        expect(injected()).toBeUndefined();
    });

    it.each([
        [ INJECTING_TITLE, "failing" ],
        [ "ends with \\", "back\\slash" ],
        [ "line\nbreak", "quote'\"id\n" ]
    ])("names a failing note %j verbatim in the error", (title, id) => {
        const parent = buildNote({
            type: "code",
            mime: BACKEND,
            content: `return require(${JSON.stringify(title)});`,
            children: [
                { id, title, type: "code", mime: BACKEND, content: "throw new Error('boom');" }
            ]
        });

        let failure: unknown;
        getContext().init(() => {
            try {
                scriptService.executeNote(parent, {});
            } catch (e) {
                failure = e;
            }
        });

        expect(describeScriptFailure(failure)).toEqual({ message: "boom", noteId: id });
        expect((failure as Error).message)
            .toBe(`Load of script note "${title}" (${id}) failed with: boom`);
        expect(injected()).toBeUndefined();
    });
});

describe("api.secrets of a backend script", () => {
    const BACKEND = "application/javascript;env=backend";
    const originalScriptingEnabled = config.Security.backendScriptingEnabled;
    let keyring: MemoryKeyring;

    beforeAll(() => {
        config.Security.backendScriptingEnabled = true;
    });

    afterAll(() => {
        config.Security.backendScriptingEnabled = originalScriptingEnabled;
    });

    beforeEach(async () => {
        becca.reset();
        keyring = new MemoryKeyring();
        await keyring.setDocument(optionService.getOption("documentId"));
        initKeyring(keyring);
        vi.spyOn(getNotificationService(), "create")
            .mockImplementation(() => ({ outcome: "categoryOff", notification: null }));
    });

    afterEach(() => {
        vi.restoreAllMocks();
        initKeyring(createUnavailableKeyring());
    });

    it("comes with the digest of the record of a backend root loaded from the database", () => {
        const note = buildNote({
            type: "code", mime: BACKEND, content: "api.log(1);",
            children: [ { type: "code", mime: BACKEND, content: "module.exports = 1;" } ]
        });
        const digest = getScriptBundle(note, true, "backend")?.digest;
        expect(digest).toMatch(/^[A-Za-z0-9_-]{86}$/);
        expect(getScriptBundle(note, true, "backend")?.digest).toBe(digest);
        expect(getScriptBundle(note, true, "backend", [], "return 1;")?.digest).toBeUndefined();
        expect(getScriptBundle(note, false, "backend")?.digest).toBeUndefined();
        expect(getScriptBundle(note, true, "frontend")?.digest).toBeUndefined();
        expect(getScriptBundle(note, true, "backend", [ note.noteId ])?.digest).toBeUndefined();

        const [ child ] = note.getChildNotes();
        child.getContent = () => "module.exports = 2;";
        expect(getScriptBundle(note, true, "backend")?.digest).not.toBe(digest);
    });

    it("works for the bundle that the user approved, with its child modules", async () => {
        const note = buildNote({
            type: "code", mime: BACKEND,
            content: "return Promise.all([ api.secrets.get(\"token\"), reader() ]);",
            children: [ {
                title: "reader", type: "code", mime: BACKEND,
                content: "module.exports = () => api.secrets.get(\"token\");"
            } ]
        });
        await keyring.set(scriptOwnerOf(note.noteId), "token", serializeSecret("t0ken"));
        const run = () => getContext().init(() => scriptService.executeNote(note, {}));

        await expectCode(run(), "not-approved");
        await approve(note);
        expect(await run()).toEqual([ "t0ken", "t0ken" ]);

        note.getContent = () => "return api.secrets.get(\"token\");";
        await expectCode(run(), "not-approved");
    });

    it("refuses code that a page sends, even for an approved note", async () => {
        const note = buildNote({ type: "code", mime: BACKEND, content: "" });
        await approve(note);
        const call = getContext().init(() => scriptService.executeScript(
            "() => api.secrets.get(\"token\")", [], note.noteId, note.noteId, "notes", note.noteId,
            becca));
        await expectCode(call, "not-allowed");
    });

    async function approve(note: BNote) {
        const digest = getScriptBundle(note, true, "backend")?.digest ?? "";
        const name = approvalStateName(optionService.getOption("documentId"), note.noteId);
        await keyring.setDeviceState(name, digest);
    }
});
