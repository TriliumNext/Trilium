import { BlobRow, getNoteIcon, NoteType } from "@triliumnext/commons";
import { getPluginNoteTypeIcon } from "../../../services/plugins.js";
import { decodeUtf8 } from "../../../services/utils/binary.js";

import becca from "../../../becca/becca.js";

import { escapeHtml, isStringNote } from "../../../services/utils/index.js";
import sql from "../../sql.js";
import AbstractShacaEntity from "./abstract_shaca_entity.js";
import type { SNoteRow } from "./rows.js";
import type SAttachment from "./sattachment.js";
import type SAttribute from "./sattribute.js";
import type SBranch from "./sbranch.js";

const LABEL = "label";
const RELATION = "relation";
const CREDENTIALS = "shareCredentials";

const isCredentials = (attr: SAttribute) => attr.type === "label" && attr.name === CREDENTIALS;

class SNote extends AbstractShacaEntity {
    noteId: string;
    title: string;
    type: NoteType;
    mime: string;
    private blobId: string;
    utcDateModified: string;
    isProtected: boolean;
    parentBranches: SBranch[];
    parents: SNote[];
    children: SNote[];
    ownedAttributes: SAttribute[];
    private __attributeCache: SAttribute[] | null;
    /** The note's own `#shareCredentials` labels, kept out of every attribute list and cache. */
    #credentialLabels: SAttribute[] = [];
    #credentialCache: SAttribute[] | null = null;
    targetRelations: SAttribute[];
    attachments: SAttachment[];

    constructor([noteId, title, type, mime, blobId, utcDateModified, isProtected]: SNoteRow) {
        super();

        this.noteId = noteId;
        this.title = isProtected ? "[protected]" : title;
        this.type = type as NoteType;
        this.mime = mime;
        this.blobId = blobId;
        this.utcDateModified = utcDateModified; // used for caching of images
        this.isProtected = isProtected;

        this.parentBranches = [];
        this.parents = [];
        this.children = [];
        this.ownedAttributes = [];

        this.__attributeCache = null;

        this.targetRelations = [];
        this.attachments = [];

        this.shaca.notes[this.noteId] = this;
    }

    getParentBranches() {
        return this.parentBranches;
    }

    getBranches() {
        return this.parentBranches;
    }

    getChildBranches(): SBranch[] {
        return this.children.map((childNote) => this.shaca.getBranchFromChildAndParent(childNote.noteId, this.noteId));
    }

    getVisibleChildBranches() {
        return this.getChildBranches().filter((branch) => !branch.isHidden && !branch.getNote().isHiddenFromShareTree());
    }

    getParentNotes() {
        return this.parents;
    }

    getChildNotes() {
        return this.children;
    }

    getVisibleChildNotes() {
        return this.getVisibleChildBranches().map((branch) => branch.getNote());
    }

    hasChildren() {
        return this.children.length > 0;
    }

    hasVisibleChildren() {
        return this.getVisibleChildNotes().length > 0;
    }

    /** The note's content, empty when `shaca.canReadContent()` refuses the note. */
    getContent(silentNotFoundError = false) {
        if (!this.shaca.canReadContent(this)) {
            return this.hasStringContent() ? "" : new Uint8Array();
        }

        return this.readBlob(silentNotFoundError);
    }

    protected readBlob(silentNotFoundError: boolean) {
        const row = sql.getRow<Pick<BlobRow, "content">>(/*sql*/`SELECT content FROM blobs WHERE blobId = ?`, [this.blobId]);

        if (!row) {
            if (silentNotFoundError) {
                return undefined;
            }
            throw new Error(`Cannot find note content for note '${this.noteId}', blob '${this.blobId}'`);
        }

        const content = row.content;

        if (this.hasStringContent()) {
            return content === null ? "" : decodeUtf8(content);
        }
        return content;
    }

    /** @returns true if the note has string content (not binary) */
    hasStringContent() {
        return isStringNote(this.type, this.mime);
    }

    /**
     * @param type - (optional) attribute type to filter
     * @param name - (optional) attribute name to filter
     * @returns all note's attributes, including inherited ones
     */
    getAttributes(type?: string, name?: string) {
        let attributeCache = this.__attributeCache;
        if (!attributeCache) {
            attributeCache = this.__getAttributes([]);
        }

        if (type && name) {
            return attributeCache.filter((attr) => attr.type === type && attr.name === name);
        } else if (type) {
            return attributeCache.filter((attr) => attr.type === type);
        } else if (name) {
            return attributeCache.filter((attr) => attr.name === name);
        }
        return attributeCache.slice();
    }

