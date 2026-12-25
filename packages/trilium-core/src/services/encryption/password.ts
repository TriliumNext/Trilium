import type { ChangePasswordResponse } from "@triliumnext/commons";
import { t } from "i18next";

import events from "../events.js";
import options from "../options.js";
import protectedSessionService from "../protected_session.js";
import { getSql } from "../sql/index.js";
import scryptService from "./scrypt.js";
import passwordEncryptionService from "./password_encryption.js";
import dataEncryption from "./data_encryption.js";
import { encodeBase64, encodeUtf8 } from "../utils/binary.js";
import { getCrypto } from "./crypto.js";
import ws from "../ws.js";

/**
 * Generates a random secure token encoded as base64.
 * @param bytes - Number of random bytes to generate
 */
function randomSecureToken(bytes: number): string {
    return encodeBase64(getCrypto().randomBytes(bytes));
}

/**
 * Checks if a password has been set.
 */
export function isPasswordSet(): boolean {
    const sql = getSql();
    return !!sql.getValue("SELECT value FROM options WHERE name = 'passwordVerificationHash'");
}

/**
 * Changes the password from currentPassword to newPassword.
 * Re-encrypts the data key with the new password and closes the protected session.
 *
 * Refuses when the data key does not open. Every key is derived from one snapshot of the password
 * options and the result is written in one transaction, which fails the change when another one has
 * committed since the snapshot, so that neither a failure nor an overlapping change leaves a data key
 * that no password opens.
 */
export async function changePassword(
    currentPassword: string,
    newPassword: string
): Promise<ChangePasswordResponse> {
    if (!isPasswordSet()) {
        throw new Error("Password has not been set yet, so it cannot be changed. Use 'setPassword' instead.");
    }

    const stored = readPasswordOptions();
    const currentHash = encodeBase64(
        await scryptService.getScryptHash(currentPassword, stored.passwordVerificationSalt)
    );

    if (!getCrypto().constantTimeCompare(encodeUtf8(currentHash), encodeUtf8(stored.passwordVerificationHash))) {
        return {
            success: false,
            message: "Given current password doesn't match hash"
        };
    }

    // Read strictly from the snapshot, as `passwordEncryptionService.getDataKey()` reads the options.
    const currentDerivedKey = await scryptService.getScryptHash(
        currentPassword, stored.passwordDerivedKeySalt);
    const dataKey = dataEncryption.decryptStrictly(currentDerivedKey, stored.encryptedDataKey);
    if (!dataKey) {
        return {
            success: false,
            message: t("password.change-data-key-unreadable"),
            code: "data-key-unreadable"
        };
    }

    const next = await derivePasswordOptions(newPassword, dataKey);

    const result = getSql().transactional((): ChangePasswordResponse => {
        const now = readPasswordOptions();

        if (PASSWORD_OPTIONS.some((name) => now[name] !== stored[name])) {
            return {
                success: false,
                message: t("password.changed-concurrently")
            };
        }

        for (const name of PASSWORD_OPTIONS) {
            options.setOption(name, next[name]);
        }

        return {
            success: true
        };
    });

    if (result.success) {
        leaveProtectedSession();
    }

    return result;
}

/**
 * Sets the initial password for a new installation.
 * Creates all necessary password-related options.
 *
 * When `encryptedDataKey` still holds a key, only the hash row was emptied, by a fault or by a sync
 * peer, without a reset: only the password that opens the key is accepted, and the key is kept.
 */
export async function setPassword(password: string): Promise<ChangePasswordResponse> {
    if (isPasswordSet()) {
        throw new Error(PASSWORD_SET_ALREADY);
    }

    if (options.getOptionOrNull("encryptedDataKey")) {
        return restorePassword(password);
    }

    // Generate a random 16-byte data key and encrypt it with the password
    const next = await derivePasswordOptions(password, getCrypto().randomBytes(16));

    getSql().transactional(() => {
        // Another request can have set a password while the keys were derived.
        if (isPasswordSet()) {
            throw new Error(PASSWORD_SET_ALREADY);
        }

        for (const name of PASSWORD_OPTIONS) {
            options.createOption(name, next[name], true);
        }
    });

    return {
        success: true
    };
}

