/**
 * @module
 *
 * `api.notifications` of backend scripts: the notification API over the service, with the script's
 * note as the producer.
 */
import type {
    NotificationApi,
    NotificationInput,
    NotificationPatch,
    NotificationRef,
    TransientNotificationHandle,
    TransientNotificationInput,
    TriliumNotification
} from "@triliumnext/commons";
import {
    readTransientScope,
    TransientNotificationSetters
} from "@triliumnext/commons/src/lib/notification_rules.js";

import becca from "../../becca/becca.js";
import * as cls from "../context.js";
import { getScriptUserId } from "../script_trust.js";
import userService from "../user_service.js";
import { randomString } from "../utils/index.js";
import { getNotificationService } from "./index.js";
import { NotificationError } from "./model.js";
import type { NotificationProducer } from "./service.js";

const TRANSIENT_ID_LENGTH = 16;

/**
 * The notification API of a backend script. Each method works at once, inside the script's
 * transaction, and resolves to its result, so that a script reads as one of the frontend does. It
 * acts for the user of the script, who is not always the one whose change started it.
 *
 * @param noteId the note that names the script as the producer: see `getScriptSourceNoteId()`.
 */
export function createScriptNotificationApi(noteId: string): NotificationApi {
    const producer: NotificationProducer = { kind: "script", noteId };
    const service = () => getNotificationService();
    const run = <T>(callback: () => T) => runAsScriptUser(noteId, callback);

    return {
        create: async (input: NotificationInput) =>
            run(() => service().create(input, producer).notification),
        update: async (target: string | TriliumNotification, patch: NotificationPatch) => {
            const isNotification = typeof target !== "string";
            try {
                return run(() => service().update(isNotification ? target?.id : target, patch,
                    producer, isNotification ? target?.revision : undefined));
            } catch (e) {
                if (e instanceof NotificationError
                    && (e.code === "stale-revision" || e.code === "not-found")) {
                    return null;
                }
                throw e;
            }
        },
        dismiss: async (target: string | NotificationRef) => {
            run(() => {
                if (typeof target === "string") {
                    service().dismissById(target);
                } else {
                    service().dismiss([ target ], "handler");
                }
            });
        },
        getById: async (id: string) => run(() => service().getById(id)),
        getByTag: async (tag: string) => run(() => service().getByTag(tag)),
        createTransientNotification: (input: TransientNotificationInput, options?: unknown) => {
            // A backend has no window of its own, so it takes the `shared` scope only.
            if (readTransientScope(options) !== "shared") {
                throw new NotificationError("invalid-input");
            }
            return run(() => new ScriptTransientHandle(input, producer));
        }
    };
}

function runAsScriptUser<T>(noteId: string, callback: () => T): T {
    const note = becca.allNotes[noteId];
    const userId = note && userService.hasSeveralUsers() ? getScriptUserId(note) : null;
    return userId ? cls.runAsUser(userId, callback) : callback();
}

/**
 * A transient notification of a backend script, which lasts until it is dismissed or the process
 * ends. Each setter sends the change at once, and throws what the service refuses.
 */
class ScriptTransientHandle extends TransientNotificationSetters
    implements TransientNotificationHandle {

    readonly id = randomString(TRANSIENT_ID_LENGTH);
    private input: TransientNotificationInput;
    private token: string;
    private isDismissed = false;

    /** @throws NotificationError for input that fails a check, and a create beyond the limits. */
    constructor(
        input: TransientNotificationInput,
        private readonly producer: NotificationProducer
    ) {
        super();
        this.input = { ...input };
        this.token = getNotificationService().putTransient(this.id, this.input, producer);
    }

    dismiss() {
        if (this.isDismissed) {
            return;
        }
        this.isDismissed = true;
        getNotificationService().dismissTransient(this.id, this.token);
    }

    protected change(patch: TransientNotificationInput) {
        if (this.isDismissed) {
            return;
        }
        const input = { ...this.input, ...patch };
        this.token = getNotificationService()
            .putTransient(this.id, input, this.producer, this.token);
        this.input = input;
    }

}
