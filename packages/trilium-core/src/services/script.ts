import { type ScriptFailure, ScriptParams } from "@triliumnext/commons";
import type { ScriptTranslationFiles } from "@triliumnext/commons/src/lib/script_translations.js";
import { t } from "i18next";
import { transform } from "sucrase";

import type Becca from "../becca/becca-interface.js";
import type BNote from "../becca/entities/bnote.js";
import type { ApiParams } from "./backend_script_api_interface.js";
import { getCrypto } from "./encryption/crypto.js";
import { getKeyring } from "./keyring/keyring.js";
import type { ScriptSecretRun } from "./keyring/script_secrets.js";
import { getLog } from "./log.js";
import ScriptContext from "./script_context.js";
import { collectTranslationFiles } from "./script_translations.js";
import { assertScriptingEnabled } from "./scripting_guard.js";
import { getContext } from "./context.js";
import { encodeBase64, unwrapStringOrBuffer } from "./utils/binary.js";
import ws from "./ws.js";

export interface Bundle {
    note?: BNote;
    noteId?: string;
    script: string;
    html: string;
    allNotes?: BNote[];
    allNoteIds?: string[];
    /** The translation files that a frontend script names, by note ID and name. */
    translations?: ScriptTranslationFiles;
    /**
     * The digest of the record of a backend bundle loaded from the database, which an approval
     * of its secrets names.
     */
    digest?: string;
}

function executeNote(note: BNote, apiParams: ApiParams) {
    if (!note.isContentAvailable()) {
        throw new Error(`Cannot execute script note '${note.noteId}' because it is protected and protected session is not available. Enter protected session and try again.`);
    }

    if (!note.isJavaScript() || note.getScriptEnv() !== "backend") {
        getLog().info(`Cannot execute note ${note.noteId} "${note.getTitleOrProtected()}", note must be of type "Code: JS backend"`);

        // Warn the user if they're trying to run a frontend script in the backend
        const actualEnv = note.getScriptEnv();
        if (note.isJavaScript() && actualEnv === "frontend") {
            const message = t("script.wrong-environment", {
                noteTitle: note.getTitleOrProtected(),
                noteId: note.noteId,
                actualEnv: "frontend",
                expectedEnv: "backend"
            });
            ws.sendMessageToAllClients({ type: "toast", message, timeout: 10000 });
        }

        return;
    }

    const bundle = getScriptBundle(note, true, "backend");
    /* v8 ignore next 3 -- a root backend script note always yields a bundle */
    if (!bundle) {
        throw new Error("Unable to determine bundle.");
    }

    return executeBundle(bundle, apiParams);
}

function executeNoteNoException(note: BNote, apiParams: ApiParams) {
    try {
        executeNote(note, apiParams);
    } catch (e) {
        // just swallow, exception is logged already in executeNote
    }
}

/** Runs a backend bundle, and logs the failure of its execution before it throws it again. */
export function executeBundle(bundle: Bundle, apiParams: ApiParams = {}) {
    assertScriptingEnabled();

    try {
        return runBundle(bundle, apiParams);
    } catch (e: any) {
        getLog().error(`Execution of script "${bundle.note?.title}" (${bundle.note?.noteId}) failed with error: ${e.message}`);

        throw e;
    }
}

/**
 * Runs a backend bundle: the guard of `backendScriptingEnabled`, the context and the evaluation.
 * It logs nothing, so a caller that must not copy an exception message records its own code.
 *
 * @returns what the root script returns, a promise for a script that returns one.
 */
