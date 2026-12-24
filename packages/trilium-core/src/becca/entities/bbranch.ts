

import { BOOKMARKS_NOTE_ID, type BranchRow, getPersonalLaunchBarNoteId, getSystemLaunchBarNoteId } from "@triliumnext/commons";

import dateUtils from "../../services/utils/date";
import handlers from "../../services/handlers.js";
import { getLog } from "../../services/log.js";
import TaskContext from "../../services/task_context.js";
import AbstractBeccaEntity from "./abstract_becca_entity.js";
import BNote from "./bnote.js";
import { getHoistedNoteId, getUserId } from "../../services/context";
import { invalidateNoteVisibility, isOpenContainer } from "../note_visibility.js";
import { randomString } from "../../services/utils";

/**
 * Branch represents a relationship between a child note and its parent note. Trilium allows a note to have multiple
 * parents.
 *
 * Note that you should not rely on the branch's identity, since it can change easily with a note's move.
 * Always check noteId instead.
 */
class BBranch extends AbstractBeccaEntity<BBranch> {
    static get entityName() {
        return "branches";
    }
    static get primaryKeyName() {
        return "branchId";
    }
    // notePosition is not part of hash because it would produce a lot of updates in case of reordering
    static get hashedProperties() {
        return ["branchId", "noteId", "parentNoteId", "prefix"];
    }

    branchId?: string;
    noteId!: string;
    parentNoteId!: string;
    prefix!: string | null;
    notePosition!: number;
    isExpanded!: boolean;

    constructor(row?: BranchRow) {
        super();

        if (!row) {
            return;
        }

        this.updateFromRow(row);
        this.ensureKeyIsFree(`${this.parentNoteId}_${this.noteId}`);
        this.init();
    }

    protected override isStoredAs(row: Record<string, unknown>) {
        return row.noteId === this.noteId && row.parentNoteId === this.parentNoteId;
    }

    updateFromRow(row: BranchRow) {
        this.update([row.branchId, row.noteId, row.parentNoteId, row.prefix, row.notePosition, row.isExpanded, row.utcDateModified]);
    }

    update([branchId, noteId, parentNoteId, prefix, notePosition, isExpanded, utcDateModified]: any) {
        this.branchId = branchId;
        this.noteId = noteId;
        this.parentNoteId = parentNoteId;
        this.prefix = prefix;
        this.notePosition = notePosition;
        this.isExpanded = !!isExpanded;
        this.utcDateModified = utcDateModified;

        return this;
    }

    override init() {
        // A new branch also needs write access to its note: below a note the member owns, a clone of
        // a note they can only read would become writable. Checked before the branch joins the Becca,
        // where the view would already count the note as writable through it. A note outside the
        // Becca is a deleted note that `notes.undeleteNote()` restores after checking its owner.
        // A bookmark gives no access, so it only needs a note the member can see.
        const isVisibleBookmark = this.parentNoteId === getPersonalLaunchBarNoteId(BOOKMARKS_NOTE_ID, getUserId() ?? "")
            && this.noteId in this.becca.notes;
        if (!this.branchId && this.noteId in this.becca.allNotes && !isVisibleBookmark) {
            this.becca.ensureCanWriteNote(this.noteId);
            this.becca.ensureCanPlaceNote(this.noteId, this.parentNoteId);
        }

        if (this.branchId) {
            this.becca.allBranches[this.branchId] = this;
        }

        this.becca.allChildParentToBranch[`${this.noteId}-${this.parentNoteId}`] = this;
        invalidateNoteVisibility();

        const childNote = this.childNote;

        if (!childNote.allParentBranches.includes(this)) {
            childNote.allParentBranches.push(this);
        }

        if (this.noteId === "root") {
            return;
        }

        const parentNote = this.parentNote;
        if (parentNote) {
            if (!childNote.allParents.includes(parentNote)) {
                childNote.allParents.push(parentNote);
            }

            if (!parentNote.allChildren.includes(childNote)) {
                parentNote.allChildren.push(childNote);
            }
        }
    }

