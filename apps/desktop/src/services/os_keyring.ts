import type { OsKeyProtector } from "@triliumnext/server/src/services/keyring/protectors.js";
import electron from "electron";

const LINUX_HARDCODED_KEY_TAG = "v10";

/**
 * Whether the OS has somewhere safe to keep a secret.
 *
 * `isAsyncEncryptionAvailable()` alone is not enough. On Linux without a keyring or the Secret
 * portal, Chromium encrypts with a hardcoded key and tags the ciphertext `v10`, so the file would
 * be plaintext in all but name. The tag is the only place `safeStorage` reveals which key it used.
 */
export async function isKeyringAvailable(): Promise<boolean> {
    if (!electron.app.isReady() || !await electron.safeStorage.isAsyncEncryptionAvailable()) {
        return false;
    }
    if (process.platform !== "linux") {
        return true;
    }

    const probe = await electron.safeStorage.encryptStringAsync("probe");
    return probe.subarray(0, LINUX_HARDCODED_KEY_TAG.length).toString() !== LINUX_HARDCODED_KEY_TAG;
}

/**
 * The protector of the keyring's data key over `safeStorage`. The keyring opens before Electron
 * is ready, so each call waits for that first.
 */
export const osKeyProtector: OsKeyProtector = {
    async isAvailable() {
        await electron.app.whenReady();
        return await isKeyringAvailable();
    },
    async seal(text) {
        await electron.app.whenReady();
        return await electron.safeStorage.encryptStringAsync(text);
    },
    async open(blob) {
        await electron.app.whenReady();
        const { result, shouldReEncrypt } = await electron.safeStorage.decryptStringAsync(blob);
        return { text: result, shouldReEncrypt };
    }
};
