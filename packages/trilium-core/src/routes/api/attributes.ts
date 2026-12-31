import { type AttributeChange, isReminderServiceLabel, UpdateAttributeResponse } from "@triliumnext/commons";
import type { Request } from "../../http_interface";

import becca from "../../becca/becca.js";
import BAttribute from "../../becca/entities/battribute.js";
import attributeService from "../../services/attributes.js";
import { getLog } from "../../services/log.js";
import { getSql } from "../../services/sql/index.js";
import { ValidationError } from "../../errors.js";

function getEffectiveNoteAttributes(req: Request<{ noteId: string }>) {
    const note = becca.getNote(req.params.noteId);

    return note?.getAttributes();
}

function updateNoteAttribute(req: Request<{ noteId: string }>) {
    const noteId = req.params.noteId;
    const body = req.body;
    checkWritable(body.name);

    let attribute: BAttribute;
    if (body.attributeId) {
        attribute = becca.getAttributeOrThrow(body.attributeId);
        checkWritable(attribute.name);

        if (attribute.noteId !== noteId) {
            throw new ValidationError(`Attribute '${body.attributeId}' is not owned by ${noteId}`);
        }

        if (body.type !== attribute.type || body.name !== attribute.name || (body.type === "relation" && body.value !== attribute.value)) {
            let newAttribute;

            if (body.type !== "relation" || !!body.value.trim()) {
                newAttribute = attribute.createClone(body.type, body.name, body.value);
                newAttribute.save();
            }

            attribute.markAsDeleted();

            return {
                attributeId: newAttribute ? newAttribute.attributeId : null
            };
        }
    } else {
        if (body.type === "relation" && !body.value?.trim()) {
            return {};
        }

        attribute = new BAttribute({
            noteId,
            name: body.name,
            type: body.type,
            isInheritable: body.isInheritable
        });
    }

    /* v8 ignore else -- a new relation without a target returns early above, and an existing
       relation reaches here only with its own, non-empty target */
    if (attribute.type === "label" || body.value.trim()) {
        attribute.value = body.value;
    } else {
        // relations should never have empty target
        attribute.markAsDeleted();
    }

    attribute.save();

    return {
        attributeId: attribute.attributeId
    } satisfies UpdateAttributeResponse;
}

function setNoteAttribute(req: Request) {
    const noteId = req.params.noteId;
    const body = req.body;
    checkWritable(body.name);

    const attributeId = getSql().getValue<string | null>(/*sql*/`SELECT attributeId FROM attributes WHERE isDeleted = 0 AND noteId = ? AND type = ? AND name = ?`, [noteId, body.type, body.name]);

    if (attributeId) {
        const attr = becca.getAttribute(attributeId);
        /* v8 ignore next 3 -- unreachable: the attributeId comes from a SQL query over non-deleted rows, which are always present in becca, so getAttribute cannot return null here */
        if (!attr) {
            throw new ValidationError(`Missing attribute with ID ${attributeId}.`);
        }
        attr.value = body.value;
        attr.save();
    } else {
        const params = { ...body };
        params.noteId = noteId; // noteId must be set before calling constructor for proper initialization

        new BAttribute(params).save();
    }
}

function addNoteAttribute(req: Request) {
    const noteId = req.params.noteId;
    const body = req.body;
    checkWritable(body.name);

    new BAttribute({ ...body, noteId }).save();
}

function deleteNoteAttribute(req: Request<{ noteId: string; attributeId: string }>) {
    const noteId = req.params.noteId;
    const attributeId = req.params.attributeId;

    const attribute = becca.getAttribute(attributeId);

    if (attribute) {
        checkWritable(attribute.name);
        if (attribute.noteId !== noteId) {
            throw new ValidationError(`Attribute ${attributeId} is not owned by ${noteId}`);
        }

        attribute.markAsDeleted();
    }
}

