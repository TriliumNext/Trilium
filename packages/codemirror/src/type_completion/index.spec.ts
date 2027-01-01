import { Compartment, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { describe, expect, it } from "vitest";

import {
    buildTypeCompletion,
    createEnv,
    getScriptCompletions,
    getScriptDiagnosticCodes,
    getScriptLints,
    renderHoverTooltip,
    SCRIPT_MIME_BACKEND,
    SCRIPT_MIME_FRONTEND,
    SCRIPT_MIME_JSX,
    type ScriptApiContext,
    scriptPath,
    tsSync
} from "./index.js";

/** Returns completions at the `|` marker in `source` (the marker is stripped). */
function completionsAtMarker(mime: string, source: string, context?: ScriptApiContext) {
    const offset = source.indexOf("|");
    // Strip exactly the marker at `offset` (not the first `|` in the string, which
    // may differ if the snippet legitimately contains a `|` operator earlier).
    const stripped = source.slice(0, offset) + source.slice(offset + 1);
    return getScriptCompletions(mime, stripped, offset, context);
}

/**
 * The labels `buildTypeCompletion()`'s `complete()` offers at the `|` marker in `source`, as the
 * editor's completion list asks for them.
 */
async function completeAtMarker(mime: string, source: string) {
    const offset = source.indexOf("|");
    const code = source.slice(0, offset) + source.slice(offset + 1);
    const { extensions, complete } = await buildTypeCompletion(mime);
    // The editor's `tsSync()` puts the document in the language service, as in the app.
    const view = new EditorView({ state: EditorState.create({ doc: code, extensions }) });
    const labels = (await complete?.(offset))?.map((entry) => entry.label) ?? [];
    view.destroy();
    return labels;
}

/** "Property 'x' does not exist on type 'y'." */
const TS_UNKNOWN_PROPERTY = 2339;
/** "Argument of type 'x' is not assignable to parameter of type 'y'." */
const TS_ARGUMENT_NOT_ASSIGNABLE = 2345;
/** "Type 'x' is not assignable to type 'y'." (also raised for a missing required JSX prop) */
const TS_TYPE_NOT_ASSIGNABLE = 2322;
/** "'await' expressions are only allowed at the top level of a file when that file is a module…" */
const TS_TOP_LEVEL_AWAIT = 1375;
/** "Cannot find name '$'. Do you need to install type definitions for jQuery?…" */
const TS_JQUERY_NOT_FOUND = 2592;
/** "Cannot find name 'x'." */
const TS_NAME_NOT_FOUND = 2304;
/** "Cannot find name 'document'. Do you need to change your target library?…" (a DOM name) */
const TS_DOM_NAME_NOT_FOUND = 2584;
/** "Unreachable code detected." — the one diagnostic rendered as a warning marker. */
const TS_UNREACHABLE_CODE = 7027;

// Loading TypeScript + the bundled lib.*.d.ts the first time is not instant.
const TIMEOUT = 30_000;

// Valid script snippets must produce *no* diagnostics at all — asserting the
// empty set (rather than just "not code N") also catches any unrelated spurious
// diagnostic from a config/lib/api-typing regression. The test name records the
// specific false positive each snippet guards against.
describe("script note diagnostics", () => {
    it("does not flag untyped parameters as implicit any (TS7006)", async () => {
        // Loose JS — untyped params are normal in script notes.
        const codes = await getScriptDiagnosticCodes(
            SCRIPT_MIME_FRONTEND,
            "function handleClick(event) { return event; }\nconst add = (a, b) => a + b;"
        );
        expect(codes).toEqual([]);
    }, TIMEOUT);

    it("does not flag untyped parameters in backend scripts either (TS7006)", async () => {
        const codes = await getScriptDiagnosticCodes(
            SCRIPT_MIME_BACKEND,
            "function process(note, depth) { return note; }"
        );
        expect(codes).toEqual([]);
    }, TIMEOUT);

    it("does not flag a top-level return — scripts run inside a function wrapper (TS1108)", async () => {
        const codes = await getScriptDiagnosticCodes(
            SCRIPT_MIME_FRONTEND,
            "if (!api.currentNote) { return; }\nreturn api.showMessage('done');"
        );
        expect(codes).toEqual([]);
    }, TIMEOUT);

    it("does not flag a top-level return in backend scripts either (TS1108)", async () => {
        const codes = await getScriptDiagnosticCodes(
            SCRIPT_MIME_BACKEND,
            "const note = api.getNote('root');\nif (!note) { return; }\nreturn note.title;"
        );
        expect(codes).toEqual([]);
    }, TIMEOUT);

    it("supports top-level await in frontend scripts — async wrapper (TS1375)", async () => {
        const codes = await getScriptDiagnosticCodes(
            SCRIPT_MIME_FRONTEND,
            "const value = await Promise.resolve(1);"
        );
        expect(codes).toEqual([]);
    }, TIMEOUT);

    it("flags top-level await in backend scripts — non-async wrapper (TS1375)", async () => {
        // The backend wrapper is a plain function, so top-level await is genuinely
        // invalid there and must stay flagged.
        const codes = await getScriptDiagnosticCodes(
            SCRIPT_MIME_BACKEND,
            "const value = await Promise.resolve(1);"
        );
        expect(codes).toContain(TS_TOP_LEVEL_AWAIT);
    }, TIMEOUT);

    it("provides jQuery types to frontend scripts ($ and JQuery methods)", async () => {
        const codes = await getScriptDiagnosticCodes(
            SCRIPT_MIME_FRONTEND,
            "const $widget = $('<div>'); $widget.addClass('active').on('click', () => {});"
        );
        expect(codes).toEqual([]);
    }, TIMEOUT);

    it("types the api's jQuery objects as jQuery in frontend scripts", async () => {
        const codes = await getScriptDiagnosticCodes(
            SCRIPT_MIME_FRONTEND,
            "api.$container?.addClass('active');\n"
            + "const $link = await api.createLink('root'); $link.addClass('active');"
        );
        expect(codes).toEqual([]);
    }, TIMEOUT);

    it("types api.sql in backend scripts", async () => {
        const codes = await getScriptDiagnosticCodes(
            SCRIPT_MIME_BACKEND,
            "const ids = api.sql.getColumn('SELECT noteId FROM notes');\n"
            + "api.sql.execute('UPDATE notes SET title = ? WHERE noteId = ?', [ 'x', ids[0] ]).changes.toFixed();"
        );
        expect(codes).toEqual([]);
    }, TIMEOUT);

    it("does not provide jQuery to backend scripts ($ is unavailable server-side)", async () => {
        const codes = await getScriptDiagnosticCodes(
            SCRIPT_MIME_BACKEND,
            "const el = $('<div>');"
        );
        expect(codes).toContain(TS_JQUERY_NOT_FOUND);
    }, TIMEOUT);

    it("does not provide the DOM to backend scripts (Node and Web Workers have none)", async () => {
        const codes = await getScriptDiagnosticCodes(SCRIPT_MIME_BACKEND, "const title = document.title;");
        expect(codes).toContain(TS_DOM_NAME_NOT_FOUND);
    }, TIMEOUT);

    it("provides backend scripts the globals Node and Web Workers share", async () => {
        const codes = await getScriptDiagnosticCodes(
            SCRIPT_MIME_BACKEND,
            "console.log('start'); console.error(new Error('x'));\n"
            + "console.assert(true, 'x'); console.count(); console.countReset(); console.dir({});\n"
            + "console.group('g'); console.groupCollapsed(); console.groupEnd(); console.timeLog('t');\n"
            + "const timer = setTimeout(() => {}, 10); clearTimeout(timer);\n"
            + "const ticker = setInterval(() => {}, 10); clearInterval(ticker);\n"
            + "queueMicrotask(() => {});\n"
            + "const url = new URL('https://example.com/?q=1'); url.searchParams.get('q');\n"
            + "new URLSearchParams('a=1').toString();\n"
            + "const bytes = new TextEncoder().encode('x'); new TextDecoder().decode(bytes);\n"
            + "const controller = new AbortController();\n"
            + "fetch('https://example.com', { method: 'POST', headers: { a: 'b' }, body: '{}', signal: controller.signal })\n"
            + "    .then((response) => response.ok ? response.json() : response.text());\n"
            + "structuredClone({ a: 1 }); atob(btoa('x')); crypto.randomUUID();"
        );
        expect(codes).toEqual([]);
    }, TIMEOUT);

    it("provides the glob global to frontend scripts (member + note typing)", async () => {
        const codes = await getScriptDiagnosticCodes(
            SCRIPT_MIME_FRONTEND,
            "if (glob.isElectron && glob.isDesktop()) {\n"
            + "    const note = glob.getActiveContextNote();\n"
            + "    api.showMessage(note?.title ?? glob.triliumVersion);\n"
            + "    api.showMessage(glob.currentLocale.id + glob.currentLocale.name);\n"
            + "}"
        );
        expect(codes).toEqual([]);
    }, TIMEOUT);

    it("types the translations of a script", async () => {
        const list = `{ en: "en.json", "pt-BR": "rel:texts", de: { dialog: { title: "Titel" } } }`;
        for (const mime of [ SCRIPT_MIME_FRONTEND, SCRIPT_MIME_BACKEND ]) {
            const lint = (code: string) => getScriptDiagnosticCodes(mime, code);
            expect(await lint(`
                const t = api.useCustomTranslations(${list}, "en");
                const text = t("items", { count: 3, name: "Ada" }).toUpperCase();
                const save = api.getAppTranslation("common.save", { defaultValue: t("save") });
                api.log(text, save, new Date().toLocaleString(api.getCurrentLanguage()));`
            )).toEqual([]);
            expect(await lint(`api.useCustomTranslations({ en: 5 });`))
                .toEqual([ TS_TYPE_NOT_ASSIGNABLE ]);
            expect(await lint(`api.useCustomTranslations({})("items", { count: "three" });`))
                .toEqual([ TS_TYPE_NOT_ASSIGNABLE ]);
        }

        expect(await getScriptDiagnosticCodes(SCRIPT_MIME_JSX, `
            import {
                getAppTranslation, getCurrentLanguage, useCustomTranslations
            } from "trilium:api";
            import { Trans } from "trilium:preact";
            const t = useCustomTranslations(${list});
            const title = getAppTranslation("about.title");
            export default () => <p lang={getCurrentLanguage()} title={title}>
                <Trans t={t} i18nKey="hint" values={{ a: 1 }} components={{ Key: <kbd /> }} />
                <Trans i18nKey="about.title" />
            </p>;`)).toEqual([]);
    }, TIMEOUT);

    it("does not provide glob to backend scripts (browser-only global)", async () => {
        const codes = await getScriptDiagnosticCodes(
            SCRIPT_MIME_BACKEND,
            "const v = glob.triliumVersion;"
        );
        // TS2304 "Cannot find name 'glob'." — glob is unavailable server-side.
        expect(codes).toContain(TS_NAME_NOT_FOUND);
    }, TIMEOUT);

    it("still surfaces real errors on the glob global (unknown member)", async () => {
        const codes = await getScriptDiagnosticCodes(
            SCRIPT_MIME_FRONTEND,
            "const v = glob.thisGlobMemberDoesNotExist;"
        );
        expect(codes).toContain(TS_UNKNOWN_PROPERTY);
    }, TIMEOUT);

    it("still surfaces real errors (unknown api member)", async () => {
        // Guards against "fixing" false positives by disabling all checking:
        // genuine semantic errors must still be reported.
        const codes = await getScriptDiagnosticCodes(
            SCRIPT_MIME_FRONTEND,
            "api.thisMethodDoesNotExist();"
        );
        expect(codes).toContain(TS_UNKNOWN_PROPERTY);
    }, TIMEOUT);

    it("flags unreachable code (TS7027) — the editor's one warning-severity diagnostic", async () => {
        // `allowUnreachableCode: false` surfaces dead code after a `return` as a
        // warning marker in the gutter.
        const codes = await getScriptDiagnosticCodes(
            SCRIPT_MIME_BACKEND,
            "function f() {\n    return 1;\n    console.log('dead');\n}"
        );
        expect(codes).toContain(TS_UNREACHABLE_CODE);
    }, TIMEOUT);

    it("allows extending api widget base classes (constructor types, not unknown)", async () => {
        const codes = await getScriptDiagnosticCodes(
            SCRIPT_MIME_FRONTEND,
            "class MyWidget extends api.NoteContextAwareWidget {\n"
            + "    doRender() { this.$widget = $('<div>'); }\n"
            + "    async refreshWithNote(note) {\n"
            + "        this.toggleInt(this.isNote('root'));\n"
            + "        this.$widget.text(`${this.noteId} ${this.notePath} ${this.ntxId} ${note?.title ?? ''}`);\n"
            + "    }\n"
            + "}"
        );
        expect(codes).toEqual([]);
    }, TIMEOUT);

    it("parses JSX in render notes without nagging about intrinsic elements (TS7026)", async () => {
        // Minimal JSX support: intrinsic elements have no typing yet and fall back
        // to `any` — which must stay quiet rather than erroring on every tag.
        const codes = await getScriptDiagnosticCodes(
            SCRIPT_MIME_JSX,
            "const el = <div className=\"box\"><span>hi</span></div>;"
        );
        expect(codes).toEqual([]);
    }, TIMEOUT);

    it("exposes named members of the api via the trilium:api import (TS2305/TS2614)", async () => {
        // Render notes import api members by name: `import { showMessage } from "trilium:api"`.
        const codes = await getScriptDiagnosticCodes(
            SCRIPT_MIME_JSX,
            "import { showMessage, getNote } from \"trilium:api\";\nshowMessage(\"hi\");\nvoid getNote(\"root\");"
        );
        expect(codes).toEqual([]);
    }, TIMEOUT);

    it("resolves the trilium:preact import a render note uses (TS2307)", async () => {
        const codes = await getScriptDiagnosticCodes(
            SCRIPT_MIME_JSX,
            "import { h, Fragment } from \"trilium:preact\";\nexport default function App() { return <><div>hi</div></>; }"
        );
        expect(codes).toEqual([]);
    }, TIMEOUT);

    it("provides real Preact hook types from trilium:preact (type inference)", async () => {
        // Correct usage: `useState(0)` infers a number setter.
        const codes = await getScriptDiagnosticCodes(
            SCRIPT_MIME_JSX,
            "import { useState } from \"trilium:preact\";\nconst [count, setCount] = useState(0);\nsetCount(count + 1);"
        );
        expect(codes).toEqual([]);
    }, TIMEOUT);

    it("type-checks Preact hook arguments (real types, not any)", async () => {
        // `useState(0)` → setter takes a number; passing a string must error,
        // proving the hooks resolve to real types rather than `any`.
        const codes = await getScriptDiagnosticCodes(
            SCRIPT_MIME_JSX,
            "import { useState } from \"trilium:preact\";\nconst [count, setCount] = useState(0);\nsetCount(\"not a number\");"
        );
        expect(codes).toContain(TS_ARGUMENT_NOT_ASSIGNABLE);
    }, TIMEOUT);

    it("type-checks JSX intrinsic element attributes (real JSX.IntrinsicElements)", async () => {
        // `tabIndex` is typed as a number on Preact's HTMLAttributes; a string
        // value must error, proving intrinsic-element typing is wired (not `any`).
        const codes = await getScriptDiagnosticCodes(
            SCRIPT_MIME_JSX,
            "const el = <div tabIndex=\"oops\">hi</div>;"
        );
        expect(codes).toContain(TS_TYPE_NOT_ASSIGNABLE);
    }, TIMEOUT);

    it("provides jQuery to JSX render notes (browser runtime, like frontend)", async () => {
        const codes = await getScriptDiagnosticCodes(
            SCRIPT_MIME_JSX,
            "const $widget = $('<div>'); $widget.addClass('active');"
        );
        expect(codes).toEqual([]);
    }, TIMEOUT);

    it("still surfaces real errors in JSX notes (unknown api member)", async () => {
        const codes = await getScriptDiagnosticCodes(
            SCRIPT_MIME_JSX,
            "api.thisMethodDoesNotExist();\nconst el = <div/>;"
        );
        expect(codes).toContain(TS_UNKNOWN_PROPERTY);
    }, TIMEOUT);
});

describe("frontend note (ScriptFNote) surface", () => {
    it("offers the expanded note member set on api.currentNote", async () => {
        const names = await completionsAtMarker(SCRIPT_MIME_FRONTEND, "api.currentNote.|");
        // A representative slice across the families added to ScriptFNote:
        // attribute accessors, type predicates, hierarchy, content, fields.
        for (const member of [
            "getOwnedLabelValue", "getRelation", "hasRelation", "getAttributeValue",
            "isHtml", "isJavaScript", "isFolder", "isArchived",
            "getSubtreeNoteIds", "hasChildren", "getChildBranches",
            "getJsonContent", "getAttachments", "getMetadata", "targetRelations"
        ]) {
            expect(names).toContain(member);
        }
    }, TIMEOUT);

    it("type-checks the expanded note members (real signatures, not any)", async () => {
        const codes = await getScriptDiagnosticCodes(
            SCRIPT_MIME_FRONTEND,
            "const note = api.currentNote;\n"
            + "if (note.isHtml() && !note.isArchived) {\n"
            + "    const v = note.getLabelValue('foo');\n"
            + "    const branches = note.getChildBranches();\n"
            + "    const ids = await note.getSubtreeNoteIds(true);\n"
            + "    api.showMessage((v ?? '') + branches.length + ids.length);\n"
            + "}"
        );
        expect(codes).toEqual([]);
    }, TIMEOUT);

    it("still flags an unknown note member (curated subset, not any)", async () => {
        const codes = await getScriptDiagnosticCodes(
            SCRIPT_MIME_FRONTEND,
            "const v = api.currentNote.thisNoteMemberDoesNotExist();"
        );
        expect(codes).toContain(TS_UNKNOWN_PROPERTY);
    }, TIMEOUT);
});

describe("backend note (ScriptBNote) surface", () => {
    it("offers the expanded note member set on api.getNote(...)", async () => {
        const names = await completionsAtMarker(
            SCRIPT_MIME_BACKEND,
            "const note = api.getNote('root');\nnote?.|"
        );
        // A representative slice across the families added to ScriptBNote:
        // attribute write methods, revisions/attachments, hierarchy, tree ops.
        for (const member of [
            "setLabel", "toggleLabel", "removeRelation", "getOwnedLabelValue",
            "getRevisions", "saveRevision", "getAttachments", "saveAttachment",
            "getAncestors", "getSubtree", "cloneTo", "deleteNote",
            "searchNotesInSubtree", "isImage", "shareId", "dateModified"
        ]) {
            expect(names).toContain(member);
        }
    }, TIMEOUT);

    it("type-checks the expanded backend note members (real signatures, not any)", async () => {
        const codes = await getScriptDiagnosticCodes(
            SCRIPT_MIME_BACKEND,
            "const note = api.getNote('root');\n"
            + "if (note && note.isHtml()) {\n"
            + "    note.setLabel('reviewed', 'yes');\n"
            + "    const rev = note.saveRevision();\n"
            + "    const sub = note.getSubtree({ includeArchived: true });\n"
            + "    api.log(rev.title + sub.notes.length + note.cloneTo('root').success);\n"
            + "}"
        );
        expect(codes).toEqual([]);
    }, TIMEOUT);
});

describe("bulk action script (note global)", () => {
    const BULK_ACTION = { bulkActionNote: true };

    it("declares the note being processed as a backend note, next to the api", async () => {
        const names = await completionsAtMarker(SCRIPT_MIME_BACKEND, "note.|", BULK_ACTION);
        expect(names).toContain("setLabel");
        expect(names).toContain("title");

        const codes = await getScriptDiagnosticCodes(
            SCRIPT_MIME_BACKEND,
            "if (note.hasLabel('done')) return;\nnote.title = api.getNote('root')?.title + note.title;",
            BULK_ACTION
        );
        expect(codes).toEqual([]);
    }, TIMEOUT);

    it("declares no note global in other backend scripts", async () => {
        const codes = await getScriptDiagnosticCodes(SCRIPT_MIME_BACKEND, "note.title;");
        expect(codes).toContain(TS_NAME_NOT_FOUND);
    }, TIMEOUT);
});

describe("backend custom request handler api (req/res/pathParams)", () => {
    const HANDLER = { customRequestHandler: true };

    it("offers req, res and pathParams to custom request handler notes", async () => {
        const names = await completionsAtMarker(SCRIPT_MIME_BACKEND, "api.|", HANDLER);
        expect(names).toContain("req");
        expect(names).toContain("res");
        expect(names).toContain("pathParams");
    }, TIMEOUT);

    it("types the res object's methods (status/send/json), not unknown", async () => {
        const names = await completionsAtMarker(SCRIPT_MIME_BACKEND, "api.res?.|", HANDLER);
        expect(names).toContain("status");
        expect(names).toContain("send");
        expect(names).toContain("json");
    }, TIMEOUT);

    it("exposes req/res/pathParams as non-optional (no null-check needed in a handler)", async () => {
        // No optional chaining: if these were typed optional, accessing them would
        // raise TS18048 ("possibly undefined"). They're guaranteed in a handler.
        const codes = await getScriptDiagnosticCodes(
            SCRIPT_MIME_BACKEND,
            "const id = api.pathParams[0];\n"
            + "api.res.status(200).json({ id, method: api.req.method });",
            HANDLER
        );
        expect(codes).toEqual([]);
    }, TIMEOUT);

    it("hides req/res/pathParams from backend notes that are not custom request handlers", async () => {
        const names = await completionsAtMarker(SCRIPT_MIME_BACKEND, "api.|");
        expect(names).not.toContain("req");
        expect(names).not.toContain("res");
        expect(names).not.toContain("pathParams");
        // The rest of the backend api stays available.
        expect(names).toContain("getNote");
    }, TIMEOUT);

    it("flags req/res access in a non-handler backend note (omitted from the api type)", async () => {
        const codes = await getScriptDiagnosticCodes(SCRIPT_MIME_BACKEND, "api.res?.send('hi');");
        expect(codes).toContain(TS_UNKNOWN_PROPERTY);
    }, TIMEOUT);

    it("does not expose req/res/pathParams to frontend scripts (server-only)", async () => {
        const names = await completionsAtMarker(SCRIPT_MIME_FRONTEND, "api.|", HANDLER);
        expect(names).not.toContain("req");
        expect(names).not.toContain("res");
        expect(names).not.toContain("pathParams");
    }, TIMEOUT);
});

describe("JSX autocompletion", () => {
    it("offers intrinsic element names while typing a tag", async () => {
        // A bare `<` is ambiguous (less-than operator); completing within an actual
        // tag name puts the parser unambiguously in JSX-element context.
        const names = await completionsAtMarker(SCRIPT_MIME_JSX, "const el = <div|></div>;");
        expect(names).toContain("div");
        expect(names).toContain("span");
        expect(names).toContain("button");
    }, TIMEOUT);

    it("offers element attribute names inside an opening tag", async () => {
        const names = await completionsAtMarker(SCRIPT_MIME_JSX, "const el = <div |></div>;");
        expect(names).toContain("className");
        expect(names).toContain("tabIndex");
        expect(names).toContain("onClick");
    }, TIMEOUT);

    it("offers api members inside JSX expressions", async () => {
        const names = await completionsAtMarker(
            SCRIPT_MIME_JSX,
            "const title = api.|;\nconst el = <div/>;"
        );
        expect(names).toContain("showMessage");
        expect(names).toContain("getNote");
    }, TIMEOUT);

    it("offers a trilium:preact component's own prop names", async () => {
        const names = await completionsAtMarker(
            SCRIPT_MIME_JSX,
            "import { Admonition } from \"trilium:preact\";\nconst el = <Admonition |>x</Admonition>;"
        );
        expect(names).toContain("type");
        expect(names).toContain("className");
    }, TIMEOUT);

    it("offers a component prop's literal values", async () => {
        // Admonition's `type` is a union — completing the value offers the members.
        const names = await completionsAtMarker(
            SCRIPT_MIME_JSX,
            "import { Admonition } from \"trilium:preact\";\nconst el = <Admonition type=\"|\">x</Admonition>;"
        );
        expect(names).toContain("warning");
        expect(names).toContain("note");
        expect(names).toContain("caution");
    }, TIMEOUT);
});

describe("JSX component typing", () => {
    it("accepts valid component props", async () => {
        const codes = await getScriptDiagnosticCodes(
            SCRIPT_MIME_JSX,
            "import { Admonition } from \"trilium:preact\";\nexport default () => <Admonition type=\"note\">hi</Admonition>;"
        );
        expect(codes).toEqual([]);
    }, TIMEOUT);

    it("rejects an invalid component prop value (real prop types, not any)", async () => {
        const codes = await getScriptDiagnosticCodes(
            SCRIPT_MIME_JSX,
            "import { Admonition } from \"trilium:preact\";\nexport default () => <Admonition type=\"bogus\">hi</Admonition>;"
        );
        expect(codes).toContain(TS_TYPE_NOT_ASSIGNABLE);
    }, TIMEOUT);

    it("flags a missing required component prop", async () => {
        // `Admonition` requires `type`; omitting it must error.
        const codes = await getScriptDiagnosticCodes(
            SCRIPT_MIME_JSX,
            "import { Admonition } from \"trilium:preact\";\nexport default () => <Admonition>hi</Admonition>;"
        );
        expect(codes).toContain(TS_TYPE_NOT_ASSIGNABLE);
    }, TIMEOUT);

    it("names the missing props in the message, not only the unassignable type", async () => {
        const [ lint ] = await getScriptLints(
            SCRIPT_MIME_JSX,
            "import { Modal } from \"trilium:preact\";\nexport default () => <Modal show={true}>hi</Modal>;"
        );
        expect(lint?.severity).toBe("error");
        expect(lint?.message).toMatch(/^Type .* is not assignable to type /);
        expect(lint?.message).toMatch(/\n\s+Type .* is missing the following properties from type 'ModalProps': .*\bsize\b/);
    }, TIMEOUT);
});

describe("buildTypeCompletion", () => {
    it("returns nothing for a MIME type that is not a script note", async () => {
        // Ordinary code notes are highlighted only; the TypeScript service is not built for them.
        for (const mime of [ "text/plain", "text/css", "application/json", "text/javascript" ]) {
            expect(await buildTypeCompletion(mime)).toEqual({ extensions: [], complete: null });
        }
    });

    it("builds the language-service extensions and a completion lookup for a script", async () => {
        const { extensions, complete } = await buildTypeCompletion(SCRIPT_MIME_BACKEND);

        expect(Array.isArray(extensions)).toBe(true);
        expect(extensions.length).toBeGreaterThan(0);
        expect(typeof complete).toBe("function");
    }, TIMEOUT);

    it("builds for a frontend script note and honours the api context", async () => {
        const frontend = await buildTypeCompletion(SCRIPT_MIME_FRONTEND);
        expect(frontend.complete).toBeTruthy();

        const handler = await buildTypeCompletion(SCRIPT_MIME_BACKEND, { customRequestHandler: true });
        expect(handler.complete).toBeTruthy();
    }, TIMEOUT);

    it("completes globals and keywords at the start of a word", async () => {
        const labels = await completeAtMarker(SCRIPT_MIME_FRONTEND, "x|");
        expect(labels).toEqual(expect.arrayContaining([ "api", "console", "glob", "const", "return" ]));
    }, TIMEOUT);

    it("completes globals and keywords where nothing is typed yet", async () => {
        // The new list caches the answer for the position it opens at, and filters it as the
        // word is typed, so the answer with nothing typed has to hold them already.
        const labels = await completeAtMarker(SCRIPT_MIME_FRONTEND, "function run() {\n    |\n}");
        expect(labels).toEqual(expect.arrayContaining([ "api", "console", "const", "return" ]));
    }, TIMEOUT);

    it("offers nothing inside a comment", async () => {
        const { extensions, complete } = await buildTypeCompletion(SCRIPT_MIME_BACKEND);
        const view = new EditorView({ state: EditorState.create({ doc: "// api", extensions }) });
        expect(await complete?.(6)).toBe(null);
        view.destroy();
    }, TIMEOUT);

    it("leaves deprecated names out", async () => {
        const labels = await completeAtMarker(SCRIPT_MIME_FRONTEND, "e|");
        expect(labels).toContain("encodeURI");
        expect(labels).not.toContain("escape");
        expect(labels).not.toContain("captureEvents");
    }, TIMEOUT);
});

describe("tsSync", () => {
    it("syncs the document from the moment the editor has the plugin, then every change", async () => {
        const env = await createEnv(SCRIPT_MIME_BACKEND);
        const path = scriptPath(SCRIPT_MIME_BACKEND);
        const synced = () => env.getSourceFile(path)?.text;

        const created = new EditorView({ state: EditorState.create({ doc: "const a = 1;", extensions: tsSync(env, path) }) });
        expect(synced()).toBe("const a = 1;");
        created.dispatch({ changes: { from: 0, insert: "// note\n" } });
        expect(synced()).toBe("// note\nconst a = 1;");
        created.destroy();

        // As the editor adds it: to a document it already holds, through a compartment.
        const compartment = new Compartment();
        const added = new EditorView({ state: EditorState.create({ doc: "let b;", extensions: compartment.of([]) }) });
        added.dispatch({ effects: compartment.reconfigure(tsSync(env, path)) });
        expect(synced()).toBe("let b;");
        added.destroy();

        // An empty document leaves a space, which the language service still reads as a script.
        const empty = new EditorView({ state: EditorState.create({ extensions: tsSync(env, path) }) });
        expect(synced()).toBe(" ");
        empty.destroy();
    }, TIMEOUT);
});

describe("renderHoverTooltip", () => {
    it("renders the signature, the JSDoc body and each tag", () => {
        const { dom } = renderHoverTooltip({
            quickInfo: {
                displayParts: [
                    { text: "function ", kind: "keyword" },
                    { text: "showMessage", kind: "functionName" }
                ],
                documentation: [ { text: "Shows a toast." } ],
                tags: [
                    { name: "param", text: [ { text: "message the text" } ] },
                    { name: "returns", text: [ { text: "nothing" } ] }
                ]
            }
        });

        expect(dom.querySelector(".cm-ts-hover-signature")?.textContent).toBe("function showMessage");
        expect(dom.querySelector(".quick-info-keyword")?.textContent).toBe("function ");
        expect(dom.querySelector(".cm-ts-hover-doc")?.textContent).toBe("Shows a toast.");

        const tags = [ ...dom.querySelectorAll(".cm-ts-hover-tag") ].map((el) => el.textContent);
        expect(tags).toEqual([ "@param message the text", "@returns nothing" ]);
    });

    it("omits the doc block when there is no documentation", () => {
        const { dom } = renderHoverTooltip({
            quickInfo: { displayParts: [ { text: "const x: number" } ] }
        });

        expect(dom.querySelector(".cm-ts-hover-doc")).toBeNull();
        expect(dom.querySelectorAll(".cm-ts-hover-tag")).toHaveLength(0);
        // A part with no kind falls back to the generic text class.
        expect(dom.querySelector(".quick-info-text")?.textContent).toBe("const x: number");
    });

    it("renders a tag that carries no text", () => {
        const { dom } = renderHoverTooltip({
            quickInfo: { tags: [ { name: "deprecated" } ] }
        });

        expect(dom.querySelector(".cm-ts-hover-tag")?.textContent).toBe("@deprecated");
    });

    it("renders an empty tooltip when the language service returned no quick info", () => {
        // Hovering whitespace yields no quickInfo at all; the renderer still has to return a node.
        const { dom } = renderHoverTooltip({});

        expect(dom.className).toBe("cm-ts-hover");
        expect(dom.querySelector(".cm-ts-hover-signature")?.textContent).toBe("");
        expect(dom.querySelector(".cm-ts-hover-doc")).toBeNull();
    });
});

describe("empty script notes", () => {
    it("analyses an empty document without tripping the language service", async () => {
        // A newly created script note has no content; the empty string is substituted with a
        // space so TypeScript still gets a valid file to parse.
        expect(await getScriptDiagnosticCodes(SCRIPT_MIME_BACKEND, "")).toEqual([]);
        expect(await getScriptCompletions(SCRIPT_MIME_BACKEND, "", 0)).toEqual(expect.any(Array));
        expect(await getScriptLints(SCRIPT_MIME_BACKEND, "")).toEqual([]);
    }, TIMEOUT);
});
