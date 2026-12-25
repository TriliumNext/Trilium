import type { NextFunction, Request, RequestHandler, Response, Router } from "express";
import type { ParamsDictionary } from "express-serve-static-core";

import { becca } from "@triliumnext/core";
import { bindEmitter } from "../cls_provider.js";
import type { ApiRequestHandler, SyncRouteRequestHandler } from "../routes/route_api.js";
import { cls } from "@triliumnext/core";
import config from "../services/config.js";
import etapiTokenService from "../services/etapi_tokens.js";
import { getLog } from "@triliumnext/core";
import sql from "../services/sql.js";
import type { EtapiAccess, EtapiPermission, ValidatorMap } from "./etapi-interface.js";
const GENERIC_CODE = "GENERIC";

type HttpMethod = "all" | "get" | "post" | "put" | "delete" | "patch" | "options" | "head";

interface RouteOptions {
    /** The flag that a request needs, beyond a valid token. */
    permission?: EtapiPermission;
}

const noAuthentication = config.General && config.General.noAuthentication === true;

class EtapiError extends Error {
    statusCode: number;
    code: string;

    constructor(statusCode: number, code: string, message: string) {
        super(message);

        // Set the prototype explicitly.
        Object.setPrototypeOf(this, EtapiError.prototype);

        this.statusCode = statusCode;
        this.code = code;
    }
}

function sendError(res: Response, statusCode: number, code: string, message: string) {
    return res
        .set("Content-Type", "application/json")
        .status(statusCode)
        .send(
            JSON.stringify({
                status: statusCode,
                code,
                message
            })
        );
}

/** Accepts a request with a valid token, or any request where authentication is turned off. */
function checkEtapiAuth(req: Request, res: Response, next: NextFunction) {
    const access = resolveAccess(req.headers.authorization);
    if (!access) {
        sendError(res, 401, "NOT_AUTHENTICATED", "Not authenticated");
        return;
    }

    res.locals.etapiAccess = access;
    next();
}

/**
 * The token and the flags of a request with this `Authorization` header, or `null` for a request
 * that is not authenticated.
 */
function resolveAccess(authorization: string | undefined): EtapiAccess | null {
    const token = etapiTokenService.getTokenByAuthHeader(authorization);
    if (!token && !noAuthentication) {
        return null;
    }
    return { token, permissions: etapiTokenService.getPermissions(token) };
}

/** The token and the flags of a request that `checkEtapiAuth` accepted. */
function getAccess(res: Response): EtapiAccess {
    const access = res.locals.etapiAccess as EtapiAccess | undefined;
    if (!access) {
        throw new Error("The route has no access of its request.");
    }
    return access;
}

function processRequest<P extends ParamsDictionary>(req: Request<P>, res: Response, routeHandler: ApiRequestHandler<P>, next: NextFunction, method: string, path: string) {
    try {
        bindEmitter(req);
        bindEmitter(res);

        const refusal = cls.init(() => {
            cls.set("componentId", "etapi");
            cls.set("localNowDateTime", req.headers["trilium-local-now-datetime"]);

            return sql.transactional(() => runHandler(req, res, routeHandler, next));
        });
        if (refusal) {
            logRefusal(method, path, refusal);
            sendError(res, refusal.statusCode, refusal.code, refusal.message);
        }
    } catch (e: unknown) {
        handleRequestError(e, res, method, path);
    }
}

/** Logs a handler's error and answers with its ETAPI error code, or the generic one. */
function handleRequestError(e: unknown, res: Response, method: string, path: string) {
    const error = e instanceof Error ? e : new Error(String(e));
    if (isRefusal(error)) {
        logRefusal(method, path, error);
    } else {
        getLog().error(`${method} ${path} threw exception ${error.message} `
            + `with stacktrace: ${error.stack}`);
    }

    if (error instanceof EtapiError) {
        sendError(res, error.statusCode, error.code, error.message);
    } else {
        sendError(res, 500, GENERIC_CODE, error.message);
    }
}

/**
 * Runs a route in its transaction. A refusal that wrote nothing is returned, so that the
 * transaction ends instead of rolling back; a refusal after a write is thrown on.
 */
function runHandler<P extends ParamsDictionary>(
    req: Request<P>,
    res: Response,
    routeHandler: ApiRequestHandler<P>,
    next: NextFunction
): EtapiError | null {
    const changesBefore = getTotalChanges();
    try {
        routeHandler(req, res, next);
        return null;
    } catch (e: unknown) {
        if (isRefusal(e) && getTotalChanges() === changesBefore) {
            return e;
        }
        throw e;
    }
}

/** The rows that the connection changed since it opened, rolled back changes included. */
function getTotalChanges() {
    return sql.getValue<number>("SELECT total_changes()");
}