function updateNoteAttributes(req: Request<{ noteId: string }>) {
    const noteId = req.params.noteId;
    // The labels of the reminder service are neither taken from the editor nor matched to it.
    const incomingAttributes = req.body.filter((attribute: { name: string }) =>
        !isReminderServiceLabel(attribute.name));

    const note = becca.getNote(noteId);
    if (!note) {
        throw new ValidationError(`Cannot find note with ID ${noteId}.`);
    }

    let existingAttrs = note.getOwnedAttributes()
        .filter((attribute) => !isReminderServiceLabel(attribute.name));

    let position = 0;

    for (const incAttr of incomingAttributes) {
        position += 10;

        const value = incAttr.value || "";

        const perfectMatchAttr = existingAttrs.find((attr) => attr.type === incAttr.type && attr.name === incAttr.name && attr.isInheritable === incAttr.isInheritable && attr.value === value);

        if (perfectMatchAttr) {
            existingAttrs = existingAttrs.filter((attr) => attr.attributeId !== perfectMatchAttr.attributeId);

            if (perfectMatchAttr.position !== position) {
                perfectMatchAttr.position = position;
                perfectMatchAttr.save();
            }

            continue; // nothing to update
        }

        if (incAttr.type === "relation") {
            const targetNote = becca.getNote(incAttr.value);

            if (!targetNote) {
                getLog().error(`Target note of relation ${JSON.stringify(incAttr)} does not exist or is deleted`);
                continue;
            }
        }

        const matchedAttr = existingAttrs.find((attr) => attr.type === incAttr.type && attr.name === incAttr.name && attr.isInheritable === incAttr.isInheritable);

        if (matchedAttr) {
            matchedAttr.value = incAttr.value;
            matchedAttr.position = position;
            matchedAttr.save();

            existingAttrs = existingAttrs.filter((attr) => attr.attributeId !== matchedAttr.attributeId);
            continue;
        }

        // no existing attribute has been matched, so we need to create a new one
        // type, name and isInheritable are immutable so even if there is an attribute with matching type & name, we need to create a new one and delete the former one

        note.addAttribute(incAttr.type, incAttr.name, incAttr.value, incAttr.isInheritable, position);
    }

    // all the remaining existing attributes are not defined anymore and should be deleted
    for (const toDeleteAttr of existingAttrs) {
        if (!toDeleteAttr.isAutoLink()) {
            toDeleteAttr.markAsDeleted();
        }
    }
}

/**
 * Sets or removes the listed attributes of a note, in order, and leaves its others as they are.
 * Every change is checked before the first one is written.
 */
function patchNoteAttributes(req: Request<{ noteId: string }>) {
    const note = becca.getNoteOrThrow(req.params.noteId);
    const changes: unknown = req.body;
    if (!Array.isArray(changes)) {
        throw new ValidationError("The attribute changes must be an array.");
    }

    const parsed = changes.map((change) => parseAttributeChange(change, note.noteId));
    checkNamedAttributesRemain(parsed);
    for (const { type, name, value, attributeId } of parsed) {
        if (attributeId) {
            // A `~runOnAttributeChange` script run for an earlier change can remove the attribute.
            const attribute = becca.getAttribute(attributeId);
            if (value === null) {
                attribute?.markAsDeleted();
            } else if (attribute && attribute.value !== value) {
                attribute.value = value;
                attribute.save();
            }
        } else if (value === null) {
            note.removeAttribute(type, name);
        } else {
            note.setAttribute(type, name, value);
        }
    }
}

function getAttributeNames(req: Request) {
    const type = req.query.type;
    const query = req.query.query;

    if (typeof type !== "string" || typeof query !== "string") {
        throw new ValidationError("Invalid data type.");
    }

    return attributeService.getAttributeNames(type, query);
}

function getValuesForAttribute(req: Request) {
    const attributeName = req.params.attributeName;
    if (typeof attributeName === "string" && isReminderServiceLabel(attributeName)) {
        return [];
    }

    return getSql().getColumn("SELECT DISTINCT value FROM attributes WHERE isDeleted = 0 AND name = ? AND type = 'label' AND value != '' ORDER BY value", [attributeName]);
}