export function runBundle(bundle: Bundle, apiParams: ApiParams = {}) {
    // Security boundary: all backend script execution funnels through here, so this is the
    // single point that enforces the backendScriptingEnabled toggle. Call sites may also check
    // beforehand to fail gracefully (skip, return [], 403), but this guarantees no script runs
    // when scripting is disabled, regardless of how executeBundle is reached (e.g. via the
    // script-facing BNote.executeScript()).
    assertScriptingEnabled();

    if (!apiParams.startNote) {
        // this is the default case, the only exception is when we want to preserve frontend startNote
        apiParams.startNote = bundle.note;
    }

    const originalComponentId = getContext().get("componentId");

    getContext().set("componentId", "script");
    getContext().set("bundleNoteId", bundle.note?.noteId);

    // last \r\n is necessary if the script contains line comment on its last line
    const script = `function() {\r
${bundle.script}\r
}`;
    const ctx = new ScriptContext(bundle.allNotes || [], apiParams, getSecretRun(bundle));

    try {
        return execute(ctx, script);
    } finally {
        getContext().set("componentId", originalComponentId);
    }
}

/** The facts that `api.secrets` of a run checks. A bundle without a digest runs without secrets. */
function getSecretRun(bundle: Bundle): ScriptSecretRun | undefined {
    if (!bundle.note || bundle.digest === undefined) {
        return undefined;
    }
    return {
        noteId: bundle.note.noteId,
        digest: bundle.digest,
        installation: getKeyring().getStatus().installation
    };
}

/**
 * THIS METHOD CAN'T BE ASYNC, OTHERWISE TRANSACTION WRAPPER WON'T BE EFFECTIVE AND WE WILL BE LOSING THE
 * ENTITY CHANGES IN CLS.
 *
 * This method preserves frontend startNode - that's why we start execution from currentNote and override
 * bundle's startNote.
 */
function executeScript(script: string, params: ScriptParams, startNoteId: string, currentNoteId: string, originEntityName: string, originEntityId: string, becca: Becca) {
    const startNote = becca.getNote(startNoteId);
    const currentNote = becca.getNote(currentNoteId);
    const originEntity = becca.getEntity(originEntityName, originEntityId);

    if (!currentNote) {
        throw new Error("Cannot find note.");
    }

    // we're just executing an excerpt of the original frontend script in the backend context, so we must
    // override normal note's content, and it's mime type / script environment
    const overrideContent = `return (${script}\r\n)(${getParams(params)})`;

    const bundle = getScriptBundle(currentNote, true, "backend", [], overrideContent);
    if (!bundle) {
        throw new Error("Unable to determine script bundle.");
    }

    return executeBundle(bundle, { startNote, originEntity });
}

function execute(ctx: ScriptContext, script: string) {
    return new Function(`"use strict";\r\nconst apiContext = this;\r\nreturn (${script}\r\n)();`).call(ctx);
}

function getParams(params?: ScriptParams) {
    if (!params) {
        return params;
    }

    return params
        .map((p) => {
            if (typeof p === "string" && p.startsWith("!@#Function: ")) {
                return p.substr(13);
            }
            return JSON.stringify(p);
        })
        .join(",");
}

/**
 * @param isReadable whether the reader of the bundle can see a note with translations.
 */
function getScriptBundleForFrontend(
    note: BNote, script?: string, params?: ScriptParams, isReadable?: (noteId: string) => boolean
) {
    // Warn the user if they're trying to run a backend script in the frontend.
    // Skip this check when an override script is provided (e.g. from runOnFrontend),
    // since the override is already meant for the frontend.
    if (!script && note.isJavaScript() && note.getScriptEnv() === "backend") {
        getLog().info(`Cannot execute note ${note.noteId} "${note.getTitleOrProtected()}" in frontend, note is of type "Code: JS backend"`);

        const message = t("script.wrong-environment", {
            noteTitle: note.getTitleOrProtected(),
            noteId: note.noteId,
            actualEnv: "backend",
            expectedEnv: "frontend"
        });
        ws.sendMessageToAllClients({ type: "toast", message, timeout: 10000 });
        return;
    }

    let overrideContent: string | null = null;

    if (script) {
        overrideContent = `return (${script}\r\n)(${getParams(params)})`;
    }

    const notes = new Map<string, BNote | null>();
    const record = collectScriptRecord(note, "frontend", true, notes);
    if (!record) {
        return;
    }

    const bundle = toBundle(record, notes, "frontend", true, overrideContent);
    bundle.translations =
        collectTranslationFiles(record, notes, { override: overrideContent, isReadable });

    // for frontend, we return just noteIds because frontend needs to use its own entity instances
    bundle.noteId = bundle.note?.noteId;
    delete bundle.note;

    bundle.allNoteIds = bundle.allNotes?.map((note) => note.noteId);
    delete bundle.allNotes;

    return bundle;
}