    /**
     * Files `attribute` under the note: a `#shareCredentials` label among the credentials only
     * `getCredentials()` reads, any other attribute in `ownedAttributes` and `shaca.attributes`.
     */
    addOwnedAttribute(attribute: SAttribute) {
        if (isCredentials(attribute)) {
            this.#credentialLabels.push(attribute);
            return;
        }

        this.ownedAttributes.push(attribute);
        this.shaca.attributes[attribute.attributeId] = attribute;
    }

    /**
     * Returns the `#shareCredentials` labels of the note in shaca and in becca. Shaca holds only
     * shared notes, so `__getAttributes()` misses a label inherited from a template, an `~inherit`
     * target or a parent outside the share, which becca resolves as the app does.
     */
    getCredentials(): { value: string }[] {
        return [
            ...this.#getCredentialLabels([]),
            ...becca.getNote(this.noteId)?.getLabels(CREDENTIALS) ?? []
        ];
    }

    /** Whether `#shareHiddenFromTree` applies in shaca or in becca, as with `getCredentials()`. */
    isHiddenFromShareTree() {
        return this.isLabelTruthy("shareHiddenFromTree")
            || !!becca.getNote(this.noteId)?.isLabelTruthy("shareHiddenFromTree");
    }

    __getAttributes(path: string[]) {
        if (path.includes(this.noteId)) {
            return [];
        }

        if (!this.__attributeCache) {
            const parentAttributes = this.ownedAttributes.slice();
            const newPath = [...path, this.noteId];

            if (this.noteId !== "root") {
                for (const parentNote of this.parents) {
                    parentAttributes.push(...parentNote.__getInheritableAttributes(newPath));
                }
            }

            const templateAttributes: SAttribute[] = [];

            for (const ownedAttr of parentAttributes) {
                // parentAttributes so we process also inherited templates
                if (ownedAttr.type === "relation" && ["template", "inherit"].includes(ownedAttr.name)) {
                    const templateNote = this.shaca.notes[ownedAttr.value];

                    if (templateNote) {
                        templateAttributes.push(...templateNote.__getAttributes(newPath));
                    }
                }
            }

            this.__attributeCache = [];

            const addedAttributeIds = new Set();

            for (const attr of parentAttributes.concat(templateAttributes)) {
                if (!addedAttributeIds.has(attr.attributeId)) {
                    addedAttributeIds.add(attr.attributeId);

                    this.__attributeCache.push(attr);
                }
            }
        }

        return this.__attributeCache;
    }

    /** Resolves the `#shareCredentials` labels as `__getAttributes()` resolves the others. */
    #getCredentialLabels(path: string[]): SAttribute[] {
        if (path.includes(this.noteId)) {
            return [];
        }

        if (!this.#credentialCache) {
            const newPath = [ ...path, this.noteId ];
            const labels = this.#credentialLabels.slice();

            if (this.noteId !== "root") {
                for (const parentNote of this.parents) {
                    const parentLabels = parentNote.#getCredentialLabels(newPath);
                    labels.push(...parentLabels.filter((label) => label.isInheritable));
                }
            }

            for (const relation of this.getAttributes(RELATION)) {
                const templateNote = [ "template", "inherit" ].includes(relation.name)
                    && this.shaca.notes[relation.value];
                if (templateNote) {
                    labels.push(...templateNote.#getCredentialLabels(newPath));
                }
            }

            this.#credentialCache = [ ...new Set(labels) ];
        }

        return this.#credentialCache;
    }

    __getInheritableAttributes(path: string[]) {
        if (path.includes(this.noteId)) {
            return [];
        }

        return this.__getAttributes(path).filter((attr) => attr.isInheritable);
    }

    /**
     * @throws Error in case of invalid JSON
     */
    getJsonContent(): unknown | null {
        const content = this.getContent();

        if (typeof content !== "string" || !content || !content.trim()) {
            return null;
        }

        return JSON.parse(content);
    }

    /** @returns valid object or null if the content cannot be parsed as JSON */
    getJsonContentSafely() {
        try {
            return this.getJsonContent();
        } catch (e) {
            return null;
        }
    }

    hasAttribute(type: string, name: string) {
        return !!this.getAttributes().find((attr) => attr.type === type && attr.name === name);
    }

    getRelationTarget(name: string) {
        const relation = this.getAttributes().find((attr) => attr.type === "relation" && attr.name === name);

        return relation ? relation.targetNote : null;
    }

    /**
     * @param name - label name
     * @returns true if label exists (including inherited)
     */
    hasLabel(name: string) {
        return this.hasAttribute(LABEL, name);
    }