    get childNote(): BNote {
        // A virtual branch can lead to a note that exists only in a member's view, such as Shared with me.
        const viewOnly = this.isVirtual && !(this.noteId in this.becca.allNotes) ? this.becca.notes[this.noteId] : undefined;
        if (viewOnly) {
            return viewOnly;
        }

        if (!(this.noteId in this.becca.allNotes)) {
            // entities can come out of order in sync/import, create skeleton which will be filled later
            this.becca.addNote(this.noteId, new BNote({ noteId: this.noteId }));
        }

        return this.becca.allNotes[this.noteId];
    }

    getNote(): BNote {
        return this.childNote;
    }

    /** @returns root branch will have undefined parent, all other branches have to have a parent note */
    get parentNote(): BNote | undefined {
        // A virtual branch can hang below a note that exists only in a member's view, such as Shared with me.
        if (!(this.parentNoteId in this.becca.allNotes) && this.parentNoteId !== "none" && !this.isVirtual) {
            // entities can come out of order in sync/import, create skeleton which will be filled later
            this.becca.addNote(this.parentNoteId, new BNote({ noteId: this.parentNoteId }));
        }

        return this.becca.allNotes[this.parentNoteId] ?? this.becca.notes[this.parentNoteId];
    }

    override get isDeleted() {
        return this.branchId == undefined || !(this.branchId in this.becca.allBranches);
    }

    /**
     * Branch is weak when its existence should not hinder deletion of its note.
     * As a result, note with only weak branches should be immediately deleted.
     * An example is shared or bookmarked clones - they are created automatically and exist for technical reasons,
     * not as user-intended actions. From user perspective, they don't count as real clones and for the purpose
     * of deletion should not act as a clone.
     */
    get isWeak() {
        return this.parentNoteId === "_share" || getSystemLaunchBarNoteId(this.parentNoteId) === BOOKMARKS_NOTE_ID;
    }

    /**
     * Delete a branch. If this is a last note's branch, delete the note as well.
     *
     * @param deleteId - optional delete identified
     *
     * @returns true if note has been deleted, false otherwise
     */
    deleteBranch(deleteId?: string, taskContext?: TaskContext<"deleteNotes">): boolean {
        if (!deleteId) {
            deleteId = randomString(10);
        }

        if (!taskContext) {
            taskContext = new TaskContext("no-progress-reporting", "deleteNotes", null);
        }

        taskContext.increaseProgressCount();

        const note = this.getNote();

        if (!taskContext.noteDeletionHandlerTriggered) {
            const parentBranches = note.allParentBranches;

            if (parentBranches.length === 1 && parentBranches[0] === this) {
                // The script would run before `markAsDeleted()` refuses the deletion.
                this.ensureWritable("delete");
                // needs to be run before branches and attributes are deleted and thus attached relations disappear
                handlers.runAttachedRelations(note, "runOnNoteDeletion", note);
            }
        }

        if ((this.noteId === "root" || this.noteId === getHoistedNoteId()) && !this.isWeak) {
            throw new Error("Can't delete root or hoisted branch/note");
        }

        this.markAsDeleted(deleteId);

        // Every branch counts, including those the current scope cannot see: a member who removes
        // their copy of a shared note leaves the note where its owner keeps it.
        const notDeletedBranches = note.allParentBranches.filter((branch) => !branch.isWeak);

        if (notDeletedBranches.length === 0) {
            // Set before the children go: removing this branch already rebuilt the views, and the
            // write checks of what follows rely on it (`AbstractBeccaEntity.ensureWritable()`).
            this.becca.allNotes[note.noteId].isBeingDeleted = true;

            for (const weakBranch of note.allParentBranches) {
                weakBranch.markAsDeleted(deleteId);
            }

            for (const childBranch of note.getAllChildBranches()) {
                childBranch.deleteBranch(deleteId, taskContext);
            }

            // first delete children and then parent - this will show up better in recent changes

            getLog().info(`Deleting note '${note.noteId}'`);

            for (const attribute of note.getOwnedAttributes().slice()) {
                attribute.markAsDeleted(deleteId);
            }

            for (const relation of note.allTargetRelations) {
                relation.markAsDeleted(deleteId);
            }

            for (const attachment of note.getAttachments()) {
                attachment.markAsDeleted(deleteId);
            }

            note.markAsDeleted(deleteId);

            return true;
        }
        return false;

    }

