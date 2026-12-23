// TODO: Booleans should probably be numbers instead (as SQLite does not have booleans.);
// TODO: check against schema.sql which properties really are "optional"

import type {
    NotificationAttentionLevel,
    NotificationCategory,
    NotificationChannelRecordKind,
    NotificationMarkKind,
    NotificationType
} from "./notifications.js";

export interface AttachmentRow {
    attachmentId?: string;
    ownerId: string;
    role: string;
    mime: string;
    title: string;
    position?: number;
    blobId?: string;
    isProtected?: boolean;
    dateModified?: string;
    utcDateModified?: string;
    utcDateScheduledForErasureSince?: string | null;
    isDeleted?: boolean;
    deleteId?: string;
    contentLength?: number;
    content?: Uint8Array | string;
    /** If set to `"base64"`, the `content` string will be decoded from base64 to binary before storage. */
    encoding?: "base64";
}

/**
 * Where a revision comes from. `draft` holds changes that an editor could not save over a newer
 * version, and `fragment` the edited blocks of an excerpt that could not be put back into the note.
 */
export const REVISION_SOURCES = [
    "auto", "manual", "etapi", "llm", "restore", "draft", "fragment"
] as const;
export type RevisionSource = (typeof REVISION_SOURCES)[number];

export interface RevisionRow {
    revisionId?: string;
    noteId: string;
    type: NoteType;
    mime: string;
    isProtected?: boolean;
    title: string;
    description?: string;
    source?: RevisionSource;
    blobId?: string;
    dateLastEdited?: string;
    dateCreated?: string;
    utcDateLastEdited?: string;
    utcDateCreated: string;
    utcDateModified?: string;
    contentLength?: number;
}

export interface RecentNoteRow {
    noteId: string;
    notePath: string;
    utcDateCreated?: string;
}

/**
 * Database representation of an option.
 *
 * Options are key-value pairs that are used to store information such as user preferences (for example
 * the current theme, sync server information), but also information about the state of the application).
 */
export interface OptionRow {
    /** The name of the option. */
    name: string;
    /** The value of the option. */
    value: string;
    /** `true` if the value should be synced across multiple instances (e.g. locale) or `false` if it should be local-only (e.g. theme). */
    isSynced: boolean;
    utcDateModified?: string;
}

export interface EtapiTokenRow {
    etapiTokenId?: string;
    name: string;
    tokenHash: string;
    /** The user whose access the token has. */
    userId?: string | null;
    utcDateCreated?: string;
    utcDateModified?: string;
    isDeleted?: boolean;
}

/** One generation of a notification. `notificationId` is computed from `id` and `raisedAt`. */
export interface NotificationRow {
    notificationId: string;
    id: string;
    raisedAt: string;
    tag: string | null;
    noteId: string | null;
    category: NotificationCategory;
    type: NotificationType;
    attentionLevel: NotificationAttentionLevel;
    /** Whether this version was written by an instance that knew the notification as sensitive. */
    isSensitive: boolean;
    producer: string;
    /** JSON of a `NotificationContent`. */
    content: string;
    /** The user that the notification is for, `null` for the admins of the instance. */
    userId: string | null;
    utcDateCreated: string;
    utcDateModified: string;
}

/** A fact about a generation. `markId` is the `notificationId` and the letter of the kind. */
export interface NotificationMarkRow {
    markId: string;
    notificationId: string;
    kind: NotificationMarkKind;
    utcDateCreated: string;
}

export interface NotificationPrivateTextRow {
    notificationId: string;
    /** JSON of a `NotificationPrivateContent`. */
    content: string;
    utcDateCreated: string;
    utcDateModified: string;
}

export interface NotificationChannelRecordRow {
    recordId: string;
    channelId: string;
    kind: NotificationChannelRecordKind;
    content: string;
    utcDateCreated: string;
    utcDateModified: string;
}

export interface BlobRow {
    blobId: string;
    content: string | Uint8Array;
    contentLength: number;
    textRepresentation?: string | null;
    dateModified: string;
    utcDateModified: string;
}

export type AttributeType = "label" | "relation" | "label-definition" | "relation-definition";

export interface AttributeRow {
    attributeId?: string;
    noteId?: string;
    type: AttributeType;
    name: string;
    position?: number | null;
    value?: string;
    isInheritable?: boolean;
    utcDateModified?: string;
}

export interface BranchRow {
    branchId?: string;
    noteId: string;
    parentNoteId: string;
    prefix?: string | null;
    notePosition?: number | null;
    isExpanded?: boolean;
    isDeleted?: boolean;
    utcDateModified?: string;
}

/**
 * There are many different Note types, some of which are entirely opaque to the
 * end user. Those types should be used only for checking against, they are
 * not for direct use.
 */
export const ALLOWED_NOTE_TYPES = [
    "file",
    "image",
    "search",
    "noteMap",
    "launcher",
    "doc",
    "contentWidget",
    "text",
    "relationMap",
    "render",
    "canvas",
    "mermaid",
    "book",
    "webView",
    "code",
    "mindMap",
    "spreadsheet",
    "llmChat",
    "plugin"
] as const;
export type NoteType = (typeof ALLOWED_NOTE_TYPES)[number];

export function isNoteType(value: unknown): value is NoteType {
    return typeof value === "string" && (ALLOWED_NOTE_TYPES as readonly string[]).includes(value);
}

export interface NoteRow {
    noteId: string;
    deleteId?: string;
    title: string;
    type: NoteType;
    mime: string;
    isProtected?: boolean;
    isDeleted?: boolean;
    blobId?: string;
    dateCreated?: string;
    dateModified?: string;
    utcDateCreated?: string;
    utcDateModified?: string;
    content?: string | Uint8Array;
    ownerId?: string | null;
}