/** An owned attribute of a note of a script's record. */
export interface ScriptRecordAttribute {
    type: "label" | "relation";
    name: string;
    value: string;
    isInheritable: boolean;
}

/**
 * What a bundle is built from: a note with everything that the build reads of it, and the
 * notes that it includes, in order.
 */
export interface ScriptRecordNote {
    noteId: string;
    title: string;
    type: string;
    mime: string;
    env: string | null;
    kind: "javascript" | "jsx" | "html";
    content: string;
    attributes: ScriptRecordAttribute[];
    children: ScriptRecordNote[];
    /** A note that the bundle includes before: it adds its module and nothing else. */
    isRepeat: boolean;
}

/** The script and the markup of a bundle, and the notes that it includes. */
export interface BuiltBundle {
    script: string;
    html: string;
    allNoteIds: string[];
}

export function getScriptBundle(note: BNote, root: boolean = true, scriptEnv: string | null = null, includedNoteIds: string[] = [], overrideContent: string | null = null): Bundle | undefined {
    const notes = new Map<string, BNote | null>(includedNoteIds.map((noteId) => [ noteId, null ]));
    const record = collectScriptRecord(note, scriptEnv, root, notes);
    return record ? toBundle(record, notes, scriptEnv, root, overrideContent) : undefined;
}

/**
 * Collects the record of a script from Becca: the note, the notes that it includes and every
 * owned attribute of each.
 *
 * @param notes the notes included so far, by ID, which the call fills. An ID without its note
 *              counts as included.
 * @returns `undefined` for a note that the bundle does not include.
 * @throws for a note whose content is not available.
 */
export function collectScriptRecord(
    note: BNote,
    scriptEnv: string | null,
    root = true,
    notes = new Map<string, BNote | null>()
): ScriptRecordNote | undefined {
    if (!note.isContentAvailable()) {
        throw new Error(`Cannot execute script note '${note.noteId}' because it is protected and protected session is not available. Enter protected session and try again.`);
    }

    const kind = getScriptKind(note);
    if (!kind || (!root && note.hasOwnedLabel("disableInclusion"))) {
        return;
    }

    if (note.type !== "file" && !root && scriptEnv !== note.getScriptEnv()) {
        return;
    }

    const record: ScriptRecordNote = {
        noteId: note.noteId,
        title: note.title,
        type: note.type,
        mime: note.mime,
        env: note.getScriptEnv(),
        kind,
        content: "",
        attributes: note.getOwnedAttributes().map(({ type, name, value, isInheritable }) => ({
            type: type === "relation" ? "relation" : "label",
            name,
            value,
            isInheritable: !!isInheritable
        })),
        children: [],
        isRepeat: notes.has(note.noteId)
    };
    if (record.isRepeat) {
        notes.set(note.noteId, notes.get(note.noteId) ?? note);
        return record;
    }

    notes.set(note.noteId, note);
    for (const child of note.getChildNotes()) {
        const childRecord = collectScriptRecord(child, scriptEnv, false, notes);
        if (childRecord) {
            record.children.push(childRecord);
        }
    }
    record.content = unwrapStringOrBuffer(note.getContent());
    return record;
}

/** The kind of script that a note is, or `null` for a note that no bundle includes. */
function getScriptKind(note: BNote): ScriptRecordNote["kind"] | null {
    if (note.isJsx()) {
        return "jsx";
    }
    if (note.isJavaScript()) {
        return "javascript";
    }
    return note.isHtml() ? "html" : null;
}