function isRefusal(e: unknown): e is EtapiError {
    return e instanceof EtapiError && e.statusCode < 500;
}

/** Logs a refusal by its route, status and code. Its message can contain text of the caller. */
function logRefusal(method: string, path: string, refusal: EtapiError) {
    const { statusCode, code } = refusal;
    getLog().info(`${method.toUpperCase()} ${path} refused with ${statusCode} ${code}`);
}

/** Registers a route behind the check of its token and, where it declares one, its flag. */
function route<P extends ParamsDictionary>(
    router: Router,
    method: HttpMethod,
    path: string,
    routeHandler: SyncRouteRequestHandler<P>,
    options: RouteOptions = {}
) {
    router[method](path, checkEtapiAuth, (req: Request<P>, res: Response, next: NextFunction) => {
        const { permission } = options;
        if (permission && !getAccess(res).permissions.has(permission)) {
            const refusal = createPermissionError();
            logRefusal(method, path, refusal);
            sendError(res, refusal.statusCode, refusal.code, refusal.message);
            return;
        }
        processRequest(req, res, routeHandler, next, method, path);
    });
}

/** The refusal of a request that its token has no permission for. */
function createPermissionError() {
    return new EtapiError(403, "PERMISSION_DENIED",
        "The token lacks the permission for this request.");
}

function NOT_AUTHENTICATED_ROUTE<P extends ParamsDictionary>(router: Router, method: HttpMethod, path: string, middleware: RequestHandler[], routeHandler: SyncRouteRequestHandler<P>) {
    router[method](path, ...middleware, (req: Request<P>, res: Response, next: NextFunction) => processRequest(req, res, routeHandler, next, method, path));
}

function getAndCheckNote(noteId: string) {
    const note = becca.getNote(noteId);

    if (note) {
        return note;
    }
    throw new EtapiError(404, "NOTE_NOT_FOUND", `Note '${noteId}' not found.`);

}

function getAndCheckAttachment(attachmentId: string) {
    const attachment = becca.getAttachment(attachmentId);

    if (attachment) {
        return attachment;
    }
    throw new EtapiError(404, "ATTACHMENT_NOT_FOUND", `Attachment '${attachmentId}' not found.`);

}

function getAndCheckBranch(branchId: string) {
    const branch = becca.getBranch(branchId);

    if (branch) {
        return branch;
    }
    throw new EtapiError(404, "BRANCH_NOT_FOUND", `Branch '${branchId}' not found.`);

}

function getAndCheckAttribute(attributeId: string) {
    const attribute = becca.getAttribute(attributeId);

    if (attribute) {
        return attribute;
    }
    throw new EtapiError(404, "ATTRIBUTE_NOT_FOUND", `Attribute '${attributeId}' not found.`);

}

function getAndCheckRevision(revisionId: string) {
    const revision = becca.getRevision(revisionId);

    if (revision) {
        return revision;
    }
    throw new EtapiError(404, "REVISION_NOT_FOUND", `Revision '${revisionId}' not found.`);
}

/** Returns the body of a content upload, which only the text, JSON and binary parsers produce. */
function getContentBody(req: Request): string | Buffer {
    if (typeof req.body === "string" || Buffer.isBuffer(req.body)) {
        return req.body;
    }

    const contentType = req.headers["content-type"] ?? "none";
    throw new EtapiError(400, "UNSUPPORTED_CONTENT_TYPE",
        `Content type '${contentType}' is not supported. Send text as 'text/plain', JSON as 'application/json' and binary data as 'application/octet-stream'.`);
}

function validateAndPatch(target: any, source: any, allowedProperties: ValidatorMap) {
    for (const key of Object.keys(source)) {
        if (!(key in allowedProperties)) {
            throw new EtapiError(400, "PROPERTY_NOT_ALLOWED", `Property '${key}' is not allowed for this method.`);
        } else {
            for (const validator of allowedProperties[key]) {
                const validationResult = validator(source[key]);

                if (validationResult) {
                    throw new EtapiError(400, "PROPERTY_VALIDATION_ERROR", `Validation failed on property '${key}': ${validationResult}.`);
                }
            }
        }
    }

    // validation passed, let's patch
    for (const propName of Object.keys(source)) {
        target[propName] = source[propName];
    }
}

export default {
    EtapiError,
    sendError,
    handleRequestError,
    route,
    getAccess,
    resolveAccess,
    createPermissionError,
    NOT_AUTHENTICATED_ROUTE,
    GENERIC_CODE,
    validateAndPatch,
    getContentBody,
    getAndCheckNote,
    getAndCheckBranch,
    getAndCheckAttribute,
    getAndCheckAttachment,
    getAndCheckRevision
};