/** Writes the hash and its salt again from a password that opens the stored data key. */
async function restorePassword(password: string): Promise<ChangePasswordResponse> {
    if (!(await passwordEncryptionService.getDataKey(password))) {
        return {
            success: false,
            message: t("password.restore-refused"),
            code: "password-not-restored"
        };
    }

    const verificationSalt = randomSecureToken(32);
    const verificationHash = encodeBase64(
        await scryptService.getScryptHash(password, verificationSalt)
    );
    getSql().transactional(() => {
        // Another request can have restored the password, and changed it, while the hash was derived.
        if (isPasswordSet()) {
            throw new Error(PASSWORD_SET_ALREADY);
        }

        options.setOption("passwordVerificationSalt", verificationSalt);
        options.setOption("passwordVerificationHash", verificationHash);
    });

    return {
        success: true
    };
}

/**
 * Resets the password by clearing all password-related options.
 * This should be used when the user has forgotten their password.
 * WARNING: This will make all protected notes inaccessible.
 */
export function resetPassword(): ChangePasswordResponse {
    const sql = getSql();
    sql.transactional(() => {
        options.setOption("passwordVerificationSalt", "");
        options.setOption("passwordDerivedKeySalt", "");
        options.setOption("encryptedDataKey", "");
        options.setOption("passwordVerificationHash", "");
    });

    return {
        success: true
    };
}

const PASSWORD_OPTIONS = [
    "passwordVerificationSalt",
    "passwordDerivedKeySalt",
    "passwordVerificationHash",
    "encryptedDataKey"
] as const;

type PasswordOptions = Record<(typeof PASSWORD_OPTIONS)[number], string>;

const PASSWORD_SET_ALREADY = "Password is set already. Either change it or perform 'reset password' first.";

function readPasswordOptions(): PasswordOptions {
    return {
        passwordVerificationSalt: options.getOption("passwordVerificationSalt"),
        passwordDerivedKeySalt: options.getOption("passwordDerivedKeySalt"),
        passwordVerificationHash: options.getOption("passwordVerificationHash"),
        encryptedDataKey: options.getOption("encryptedDataKey")
    };
}

/** Derives the password options for `password` under fresh salts, from arguments alone. */
async function derivePasswordOptions(
    password: string,
    dataKey: Uint8Array
): Promise<PasswordOptions> {
    const passwordVerificationSalt = randomSecureToken(32);
    const passwordDerivedKeySalt = randomSecureToken(32);
    const verificationHash = await scryptService.getScryptHash(password, passwordVerificationSalt);
    const derivedKey = await scryptService.getScryptHash(password, passwordDerivedKeySalt);

    return {
        passwordVerificationSalt,
        passwordDerivedKeySalt,
        passwordVerificationHash: encodeBase64(verificationHash),
        encryptedDataKey: dataEncryption.encrypt(derivedKey, dataKey)
    };
}

function leaveProtectedSession() {
    if (protectedSessionService.isProtectedSessionAvailable()) {
        protectedSessionService.resetDataKey();
        events.emit(events.LEAVE_PROTECTED_SESSION);
        ws.sendMessageToAllClients({ type: "protectedSessionLogout" });
    }
}

let lastSeenPasswordHash: string | null = null;

/**
 * Ends the protected session of this backend when sync brings a different password hash, as a
 * change made here does, so that a password a peer set finds no data key in memory. A row with the
 * hash this backend last saw changes nothing, since sync applies every row of the same date.
 */
export function startProtectedSessionEndOnPasswordChange() {
    lastSeenPasswordHash = options.getOptionOrNull("passwordVerificationHash");

    events.subscribe(events.ENTITY_CHANGED, ({ entityName, entity }) => {
        if (entityName === "options" && entity.name === "passwordVerificationHash") {
            lastSeenPasswordHash = entity.value;
        }
    });

    events.subscribe(events.ENTITY_CHANGE_SYNCED, ({ entityName, entityRow }) => {
        if (entityName !== "options" || entityRow.name !== "passwordVerificationHash"
            || entityRow.value === lastSeenPasswordHash) {
            return;
        }

        lastSeenPasswordHash = entityRow.value;
        leaveProtectedSession();
    });
}

export default {
    isPasswordSet,
    changePassword,
    setPassword,
    resetPassword,
    startProtectedSessionEndOnPasswordChange
};