    /**
     * @param name - label name
     * @returns true if label exists (including inherited) and does not have "false" value.
     */
    isLabelTruthy(name: string) {
        const label = this.getLabel(name);

        if (!label) {
            return false;
        }

        return !!label && label.value !== "false";
    }

    /**
     * @param name - label name
     * @returns true if label exists (excluding inherited)
     */
    hasOwnedLabel(name: string) {
        return this.hasOwnedAttribute(LABEL, name);
    }

    /**
     * @param name - relation name
     * @returns true if relation exists (including inherited)
     */
    hasRelation(name: string) {
        return this.hasAttribute(RELATION, name);
    }

    /**
     * @param name - relation name
     * @returns true if relation exists (excluding inherited)
     */
    hasOwnedRelation(name: string) {
        return this.hasOwnedAttribute(RELATION, name);
    }

    /**
     * @param name - label name
     * @returns label if it exists, null otherwise
     */
    getLabel(name: string) {
        return this.getAttribute(LABEL, name);
    }

    /**
     * @param name - label name
     * @returns label if it exists, null otherwise
     */
    getOwnedLabel(name: string) {
        return this.getOwnedAttribute(LABEL, name);
    }

    /**
     * @param name - relation name
     * @returns relation if it exists, null otherwise
     */
    getRelation(name: string) {
        return this.getAttribute(RELATION, name);
    }

    /**
     * @param name - relation name
     * @returns relation if it exists, null otherwise
     */
    getOwnedRelation(name: string) {
        return this.getOwnedAttribute(RELATION, name);
    }

    /**
     * @param name - label name
     * @returns label value if label exists, null otherwise
     */
    getLabelValue(name: string) {
        return this.getAttributeValue(LABEL, name);
    }

    /**
     * @param name - label name
     * @returns label value if label exists, null otherwise
     */
    getOwnedLabelValue(name: string) {
        return this.getOwnedAttributeValue(LABEL, name);
    }

    /**
     * @param name - relation name
     * @returns relation value if relation exists, null otherwise
     */
    getRelationValue(name: string) {
        return this.getAttributeValue(RELATION, name);
    }

    /**
     * @param name - relation name
     * @returns relation value if relation exists, null otherwise
     */
    getOwnedRelationValue(name: string) {
        return this.getOwnedAttributeValue(RELATION, name);
    }

    /**
     * @param type - attribute type (label, relation, etc.)
     * @param name - attribute name
     * @returns true if note has an attribute with given type and name (excluding inherited)
     */
    hasOwnedAttribute(type: string, name: string) {
        return !!this.getOwnedAttribute(type, name);
    }

    /**
     * @param type - attribute type (label, relation, etc.)
     * @param name - attribute name
     * @returns attribute of the given type and name. If there are more such attributes, first is  returned.
     * Returns null if there's no such attribute belonging to this note.
     */
    getAttribute(type: string, name: string) {
        const attributes = this.getAttributes();

        return attributes.find((attr) => attr.type === type && attr.name === name);
    }

    /**
     * @param type - attribute type (label, relation, etc.)
     * @param name - attribute name
     * @returns attribute value of the given type and name or null if no such attribute exists.
     */
    getAttributeValue(type: string, name: string) {
        const attr = this.getAttribute(type, name);

        return attr ? attr.value : null;
    }

    /**
     * @param type - attribute type (label, relation, etc.)
     * @param name - attribute name
     * @returns attribute value of the given type and name or null if no such attribute exists.
     */
    getOwnedAttributeValue(type: string, name: string) {
        const attr = this.getOwnedAttribute(type, name);

        return attr ? attr.value : null;
    }

    /**
     * @param name - label name to filter
     * @returns all note's labels (attributes with type label), including inherited ones
     */
    getLabels(name: string) {
        return this.getAttributes(LABEL, name);
    }

    /**
     * @param name - label name to filter
     * @returns all note's label values, including inherited ones
     */
    getLabelValues(name: string) {
        return this.getLabels(name).map((l) => l.value);
    }

    /**
     * @param name - label name to filter
     * @returns all note's labels (attributes with type label), excluding inherited ones
     */
    getOwnedLabels(name: string) {
        return this.getOwnedAttributes(LABEL, name);
    }

    /**
     * @param name - label name to filter
     * @returns all note's label values, excluding inherited ones
     */
    getOwnedLabelValues(name: string) {
        return this.getOwnedAttributes(LABEL, name).map((l) => l.value);
    }

    /**
     * @param name - relation name to filter
     * @returns all note's relations (attributes with type relation), including inherited ones
     */
    getRelations(name: string) {
        return this.getAttributes(RELATION, name);
    }

