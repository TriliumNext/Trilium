import type { CollabServerMessage } from "./collaboration.js";
import type { LlmStreamChunk } from "./llm_api.js";
import type { AlertPresentation } from "./notification_core_channels.js";
import type { TransientNotification } from "./notifications.js";
import type { ResourceDownloadProgress } from "./resources.js";
import type { AccessRefusal } from "./server_api.js";

export interface EntityChange {
    id?: number | null;
    noteId?: string;
    entityName: string;
    entityId: string;
    entity?: any;
    positions?: Record<string, number>;
    hash: string;
    utcDateChanged?: string;
    utcDateModified?: string;
    utcDateCreated?: string;
    isSynced: boolean | 1 | 0;
    isErased: boolean | 1 | 0;
    componentId?: string | null;
    changeId?: string | null;
    instanceId?: string | null;
}

export interface EntityRow {
    isDeleted?: boolean;
    content?: Uint8Array | string;
    blobId?: string;
}

/**
 * The answer of `POST /api/sync/download-blob/:blobId`: the download started, the blob has its
 * content already, or there is no sync server to download it from.
 */
export type BlobDownloadStatus = "downloading" | "downloaded" | "unavailable";

export interface EntityChangeRecord {
    entityChange: EntityChange;
    entity?: EntityRow;
    /**
     * `utf8` when a blob's `content` is its UTF-8 bytes as text rather than base64, sent only to a
     * client that asks for it with `contentAsText`; `uploaded` in a push when the content went ahead
     * through `PUT /api/sync/blobs/:blobId`, to a server that announces `blobUploads`.
     */
    contentEncoding?: "utf8" | "uploaded";
    /** The `requestId` of the upload that holds the content of an `uploaded` blob. */
    uploadId?: string;
}

type TaskDataDefinitions = {
    empty: null,
    deleteNotes: null,
    undeleteNotes: null,
    export: null,
    protectNotes: {
        protect: boolean;
    }
    importNotes: {
        textImportedAsText?: boolean;
        codeImportedAsCode?: boolean;
        spreadsheetImportedAsSpreadsheet?: boolean;
        drawingImportedAsHandwriting?: boolean;
        replaceUnderscoresWithSpaces?: boolean;
        shrinkImages?: boolean;
        safeImport?: boolean;
        /** `false` saves the labels that define a reminder disabled, as Safe import does. */
        canSetReminders?: boolean;
    } | null,
    importAttachments: null,
    compressImages: null
}

type TaskResultDefinitions = {
    empty: null,
    deleteNotes: null,
    undeleteNotes: null,
    export: null,
    protectNotes: null,
    importNotes: {
        parentNoteId?: string;
        importedNoteId?: string
    };
    importAttachments: {
        parentNoteId?: string;
        importedNoteId?: string
    };
    compressImages: null;
}

export type TaskType = keyof TaskDataDefinitions | keyof TaskResultDefinitions;
export type TaskData<T extends TaskType> = TaskDataDefinitions[T];
export type TaskResult<T extends TaskType> = TaskResultDefinitions[T];

/**
 * Identifies which phase of a multi-phase task a progress message belongs to, so the client can label
 * the bar accordingly (e.g. zip import counts archive entries while "extracting", then notes while
 * "processing"). Single-phase tasks omit it and the client falls back to a generic message.
 *
 * "throttled" is a transient state rather than a pipeline stage: the task is alive but deliberately
 * waiting out an external service's rate limiting (e.g. the OneNote importer under Graph throttling),
 * so the count will not move for a while and the client should say why instead of looking hung.
 *
 * "erasing" is the same kind of state for a permanent delete: `eraseNotesWithDeleteIds` runs bulk
 * SQL with nothing to count per item, so the client drops the bar and says what is happening.
 */
export type ProgressPhase = "extracting" | "processing" | "throttled" | "erasing";

type TaskDefinition<T extends TaskType> = {
    type: "taskProgressCount",
    taskId: string;
    taskType: T;
    data: TaskData<T>,
    progressCount: number;
    /** Total expected units of work, when known up front; lets the client show a progress bar. */
    totalCount?: number;
    /** Which phase of a multi-phase task this count belongs to; lets the client pick a phase-specific label. */
    phase?: ProgressPhase;
} | {
    type: "taskError",
    taskId: string;
    taskType: T;
    data: TaskData<T>,
    message: string;
    /** Set when the user is not allowed to do this, which the 403 of the request already explains. */
    refusal?: AccessRefusal;
} | {
    type: "taskSucceeded",
    taskId: string;
    taskType: T;
    data: TaskData<T>,
    result: TaskResult<T>;
}

export interface OpenedFileUpdateStatus {
    entityType: string;
    entityId: string;
    lastModifiedMs?: number;
    filePath: string;
}

export interface SyncPullProgress {
    pulled: number;
    total: number;
}

type AllTaskDefinitions =
    | TaskDefinition<"empty">
    | TaskDefinition<"deleteNotes">
    | TaskDefinition<"undeleteNotes">
    | TaskDefinition<"export">
    | TaskDefinition<"protectNotes">
    | TaskDefinition<"importNotes">
    | TaskDefinition<"importAttachments">;

