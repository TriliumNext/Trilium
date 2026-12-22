import {
    ensureShareHighlighting, getShareRoutes, handleShareRequest, SHARE_PAGE_PATHS, type ShareReply,
    type ShareRequest
} from "@triliumnext/core/src/share/index.js";
import type { NextFunction, Request, Response, Router } from "express";
import { ipKeyGenerator } from "express-rate-limit";

import { registerShareProvider } from "./share_provider.js";

/** The guesses at `#shareCredentials` one address can make per window, as with the login. */
const GUESS_LIMIT = 10;
const GUESS_WINDOW_MS = 15 * 60 * 1000;

/** Mounts the share routes on the Express router, one adapter per transport-neutral core handler. */
function register(router: Router) {
    registerShareProvider();
    const guessLimiter = createGuessLimiter();

    for (const route of getShareRoutes()) {
        router.get(route.path, guessLimiter.refuseOverLimit, async (req, res) => {
            if (SHARE_PAGE_PATHS.has(route.path)) {
                await ensureShareHighlighting();
            }
            send(res, handleShareRequest(route, toShareRequest(req, () => guessLimiter.record(req))));
        });
    }
}

function toShareRequest(req: Request, onCredentialGuess: () => void): ShareRequest {
    return {
        path: req.path,
        // Express types a repeated path parameter as an array; the share patterns declare each of
        // theirs once, so every match here is a single segment.
        params: req.params as Record<string, string | undefined>,
        query: req.query as Record<string, string | string[] | undefined>,
        getHeader: (name: string) => req.header(name),
        onCredentialGuess
    };
}

/**
 * Counts the guesses core reports per client address and answers 429 to the requests that carry
 * credentials once an address reaches {@link GUESS_LIMIT}. Requests without credentials always
 * pass, so the shares without a password stay readable. express-rate-limit is not used because it
 * counts every request on arrival, which a page loading many images at once would exceed.
 */
function createGuessLimiter() {
    const windows = new Map<string, { count: number; resetAt: number }>();
    const keyOf = (req: Request) => ipKeyGenerator(req.ip ?? "");

    return {
        refuseOverLimit(req: Request, res: Response, next: NextFunction) {
            const window = windows.get(keyOf(req));
            if (!req.header("authorization") || !window || window.count < GUESS_LIMIT) {
                next();
                return;
            }

            res.setHeader("Retry-After", String(Math.ceil((window.resetAt - Date.now()) / 1000)));
            res.status(429).type("text/plain").send("Too many attempts, please try again later.");
        },

        record(req: Request) {
            const key = keyOf(req);
            const window = windows.get(key);
            if (window) {
                window.count++;
                return;
            }

            windows.set(key, { count: 1, resetAt: Date.now() + GUESS_WINDOW_MS });
            setTimeout(() => windows.delete(key), GUESS_WINDOW_MS).unref();
        }
    };
}

function send(res: Response, reply: ShareReply) {
    if (reply.redirect) {
        res.redirect(reply.redirect);

        return;
    }

    for (const [name, value] of Object.entries(reply.headers)) {
        res.setHeader(name, value);
    }

    if (reply.body === undefined) {
        res.sendStatus(reply.status);

        return;
    }

    res.status(reply.status).send(reply.body instanceof Uint8Array ? Buffer.from(reply.body) : reply.body);
}

export default {
    register
};