function createRelation(req: Request<{ noteId: string; targetNoteId: string; name: string }>) {
    const sourceNoteId = req.params.noteId;
    const targetNoteId = req.params.targetNoteId;
    const name = req.params.name;
    checkWritable(name);

    const attributeId = getSql().getValue<string>(/*sql*/`SELECT attributeId FROM attributes WHERE isDeleted = 0 AND noteId = ? AND type = 'relation' AND name = ? AND value = ?`, [
        sourceNoteId,
        name,
        targetNoteId
    ]);
    let attribute = becca.getAttribute(attributeId);

    if (!attribute) {
        attribute = new BAttribute({
            noteId: sourceNoteId,
            name,
            type: "relation",
            value: targetNoteId
        }).save();
    }

    return attribute;
}

function deleteRelation(req: Request) {
    const sourceNoteId = req.params.noteId;
    const targetNoteId = req.params.targetNoteId;
    const name = req.params.name;
    checkWritable(name);

    const attributeId = getSql().getValue<string | null>(/*sql*/`SELECT attributeId FROM attributes WHERE isDeleted = 0 AND noteId = ? AND type = 'relation' AND name = ? AND value = ?`, [
        sourceNoteId,
        name,
        targetNoteId
    ]);

    if (attributeId) {
        const attribute = becca.getAttribute(attributeId);
        /* v8 ignore else -- the ID comes from the non-deleted rows, which becca always holds */
        if (attribute) {
            attribute.markAsDeleted();
        }
    }
}

export default {
    updateNoteAttributes,
    patchNoteAttributes,
    updateNoteAttribute,
    setNoteAttribute,
    addNoteAttribute,
    deleteNoteAttribute,
    getAttributeNames,
    getValuesForAttribute,
    getEffectiveNoteAttributes,
    createRelation,
    deleteRelation
};

/**
 * Reads an entry of `patchNoteAttributes()` for the note `noteId`, or throws a `ValidationError` for
 * one it cannot write.
 */
function parseAttributeChange(change: Partial<AttributeChange> | null, noteId: string): AttributeChange {
    const { type, name, value, attributeId } = change ?? {};
    if (type !== "label" && type !== "relation") {
        throw new ValidationError(`Invalid attribute type '${type}'.`);
    }
    if (typeof name !== "string" || !name.trim()) {
        throw new ValidationError("An attribute change must have a name.");
    }
    if (value !== null && typeof value !== "string") {
        throw new ValidationError(`The value of the attribute '${name}' must be a string or null.`);
    }
    checkWritable(name);
    if (type === "relation" && value !== null && !becca.getNote(value)) {
        throw new ValidationError(`The relation '${name}' targets the missing note '${value}'.`);
    }
    if (attributeId !== undefined) {
        if (typeof attributeId !== "string") {
            throw new ValidationError(`The ID of the attribute '${name}' must be a string.`);
        }
        const attribute = becca.getAttribute(attributeId);
        if (attribute?.noteId !== noteId || attribute.type !== type || attribute.name !== name) {
            throw new ValidationError(`The note '${noteId}' has no ${type} '${name}' with the ID '${attributeId}'.`);
        }
    }
    return { type, name, value, attributeId };
}

/** Refuses a change that names, by its ID, an attribute that an earlier one of `changes` removes. */
function checkNamedAttributesRemain(changes: AttributeChange[]) {
    for (const [ index, { type, name, attributeId } ] of changes.entries()) {
        const isRemoved = attributeId && changes.slice(0, index).some((earlier) =>
            earlier.value === null && earlier.type === type && earlier.name === name
            && (!earlier.attributeId || earlier.attributeId === attributeId));
        if (isRemoved) {
            throw new ValidationError(`The attribute '${attributeId}' is removed by an earlier change.`);
        }
    }
}

/** Refuses a label of the reminder service, which only the reminder code writes. */
function checkWritable(name: unknown) {
    if (typeof name === "string" && isReminderServiceLabel(name)) {
        throw new ValidationError(`The label '${name}' is kept by Trilium and cannot be changed.`);
    }
}