export type WebSocketMessage = AllTaskDefinitions | CollabServerMessage | {
    type: "ping",
    /**
     * Live protected-session state of the backend, present on server→client pings. Lets the client
     * detect a protected-session expiry whose `reload-frontend` broadcast never arrived (e.g. the
     * WebSocket was dead at expiry time) and reload itself. Absent on client→server pings.
     */
    protectedSessionAvailable?: boolean
} | {
    type: "frontend-update",
    data: {
        lastSyncedPush: number,
        entityChanges: EntityChange[]
    }
} | {
    /** The preferences that the user of the client changed, by name. They have no entity change. */
    type: "user-options",
    options: Record<string, string>
} | {
    type: "openNote",
    noteId: string
} | OpenedFileUpdateStatus & {
    type: "openedFileUpdated"
} | {
    type: "protectedSessionLogin"
} | {
    type: "protectedSessionLogout"
} | {
    type: "toast",
    message: string;
    timeout?: number;
} | {
    type: "api-log-messages",
    noteId: string,
    messages: string[]
} | {
    type: "execute-script";
    script: string;
    params: unknown[];
    startNoteId?: string;
    currentNoteId: string;
    originEntityName: string;
    originEntityId?: string | null;
} | {
    type: "reload-frontend" | "reload-froca";
    reason: string;
} | {
    type: "sync-push-in-progress" | "sync-finished" | "sync-failed";
    lastSyncedPush: number;
} | {
    type: "sync-pull-in-progress";
    lastSyncedPush: number;
    /** How many of the changes known to this sync run have been applied so far. */
    progress?: SyncPullProgress;
} | {
    /**
     * Syncing stopped because the content hashes of these sectors kept differing from the sync
     * server's even after re-syncing them: the two databases hold data sync cannot reconcile. Unlike
     * every other sync failure this one does not resolve itself by retrying, so it is surfaced to
     * the user instead of only being logged.
     */
    type: "sync-hash-check-failed";
    /** The diverged sectors, each as `entityName/sector` (e.g. `blobs/9`). */
    sectors: string[];
} | {
    type: "consistency-checks-failed"
} | {
    /**
     * The content of a blob that a pull left out as a stub has been downloaded from the sync server
     * (`downloaded`), or a download asked for with `POST /api/sync/download-blob/:blobId` found no
     * content there (`unavailable`) or did not complete (`failed`).
     */
    type: "blob-download";
    blobId: string;
    outcome: "downloaded" | "unavailable" | "failed";
} | {
    /**
     * An error that escaped every other handler and reached the process-level safety net — typically a
     * throw from deferred background work (a timer, a floating promise), which has no request to fail.
     * The backend keeps running; this only tells the user that something went wrong, since the failure
     * would otherwise be invisible outside the log.
     */
    type: "unhandled-error";
    /** The error message, shown directly in the notification. */
    message: string;
    /**
     * The stack trace, kept behind a "view more details" step rather than shown up front: it is what
     * makes a bug report actionable, and nothing the user is expected to read. Absent when the thrown
     * value carried no stack.
     */
    stack?: string;
} | {
    /**
     * One chunk of an LLM chat completion, for runtimes that cannot carry the Server-Sent Events the
     * `llm-chat/stream` route replies with — the standalone build answers a request with a single
     * buffered body, so its chunks ride this channel instead. `streamId` is minted by the client
     * before it asks for the completion, and is what lets the tab that asked pick its own chunks out
     * of a channel every tab receives.
     */
    type: "llm-stream";
    streamId: string;
    chunk: LlmStreamChunk;
} | {
    /**
     * Marks the end of an {@link WebSocketMessage} `llm-stream` sequence, whether it ended in a `done`
     * chunk, an error or an abort. It is deliberately not a `done` chunk: an errored stream must not
     * finalize the assistant message, and the last chunk alone cannot say which case it was.
     */
    type: "llm-stream-end";
    streamId: string;
} | {
    type: "resource-download";
    download: ResourceDownloadProgress;
} | {
    /** A pending notification of level `medium` or `high` that came in within 10 minutes. */
    type: "notification-alert";
    notificationId: string;
    /** What the core channels of the backend claimed. It binds the windows of its device. */
    claimed?: AlertPresentation;
    /** Sent again after a release. A window that `claimed` does not bind drops a key it offered. */
    isReoffer?: boolean;
} | {
    /** A generation or an erasure dated ahead came within the hour, so the view changed. */
    type: "notifications-due";
} | {
    /**
     * Reminders that wait and that this backend announced neither by an alert nor by an earlier
     * summary. `id` names this summary, so that one tab of a browser profile plays its sound.
     */
    type: "reminder-summary";
    id: string;
    count: number;
    /** What the core channels of the backend claimed. It binds the windows of its device. */
    claimed?: AlertPresentation;
    /** Sent again after a release. A window that `claimed` does not bind drops a key it offered. */
    isReoffer?: boolean;
} | {
    /**
     * The status of the reminders of these notes can have changed: a due time or the end of a
     * snooze came, or the reminder service wrote their cards.
     */
    type: "reminder-status-changed";
    noteIds: string[];
} | {
    /** The reminders of the list can have changed: a window that shows the list reads it again. */
    type: "reminder-list-changed";
} | {
    /**
     * The transient notifications that changed or ended since the last such message. `seq` counts
     * the messages, so a client that misses one loads the list.
     */
    type: "transient-notifications";
    seq: number;
    changed: TransientNotification[];
    removed: string[];
} | {
    /** A delivery of a frontend channel is due, and a tab can claim it. */
    type: "notification-forward";
    deliveryKey: string;
    channelId: string;
}