/** Builds a bundle from a script's record alone. */
export function buildBundle(
    record: ScriptRecordNote,
    scriptEnv: string | null,
    root = true,
    overrideContent: string | null = null
): BuiltBundle {
    const bundle: BuiltBundle = { script: "", html: "", allNoteIds: [ record.noteId ] };
    if (record.isRepeat) {
        return bundle;
    }

    const modules: ScriptRecordNote[] = [];
    for (const child of record.children) {
        const childBundle = buildBundle(child, scriptEnv, false);
        // An HTML child only contributes markup; it defines no module to pass as a parameter.
        if (child.kind !== "html") {
            modules.push(child);
        }
        bundle.script += childBundle.script;
        bundle.html += childBundle.html;
        bundle.allNoteIds.push(...childBundle.allNoteIds);
    }

    const moduleNoteIds = modules.map((mod) => mod.noteId);

    // only frontend scripts are async. Backend cannot be async because of transaction management.
    const isFrontend = scriptEnv === "frontend";
    const namedModules = nameModules(modules, isFrontend);

    if (record.kind !== "html") {
        const scriptContent = record.kind === "jsx"
            ? buildJsx(record.content).code
            : record.content;

        // Titles and note IDs go in as JSON string literals. Either can contain a quote, a
        // backslash or a line break, and the ID of a synced note is not validated.
        const noteId = JSON.stringify(record.noteId);
        const failurePrefix = JSON.stringify(
            `Load of script note "${record.title}" (${record.noteId}) failed with: `);

        bundle.script += `
apiContext.modules[${noteId}] = { exports: {} };
${root ? "return " : ""}${isFrontend ? "await" : ""} ((${isFrontend ? "async" : ""} function(${[ ...MODULE_PARAMETERS, ...namedModules.keys() ].join(", ")}) {
try {
${overrideContent || scriptContent};
} catch (e) { throw Object.assign(new Error(${failurePrefix} + e.message, { cause: e }), { scriptNoteId: ${noteId} }); }
for (const exportKey in exports) module.exports[exportKey] = exports[exportKey];
return module.exports;
}).call({}, {}, apiContext.modules[${noteId}], apiContext.require(${JSON.stringify(moduleNoteIds)}), apiContext.apis[${noteId}]${[ ...namedModules.values() ].map((mod) => `, apiContext.modules[${JSON.stringify(mod.noteId)}].exports`).join("")}));
`;
    } else {
        bundle.html += record.content;
    }

    return bundle;
}

/**
 * The bundle of a record, with the notes that `collectScriptRecord()` collected for it. A backend
 * root that has no override and is no repeat also gets the digest of its record.
 */
export function toBundle(
    record: ScriptRecordNote,
    notes: ReadonlyMap<string, BNote | null>,
    scriptEnv: string | null,
    root = true,
    overrideContent: string | null = null
): Bundle {
    const built = buildBundle(record, scriptEnv, root, overrideContent);
    const allNotes: BNote[] = [];
    for (const noteId of built.allNoteIds) {
        const note = notes.get(noteId);
        if (note) {
            allNotes.push(note);
        }
    }
    const bundle: Bundle = {
        note: notes.get(record.noteId) ?? undefined,
        script: built.script,
        html: built.html,
        allNotes
    };
    if (scriptEnv === "backend" && root && overrideContent === null && !record.isRepeat) {
        bundle.digest = digestOfRecord(record);
    }
    return bundle;
}

