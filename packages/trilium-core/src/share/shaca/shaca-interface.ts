import type SAttachment from "./entities/sattachment.js";
import type SAttribute from "./entities/sattribute.js";
import type SBranch from "./entities/sbranch.js";
import type SNote from "./entities/snote.js";

export default class Shaca {
    notes!: Record<string, SNote>;
    branches!: Record<string, SBranch>;
    childParentToBranch!: Record<string, SBranch>;
    attributes!: Record<string, SAttribute>;
    attachments!: Record<string, SAttachment>;
    aliasToNote!: Record<string, SNote>;
    /** The `#shareAlias` label that `aliasToNote` takes each note from. */
    aliasLabels!: Record<string, SAttribute>;
    shareRootNote!: SNote | null;
    /** true if the index of all shared subtrees is enabled */
    shareIndexEnabled!: boolean;
    loaded!: boolean;
    /** What `getNoteVisibilityVersion()` returned when the cache was loaded from the database. */
    loadedVersion?: number;
    /** Decides which notes the share request being handled can read; `null` outside a request. */
    private canReadNote: ((note: SNote) => boolean) | null = null;

    constructor() {
        this.reset();
    }

    reset() {
        this.notes = {};
        this.branches = {};
        this.childParentToBranch = {};
        this.attributes = {};
        this.attachments = {};
        // A visitor or a label can name any key, `__proto__` included.
        this.aliasToNote = Object.create(null);
        this.aliasLabels = Object.create(null);

        this.shareRootNote = null;

        this.shareIndexEnabled = false;

        this.loaded = false;
        this.loadedVersion = undefined;
    }

    getNote(noteId: string) {
        return this.notes[noteId];
    }

    hasNote(noteId: string) {
        return noteId in this.notes;
    }

    getNotes(noteIds: string[], ignoreMissing = false) {
        const filteredNotes: SNote[] = [];

        for (const noteId of noteIds) {
            const note = this.notes[noteId];

            if (!note) {
                if (ignoreMissing) {
                    continue;
                }

                throw new Error(`Note '${noteId}' was not found in shaca.`);
            }

            filteredNotes.push(note);
        }

        return filteredNotes;
    }

    getBranch(branchId: string) {
        return this.branches[branchId];
    }

    getBranchFromChildAndParent(childNoteId: string, parentNoteId: string) {
        return this.childParentToBranch[`${childNoteId}-${parentNoteId}`];
    }

    getAttribute(attributeId: string) {
        return this.attributes[attributeId];
    }

    getAttachment(attachmentId: string) {
        return this.attachments[attachmentId];
    }

    /**
     * Runs `fn` with `canReadNote` deciding which notes `canReadContent()` lets through, then
     * restores the previous decision. `fn` must be synchronous: the code after an `await` inside
     * it runs outside the scope.
     */
    withContentReader<T>(canReadNote: (note: SNote) => boolean, fn: () => T): T {
        const previous = this.canReadNote;
        this.canReadNote = canReadNote;
        try {
            return fn();
        } finally {
            this.canReadNote = previous;
        }
    }

    /**
     * Whether `SNote.getContent()` and `SAttachment.getContent()` return the content of `note`:
     * never for a protected note, and inside `withContentReader()` only for the notes it lets
     * through.
     */
    canReadContent(note: SNote) {
        return !note.isProtected && (this.canReadNote?.(note) ?? true);
    }

    getEntity(entityName: string, entityId: string) {
        if (!entityName || !entityId) {
            return null;
        }

        const camelCaseEntityName = entityName.toLowerCase().replace(/(_[a-z])/g, (group) => group.toUpperCase().replace("_", ""));

        return (this as any)[camelCaseEntityName][entityId];
    }
}