    /**
     * A branch belongs to its parent: creating, moving or removing one changes the parent's children.
     * A note that is being deleted also leaves parents that the user cannot write, such as the
     * bookmarks of another user.
     */
    protected override getWriteAccessNoteId(action: "save" | "delete") {
        if (action === "delete" && this.becca.allNotes[this.noteId]?.isBeingDeleted) {
            return null;
        }
        return isOpenContainer(this.parentNoteId) ? this.noteId : this.parentNoteId;
    }

    /** A branch directly below `_share` makes its note public, which takes more than write access to the note. */
    protected override ensureWritable(action: "save" | "delete") {
        super.ensureWritable(action);
        if (this.parentNoteId === "_share" && this.getWriteAccessNoteId(action)) {
            this.becca.ensureCanShareNote(this.noteId);
        }
    }

    /**
     * Expands the branch so that a note just placed below it shows up. Leaves alone a branch that the
     * user cannot save, such as one that exists only in their view, so that the placement still succeeds.
     */
    expandIfWritable() {
        const noteId = this.getWriteAccessNoteId("save");
        if (this.isExpanded || this.isVirtual || (noteId && !this.becca.canWriteNote(noteId))) {
            return;
        }

        this.isExpanded = true;
        this.save();
    }

    override beforeSaving() {
        if (!this.noteId || !this.parentNoteId) {
            throw new Error(`noteId and parentNoteId are mandatory properties for Branch`);
        }

        // Virtual notes (e.g. the in-app help) cannot be cloned or moved: a persisted branch
        // referencing a virtual note would dangle on other sync instances and after upgrades.
        if (this.becca.notes[this.noteId]?.isVirtual) {
            throw new Error(`Cannot save branch for note '${this.noteId}': virtual notes cannot be cloned or moved.`);
        }

        if (this.becca.notes[this.parentNoteId]?.isVirtual) {
            throw new Error(`Cannot place note '${this.noteId}' under '${this.parentNoteId}': virtual notes cannot receive children.`);
        }

        this.branchId = `${this.parentNoteId}_${this.noteId}`;

        if (this.notePosition === undefined || this.notePosition === null) {
            let maxNotePos = 0;

            if (this.parentNote) {
                for (const childBranch of this.parentNote.getAllChildBranches()) {
                    if (
                        maxNotePos < childBranch.notePosition &&
                        childBranch.noteId !== "_hidden" // hidden has a very large notePosition to always stay last
                    ) {
                        maxNotePos = childBranch.notePosition;
                    }
                }
            }

            this.notePosition = maxNotePos + 10;
        }

        if (!this.isExpanded) {
            this.isExpanded = false;
        }

        if (!this.prefix?.trim()) {
            this.prefix = null;
        }

        this.utcDateModified = dateUtils.utcNowDateTime();

        super.beforeSaving();

        this.becca.allBranches[this.branchId] = this;
    }

    getPojo() {
        return {
            branchId: this.branchId,
            noteId: this.noteId,
            parentNoteId: this.parentNoteId,
            prefix: this.prefix,
            notePosition: this.notePosition,
            isExpanded: this.isExpanded,
            isDeleted: false,
            utcDateModified: this.utcDateModified
        };
    }

    createClone(parentNoteId: string, notePosition?: number) {
        const existingBranch = this.becca.getBranchFromChildAndParent(this.noteId, parentNoteId);

        if (existingBranch) {
            if (notePosition) {
                existingBranch.notePosition = notePosition;
            }
            return existingBranch;
        }
        return new BBranch({
            noteId: this.noteId,
            parentNoteId,
            notePosition: notePosition || null,
            prefix: this.prefix,
            isExpanded: this.isExpanded
        });

    }

    getParentNote() {
        return this.parentNote;
    }

}

export default BBranch;
