import type { PasswordFailureCode } from "@triliumnext/commons";

import server from "./server.js";
import protectedSessionHolder from "./protected_session_holder.js";
import toastService from "./toast.js";
import type { ToastOptionsWithRequiredId } from "./toast.js";
import ws from "./ws.js";
import appContext from "../components/app_context.js";
import utils from "./utils.js";
import options from "./options.js";
import { t } from "./i18n.js";

let protectedSessionDeferred: JQuery.Deferred<any, any, any> | null = null;

// TODO: Deduplicate with server when possible.
interface Response {
    /** `false` only for a right password whose data key cannot be read, with the `code` of it. */
    success: boolean;
    code?: PasswordFailureCode;
}

/**
 * Whether a right password failed to open the data key of protected notes since the page loaded.
 */
let isDataKeyUnreadable = false;

interface Message {
    taskId: string;
    data: {
        protect: boolean;
    };
}

async function leaveProtectedSession() {
    if (protectedSessionHolder.isProtectedSessionAvailable()) {
        try {
            await protectedSessionHolder.resetProtectedSession();
        } catch {
            // The server's message, such as that others are still in the session, is already shown as a toast.
        }
    }
}

/** returned promise resolves with true if new protected session was established, false if no action was necessary */
function enterProtectedSession() {
    const dfd = $.Deferred();

    if (!options.is("isPasswordSet")) {
        appContext.triggerCommand("showPasswordNotSet");
        return dfd;
    }

    if (protectedSessionHolder.isProtectedSessionAvailable()) {
        dfd.resolve(false);
    } else {
        // using deferred instead of promise because it allows resolving from the outside
        protectedSessionDeferred = dfd;

        appContext.triggerCommand("showProtectedSessionPasswordDialog");
    }

    return dfd.promise();
}

/** Resolves with `false` when the password is wrong, after showing an error toast. */
async function setupProtectedSession(password: string) {
    let response: Response;
    try {
        response = await server.post<Response>("login/protected", { password: password });
    } catch {
        // The server's message, such as that of a wrong password, is already shown as a toast.
        return false;
    }

    if (!response.success) {
        isDataKeyUnreadable = true;
        toastService.showError(t("protected_session.data_key_unreadable"), 15000);
        return false;
    }

    protectedSessionHolder.enableProtectedSession();
    return true;
}

ws.subscribeToMessages(async (message) => {
    if (message.type === "protectedSessionLogin") {
        await ws.reloadFroca();

        appContext.triggerEvent("protectedSessionStarted", {});

        appContext.triggerCommand("closeProtectedSessionPasswordDialog");

        if (protectedSessionDeferred !== null) {
            protectedSessionDeferred.resolve(true);
            protectedSessionDeferred = null;
        }

        toastService.showMessage(t("protected_session.started"));
    } else if (message.type === "protectedSessionLogout") {
        utils.reloadFrontendApp(`Protected session logout`);
    }
});

async function protectNote(noteId: string, protect: boolean, includingSubtree: boolean) {
    await enterProtectedSession();

    await server.put(`notes/${noteId}/protect/${protect ? 1 : 0}?subtree=${includingSubtree ? 1 : 0}`);
}

function makeToast(message: Message, text: string): ToastOptionsWithRequiredId {
    return {
        id: message.taskId,
        message: text,
        icon: message.data.protect ? "check-shield" : "shield"
    };
}

ws.subscribeToMessages(async (message) => {
    if (!("taskType" in message) || message.taskType !== "protectNotes") {
        return;
    }

    const isProtecting = message.data?.protect;

    if (message.type === "taskError") {
        toastService.closePersistent(message.taskId);
        toastService.showError(message.message);
    } else if (message.type === "taskProgressCount") {
        const count = message.progressCount;
        const text = isProtecting ? t("protected_session.protecting-in-progress", { count }) : t("protected_session.unprotecting-in-progress-count", { count });
        toastService.showPersistent(makeToast(message, text));
    } else if (message.type === "taskSucceeded") {
        const text = isProtecting ? t("protected_session.protecting-finished-successfully") : t("protected_session.unprotecting-finished-successfully");
        const toast = makeToast(message, text);
        toast.timeout = 3000;

        toastService.showPersistent(toast);
    }
});

export default {
    protectNote,
    enterProtectedSession,
    leaveProtectedSession,
    setupProtectedSession,
    wasDataKeyUnreadable: () => isDataKeyUnreadable
};