    /**
     * @param name - relation name to filter
     * @returns all note's relations (attributes with type relation), excluding inherited ones
     */
    getOwnedRelations(name: string) {
        return this.getOwnedAttributes(RELATION, name);
    }

    /**
     * @param type - (optional) attribute type to filter
     * @param name - (optional) attribute name to filter
     * @returns note's "owned" attributes - excluding inherited ones
     */
    getOwnedAttributes(type: string, name: string) {
        // it's a common mistake to include # or ~ into attribute name
        if (name && ["#", "~"].includes(name[0])) {
            name = name.substr(1);
        }

        if (type && name) {
            return this.ownedAttributes.filter((attr) => attr.type === type && attr.name === name);
        } else if (type) {
            return this.ownedAttributes.filter((attr) => attr.type === type);
        } else if (name) {
            return this.ownedAttributes.filter((attr) => attr.name === name);
        }
        return this.ownedAttributes.slice();
    }

    /**
     * @returns attribute belonging to this specific note (excludes inherited attributes)
     *
     * This method can be significantly faster than the getAttribute()
     */
    getOwnedAttribute(type: string, name: string) {
        const attrs = this.getOwnedAttributes(type, name);

        return attrs.length > 0 ? attrs[0] : null;
    }

    get isArchived() {
        return this.hasAttribute("label", "archived");
    }

    isInherited() {
        return !!this.targetRelations.find((rel) => rel.name === "template" || rel.name === "inherit");
    }

    getTargetRelations() {
        return this.targetRelations;
    }

    getAttachments() {
        return this.attachments;
    }

    getAttachmentByTitle(title: string) {
        return this.attachments.find((attachment) => attachment.title === title);
    }

    get shareId() {
        if (this.hasOwnedLabel("shareRoot")) {
            return "";
        }

        // Of notes sharing an alias, `/share/<alias>` opens one; the others link by their ID.
        const sharedAlias = this.getOwnedLabelValue("shareAlias")?.trim();
        const ownsAlias = sharedAlias && this.shaca.aliasToNote[sharedAlias] === this;
        return ownsAlias ? sharedAlias : this.noteId;
    }

    get escapedTitle() {
        return escapeHtml(this.title);
    }

    get encodedTitle() {
        return encodeURIComponent(this.title);
    }

    getPojo() {
        return {
            noteId: this.noteId,
            title: this.title,
            type: this.type,
            mime: this.mime,
            utcDateModified: this.utcDateModified,
            attributes: this.getAttributes()
                // relations could link across shared subtrees which might leak them
                // individual relations might be whitelisted based on needs #3434
                .filter((attr) => attr.type === "label")
                .map((attr) => attr.getPojo()),
            attachments: this.getAttachments().map((attachment) => attachment.getPojo()),
            parentNoteIds: this.parents.map((parentNote) => parentNote.noteId),
            childNoteIds: this.getVisibleChildNotes().map((child) => child.noteId)
        };
    }

    getIcon(filterByPrefix: string[] = []) {
        const isAvailable = (iconClass: string) =>
            filterByPrefix.length === 0 || filterByPrefix.some((prefix) => iconClass.startsWith(prefix));
        const templateIconClass = this.getBuiltInTemplateLabelValue("iconClass");
        const iconClass = this.getLabels("iconClass").map((label) => label.value).find(isAvailable)
            ?? (templateIconClass && isAvailable(templateIconClass) ? templateIconClass : undefined);
        const icon = getNoteIcon({
            noteId: this.noteId,
            type: this.type,
            mime: this.mime,
            workspaceIconClass: this.getLabels("workspaceIconClass")
                .map((label) => label.value).find(isAvailable),
            iconClass,
            isFolder: this.isFolder.bind(this),
            getLabelValue: this.getLabelValue.bind(this),
            pluginIcon: this.type === "plugin" ? getPluginNoteTypeIcon(this.mime) : undefined
        });

        return `tn-icon ${icon}`;
    }

    isFolder() {
        return this.getChildBranches().length > 0;
    }

    /**
     * Returns the value of the label on the first built-in template (`_template_*`) the note names
     * with `~template` that has one, or `null`. Shaca holds only shared notes, so the label the app
     * reads from such a template, such as a collection's icon, is read from becca.
     */
    getBuiltInTemplateLabelValue(name: string): string | null {
        for (const relation of this.getOwnedRelations("template")) {
            const value = relation.value.startsWith("_template_")
                ? becca.getNote(relation.value)?.getLabelValue(name)
                : null;
            if (value !== null && value !== undefined) {
                return value;
            }
        }
        return null;
    }
}

export default SNote;
