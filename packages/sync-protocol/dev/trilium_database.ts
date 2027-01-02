import type { DatabaseSync, SQLOutputValue } from "node:sqlite";

import type { RegisterName } from "../src/index.js";

type Row = Record<string, SQLOutputValue>;

interface Table {
    sql: string;
    getEntity(row: Row): NonNullable<RegisterName["entity"]>;
    /** The columns of each register. */
    registers: Record<string, string[]>;
}

const HIDDEN = "_hidden";
const toHome = (noteId: string) => noteId.startsWith("_") ? HIDDEN : noteId;
const EXISTENCE = [ "isDeleted", "deleteId" ];

/** Close to the registers of the design, for a realistic number and size. It isn't a conversion. */
const TABLES: Table[] = [
    {
        sql: "SELECT notes.*, textRepresentation FROM notes LEFT JOIN blobs USING (blobId)",
        getEntity: ({ noteId }) => ({ home: toHome(String(noteId)), type: "note", id: String(noteId) }),
        registers: {
            title: [ "title" ], type: [ "type", "mime" ], content: [ "blobId" ], extractedText: [ "textRepresentation" ], protection: [ "isProtected" ],
            dates: [ "dateCreated", "utcDateCreated" ], existence: EXISTENCE
        }
    },
    {
        sql: "SELECT * FROM branches",
        getEntity: ({ branchId, parentNoteId }) => ({ home: toHome(String(parentNoteId)), type: "branch", id: String(branchId) }),
        registers: { position: [ "notePosition" ], prefix: [ "prefix" ], existence: EXISTENCE }
    },
    {
        sql: "SELECT * FROM attributes",
        getEntity: ({ attributeId, noteId }) => ({ home: toHome(String(noteId)), type: "attribute", id: String(attributeId) }),
        registers: { value: [ "type", "name", "value", "isInheritable" ], position: [ "position" ], existence: EXISTENCE }
    },
    {
        sql: `SELECT attachments.*, textRepresentation, COALESCE(revisions.noteId, ownerId) AS homeId FROM attachments
            LEFT JOIN revisions ON revisionId = ownerId LEFT JOIN blobs ON blobs.blobId = attachments.blobId`,
        getEntity: ({ attachmentId, homeId }) => ({ home: toHome(String(homeId)), type: "attachment", id: String(attachmentId) }),
        registers: {
            title: [ "title" ], role: [ "role", "mime", "ownerId" ], content: [ "blobId" ], extractedText: [ "textRepresentation" ], protection: [ "isProtected" ],
            position: [ "position" ], scheduledErasure: [ "utcDateScheduledForErasureSince" ], existence: EXISTENCE
        }
    },
    {
        sql: "SELECT * FROM revisions",
        getEntity: ({ revisionId, noteId }) => ({ home: toHome(String(noteId)), type: "revision", id: String(revisionId) }),
        registers: {
            description: [ "description" ], title: [ "title" ], content: [ "blobId" ], protection: [ "isProtected" ],
            origin: [ "type", "mime", "source", "utcDateLastEdited", "utcDateCreated", "dateLastEdited", "dateCreated" ]
        }
    },
    {
        sql: "SELECT * FROM options WHERE isSynced = 1",
        getEntity: ({ name }) => ({ home: HIDDEN, type: "option", id: String(name) }),
        registers: { value: [ "value" ] }
    }
];

/** Reads the values that a device would upload, without the contents of the blobs. A register without a value is left out. */
export function* readRegisters(database: DatabaseSync): Generator<{ name: RegisterName, value: string }> {
    for (const { sql, getEntity, registers } of TABLES) {
        for (const row of database.prepare(sql).iterate()) {
            const entity = getEntity(row);
            for (const [ field, columns ] of Object.entries(registers)) {
                const parts = columns.map((column) => row[column] ?? null);
                if (parts.some((part) => part !== null)) {
                    yield { name: { entity, field }, value: JSON.stringify(parts) };
                }
            }
        }
    }
}

/** Returns a part of a blob. Texts are stored as UTF-8. */
export function readBlob(database: DatabaseSync, blobId: string, start = 0, end = Number.MAX_SAFE_INTEGER) {
    const row = database.prepare("SELECT substr(CAST(content AS BLOB), ?, ?) AS part FROM blobs WHERE blobId = ?").get(start + 1, end - start, blobId);
    return row?.part as Uint8Array | null ?? new Uint8Array();
}