/** The SHA-512 of a script's record, in base64url: what an approval of its secrets names. */
export function digestOfRecord(record: ScriptRecordNote): string {
    const digest = getCrypto().createHash("sha512", JSON.stringify(record));
    return encodeBase64(digest).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

/**
 * Reads a script failure into its parts.
 *
 * The bundle wraps a failure once per note it passed through, and each wrapper carries the note it
 * stands for — so the note that actually failed and the error underneath it are both here, and
 * neither has to be read back out of the sentence afterwards. The wrappers stay in the message for
 * the log, which is the one place the whole path is worth having.
 */
export function describeScriptFailure(e: unknown): ScriptFailure {
    let message = typeof e === "string" ? e : "Unknown error";
    let noteId: string | undefined;

    const seen = new Set<unknown>();
    let error: unknown = e;
    while (error instanceof Error && !seen.has(error)) {
        seen.add(error);
        message = error.message;

        // Only the wrappers are walked past. Going further reaches what the failure itself wrapped,
        // such as Node's require stack of Trilium's own files for a missing module.
        const wrapped = (error as { scriptNoteId?: string }).scriptNoteId;
        if (!wrapped) {
            break;
        }

        // The deepest wrapper is the note nearest the failure, so a later one wins.
        noteId = wrapped;
        error = error.cause;
    }

    return { message, ...(noteId ? { noteId } : {}) };
}

export function buildJsx(contentRaw: string | Uint8Array) {
    const content = unwrapStringOrBuffer(contentRaw);
    const output = transform(content, {
        transforms: ["jsx", "imports"],
        jsxPragma: "api.preact.h",
        jsxFragmentPragma: "api.preact.Fragment",
        production: true
    });

    let code = output.code;

    // Rewrite ESM-like exports to `module.exports =`.
    code = code.replaceAll(
        /\bexports\s*\.\s*default\s*=\s*/g,
        'module.exports = '
    );

    // Rewrite ESM-like imports to Preact, to `const { foo } = api.preact`
    code = code.replaceAll(
        /(?:var|let|const)\s+(\w+)\s*=\s*require\(['"]trilium:preact['"]\);?/g,
        'const $1 = api.preact;'
    );

    // Rewrite ESM-like imports to internal API, to `const { foo } = api`
    code = code.replaceAll(
        /(?:var|let|const)\s+(\w+)\s*=\s*require\(['"]trilium:api['"]\);?/g,
        'const $1 = api;'
    );

    output.code = code;
    return output;
}

/** The parameters of every script, before the ones of its modules. */
const MODULE_PARAMETERS = [ "exports", "module", "require", "api" ];

/** The words that strict mode does not accept as the name of a parameter. */
const RESERVED_WORDS = (
    "arguments break case catch class const continue debugger default delete do else enum eval "
    + "export extends false finally for function if implements import in instanceof interface let "
    + "new null package private protected public return static super switch this throw true try "
    + "typeof var void while with yield"
).split(" ");

/**
 * Maps the name of a parameter to the module that the script receives in it. The name is made of
 * the ASCII letters and digits of the title, or of its letters and digits of any script if the
 * former give no valid name or the same name for several modules.
 *
 * A module without a valid name of its own is left out: only `require()` reaches it.
 */
function nameModules(modules: ScriptRecordNote[], isFrontend: boolean) {
    const reserved = new Set([ ...MODULE_PARAMETERS, ...RESERVED_WORDS ]);
    if (isFrontend) {
        // A frontend script is an async function.
        reserved.add("await");
    }
    const isValid = (name: string) =>
        /^[\p{ID_Start}_]\p{ID_Continue}*$/u.test(name) && !reserved.has(name);

    const asciiNames = modules.map(({ title }) => title.replace(/[^a-z0-9_]/gi, ""));
    const named = new Map<string, ScriptRecordNote>();
    for (const [ index, mod ] of modules.entries()) {
        const asciiName = asciiNames[index];
        const isRepeated = asciiNames.indexOf(asciiName) !== asciiNames.lastIndexOf(asciiName);
        const name = isValid(asciiName) && !isRepeated ? asciiName : toUnicodeName(mod.title);
        if (isValid(name) && !named.has(name)) {
            named.set(name, mod);
        }
    }
    return named;
}

/** Strips invisible characters too (`\p{DI}`), such as the variation selector of an emoji. */
function toUnicodeName(title: string) {
    return title.normalize("NFC").replace(/[^\p{L}\p{Mn}\p{Mc}\p{Nd}\p{Nl}_]|\p{DI}/gu, "");
}

export default {
    executeNote,
    executeNoteNoException,
    executeScript,
    getScriptBundleForFrontend
};
