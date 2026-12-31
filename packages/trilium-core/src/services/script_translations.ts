import {
    RELATION_FILE_PREFIX, type ScriptTranslationFile, type ScriptTranslationFiles
} from "@triliumnext/commons/src/lib/script_translations.js";

import type BNote from "../becca/entities/bnote.js";
import type { ScriptRecordNote } from "./script.js";
import { findTranslationFileNames } from "./script_translation_names.js";
import { getSql } from "./sql/index.js";
import { unwrapStringOrBuffer } from "./utils/binary.js";

/** How many bytes the translation files of a frontend bundle can have together. */
const MAX_BUNDLE_SIZE = 2 * 1024 * 1024;

/**
 * Reads a translation file of a script note: the attachment of this name or, for `rel:name`, the
 * note that the relation `name` points to. Throws an error with the reason if it cannot.
 */
export function readTranslationFile(note: BNote, name: string) {
    return unwrapStringOrBuffer(findTranslationFile(note, name).source.getContent());
}

/** What `collectTranslationFiles()` can take into account. */
interface CollectOptions {
    /** The code that runs in place of the content of the root note. */
    override?: string | null;
    /** Whether the reader of the bundle can see a note that a relation points to. */
    isReadable?: (noteId: string) => boolean;
}

/**
 * Collects the translation files of a frontend bundle, as the page cannot read them without
 * waiting. Each note gets the files that its own code names, or the reason why a file is missing.
 */
export function collectTranslationFiles(
    record: ScriptRecordNote,
    notes: ReadonlyMap<string, BNote | null>,
    { override, isReadable }: CollectOptions = {}
): ScriptTranslationFiles | undefined {
    const requests = findRequests(record, notes, override ?? record.content);
    if (!requests.length) {
        return undefined;
    }

    // A script does not start without its fallback files, so these take their space first.
    requests.sort((a, b) => Number(b.isFallback) - Number(a.isFallback));

    const files: ScriptTranslationFiles = {};
    let freeSize = MAX_BUNDLE_SIZE;
    for (const { note, name } of requests) {
        let file: ScriptTranslationFile;
        try {
            const { source, size } = findTranslationFile(note, name, isReadable);
            if (size > freeSize) {
                throw new Error(`Translation file "${name}" is too large. The files of a script `
                    + "can have 2 MB together.");
            }
            file = unwrapStringOrBuffer(source.getContent());
            freeSize -= size;
        } catch (e) {
            file = { error: (e as Error).message };
        }
        files[note.noteId] = { ...files[note.noteId], [name]: file };
    }
    return files;
}

/** A translation file that the code of a note names. */
interface FileRequest {
    note: BNote;
    name: string;
    isFallback: boolean;
}

/** Finds the files that `code`, the script of `record`, and the notes below it name. */
function findRequests(
    record: ScriptRecordNote,
    notes: ReadonlyMap<string, BNote | null>,
    code: string
): FileRequest[] {
    const requests: FileRequest[] = [];
    const note = notes.get(record.noteId);
    if (note && record.kind !== "html") {
        for (const [ name, isFallback ] of findTranslationFileNames(code, record.kind === "jsx")) {
            requests.push({ note, name, isFallback });
        }
    }
    for (const child of record.children) {
        requests.push(...findRequests(child, notes, child.content));
    }
    return requests;
}

/** Finds the attachment or the note of a translation file, and the size of its content in bytes. */
function findTranslationFile(
    note: BNote, name: string, isReadable: (noteId: string) => boolean = () => true
) {
    const isRelation = name.startsWith(RELATION_FILE_PREFIX);
    const target = isRelation
        ? note.getRelationTarget(name.slice(RELATION_FILE_PREFIX.length)) : null;
    if (target && !isReadable(target.noteId)) {
        throw new Error(`The note of translation file "${name}" is not published. Share or export `
            + "it with the script, or use an attachment.");
    }

    const source = isRelation ? target : note.getAttachmentByTitle(name);
    if (!source) {
        const kind = isRelation ? "relation to a note" : "attachment";
        throw new Error(
            `Translation file "${name}" not found: the script note has no such ${kind}.`);
    }
    if (!source.isContentAvailable()) {
        throw new Error(`Translation file "${name}" is protected. Enter the protected session.`);
    }
    if (!source.hasStringContent()) {
        throw new Error(`Translation file "${name}" is not a text file.`);
    }

    // `LENGTH()` counts the characters of a text.
    const size = getSql().getValue<number | null | undefined>(
        "SELECT octet_length(content) FROM blobs WHERE blobId = ?", [ source.blobId ]);
    if (typeof size !== "number") {
        throw new Error(`Translation file "${name}" is not synced to this device yet.`);
    }
    return { source, size };
}
