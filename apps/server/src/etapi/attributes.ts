import {
    type AttributeRow, isReminderGrantLabel, isReminderServiceLabel
} from "@triliumnext/commons";
import type { Response, Router } from "express";

import { attributes as attributeService } from "@triliumnext/core";

import { becca } from "@triliumnext/core";
import eu from "./etapi_utils.js";
import type { ValidatorMap } from "./etapi-interface.js";
import mappers from "./mappers.js";
import v from "./validators.js";

function register(router: Router) {
    eu.route<{ attributeId: string }>(router, "get", "/etapi/attributes/:attributeId", (req, res, next) => {
        const attribute = eu.getAndCheckAttribute(req.params.attributeId);

        res.json(mappers.mapAttributeToPojo(attribute));
    });

    const ALLOWED_PROPERTIES_FOR_CREATE_ATTRIBUTE: ValidatorMap = {
        attributeId: [v.mandatory, v.notNull, v.isValidEntityId],
        noteId: [v.mandatory, v.notNull, v.isNoteId],
        type: [v.mandatory, v.notNull, v.isAttributeType],
        name: [v.mandatory, v.notNull, v.isString],
        value: [v.notNull, v.isString],
        isInheritable: [v.notNull, v.isBoolean],
        position: [v.notNull, v.isInteger]
    };

    eu.route(router, "post", "/etapi/attributes", (req, res, next) => {
        if (req.body.type === "relation") {
            eu.getAndCheckNote(req.body.value);
        }

        const _params = {};
        eu.validateAndPatch(_params, req.body, ALLOWED_PROPERTIES_FOR_CREATE_ATTRIBUTE);
        const params: AttributeRow = _params as AttributeRow;
        checkReminderLabel(res, params.type, params.name);

        if (params.attributeId && becca.getAttribute(params.attributeId)) {
            throw new eu.EtapiError(409, "ATTRIBUTE_ALREADY_EXISTS", `Attribute '${params.attributeId}' already exists.`);
        }

        try {
            const attr = attributeService.createAttribute(params);

            res.status(201).json(mappers.mapAttributeToPojo(attr));
        } catch (e: any) {
            throw new eu.EtapiError(500, eu.GENERIC_CODE, e.message);
        }
    });

    const ALLOWED_PROPERTIES_FOR_PATCH_LABEL = {
        value: [v.notNull, v.isString],
        position: [v.notNull, v.isInteger]
    };

    const ALLOWED_PROPERTIES_FOR_PATCH_RELATION = {
        position: [v.notNull, v.isInteger]
    };

    eu.route<{ attributeId: string }>(router, "patch", "/etapi/attributes/:attributeId", (req, res, next) => {
        const attribute = eu.getAndCheckAttribute(req.params.attributeId);
        checkReminderLabel(res, attribute.type, attribute.name);

        if (attribute.type === "label") {
            eu.validateAndPatch(attribute, req.body, ALLOWED_PROPERTIES_FOR_PATCH_LABEL);
        } else if (attribute.type === "relation") {
            if (req.body.value !== undefined) {
                eu.getAndCheckNote(req.body.value);
            }

            eu.validateAndPatch(attribute, req.body, ALLOWED_PROPERTIES_FOR_PATCH_RELATION);
        }

        attribute.save();

        res.json(mappers.mapAttributeToPojo(attribute));
    });

    eu.route<{ attributeId: string }>(router, "delete", "/etapi/attributes/:attributeId", (req, res, next) => {
        const attribute = becca.getAttribute(req.params.attributeId);

        if (!attribute) {
            return res.sendStatus(204);
        }
        checkReminderLabel(res, attribute.type, attribute.name);

        attribute.markAsDeleted();

        res.sendStatus(204);
    });
}

export default {
    register
};

/**
 * Refuses a label of the reminder service, which only the reminder code writes, and a label that
 * defines a reminder to a token without `notifications:write`, since it raises notifications.
 */
function checkReminderLabel(res: Response, type: string, name: string) {
    if (isReminderServiceLabel(name)) {
        throw new eu.EtapiError(400, "ATTRIBUTE_RESERVED_NAME",
            `The label '${name}' is kept by Trilium and cannot be changed.`);
    }
    if (type === "label" && isReminderGrantLabel(name)
        && !eu.getAccess(res).permissions.has("notifications:write")) {
        throw eu.createPermissionError();
    }
}
