/**
 * @module
 *
 * The keyring of the server and of the desktop app: the sealed table in the data directory. It
 * opens at the start without holding it back, and learns the document of the database once that
 * opens. A keyring that is locked then raises one notification.
 */
import type { KeyringStatus } from "@triliumnext/commons";
import {
    becca_loader as beccaLoader,
    cls,
    getLog,
    notifications,
    options,
    sql_init as sqlInit
} from "@triliumnext/core";
import { initSecretFetch } from "@triliumnext/core/src/services/keyring/script_secrets.js";
import { NotificationError } from "@triliumnext/core/src/services/notifications/model.js";
import { t } from "i18next";

import config from "../config.js";
import dataDir from "../data_dir.js";
import { type OsKeyProtector, readKeyringEnvironment } from "./protectors.js";
import { SealedTableKeyring } from "./sealed_table.js";
import { secretFetchPort } from "./secret_fetch.js";

export type KeyringDevice = "server" | "desktop";

const KEYRING_PRODUCER = { kind: "built-in", name: "trilium:keyring" } as const;
const ADVANCED_OPTIONS_LINK = "#root/_hidden/_options/_optionsAdvanced";

/**
 * Makes the keyring of this process from the keyring's variables of the environment, and lets
 * `api.secrets.fetch()` send requests.
 *
 * @param osProtector the keyring of the operating system, which only the desktop app has.
 */
export function createServerKeyring(device: KeyringDevice, osProtector?: OsKeyProtector) {
    initSecretFetch(secretFetchPort);
    const keyring = new SealedTableKeyring({
        dataDir: dataDir.TRILIUM_DATA_DIR,
        environment: readKeyringEnvironment(),
        osProtector
    });
    void sqlInit.dbReady
        .then(async () => {
            await keyring.setDocument(options.getOption("documentId"));
            await beccaLoader.beccaLoaded;
            raiseLockedNotice(keyring.getStatus(), device);
        })
        .catch(() => {
            getLog().error("The keyring could not be given the document of the database.");
        });
    return keyring;
}

/**
 * Raises the notification of a keyring that is locked for another reason than the setup. It
 * syncs, so its text names the device.
 */
export function raiseLockedNotice({ state, reason }: KeyringStatus, device: KeyringDevice) {
    if (state !== "locked" || !reason || reason === "no-document") {
        return;
    }
    const name = config.General.instanceName;
    const deviceText = name
        ? t(`keyring.device-${device}-named`, { name })
        : t(`keyring.device-${device}`);
    cls.initAsSystem(() => {
        try {
            notifications.getNotificationService().create({
                id: `trilium:keyring:locked:${device}`,
                category: "security",
                type: "standard",
                attentionLevel: "high",
                icon: "bx bx-lock-alt",
                title: t("keyring.locked-title"),
                description: t("keyring.locked-description", {
                    device: deviceText, reason: t(`keyring.reason-${reason}`)
                }),
                link: ADVANCED_OPTIONS_LINK
            }, KEYRING_PRODUCER);
        } catch (e) {
            const code = e instanceof NotificationError ? e.code : "internal";
            getLog().error(`Could not raise the notice of the locked keyring: ${code}.`);
        }
    });
}
