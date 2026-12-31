/**
 * @module
 *
 * The sealed table, the store of the server and of the desktop app. Its items live in the table
 * `keyring` of the database, each sealed with AES-256-GCM under a subkey of the data key and bound
 * to its document, owner and name. The data key lives in `keyring.json` under a protector, with the
 * device state beside it, and never in the database. Every call runs through one queue.
 */
import type { KeyringLockReason, KeyringStatus } from "@triliumnext/commons";
import { date_utils as dateUtils, events as eventService, getLog, getSql } from "@triliumnext/core";
import {
    checkIdentifier,
    checkValue,
    KeyringError,
    type KeyringProvider,
    type WriteGuard
} from "@triliumnext/core/src/services/keyring/keyring.js";
import crypto from "crypto";

import { getErrorCode } from "../notifications/delivery_record_file.js";
import {
    type KeyFile,
    type KeyFileRead,
    newInstallation,
    type ProtectedKey,
    publishKeyFile,
    randomAlphanumeric,
    readKeyFile,
    readSwapMarker,
    removeKeyFile,
    removeSwapMarker,
    replaceKeyFile,
    setAsideKeyFile,
    type StoredState,
    sweepTemporaryFiles,
    tightenPermissions,
    writeSwapMarker
} from "./key_file.js";
import {
    chooseProtector,
    DEFAULT_KDF,
    type KdfSettings,
    type KeyringEnvironment,
    openKey,
    type OsKeyProtector,
    protectKey,
    type ProtectorContext
} from "./protectors.js";
import {
    DATA_KEY_BYTES,
    deriveSubkey,
    isTagOf,
    ITEM_KEY_LABEL,
    openItem,
    sealItem,
    STATE_KEY_LABEL,
    tagText
} from "./sealing.js";

export interface SealedTableOptions {
    dataDir: string;
    environment: KeyringEnvironment;
    osProtector?: OsKeyProtector;
    /** The parameters of scrypt for a new wrap of the key. */
    kdf?: KdfSettings;
}

interface KeyringRow {
    owner: string;
    name: string;
    keyId: string;
    value: Uint8Array | null;
    revision: number;
}

interface StateEntry {
    value: string | null;
    revision: number;
}

interface DeviceState {
    installation: string;
    entries: Map<string, StateEntry>;
}

/** The open data key with its subkeys, and the protector's fields that a write of state keeps. */
interface OpenKey {
    keyId: string;
    dataKey: Buffer;
    itemKey: Buffer;
    stateKey: Buffer;
    protectedKey: ProtectedKey;
}

const SELECT_ROW = "SELECT owner, name, keyId, value, revision FROM keyring";

export class SealedTableKeyring implements KeyringProvider {

    private readonly dataDir: string;
    private readonly context: ProtectorContext;
    private readonly opened: Promise<void>;
    private queue: Promise<unknown>;

    private keyFile: KeyFileRead = { kind: "absent" };
    private key: OpenKey | null = null;
    private state: DeviceState = { installation: newInstallation(), entries: new Map() };
    /** The installation of a replacement that the key file does not hold yet. */
    private marker: string | null = null;
    private installation = this.state.installation;
    private documentId: string | null = null;
    /** Why the key cannot be used: the environment, the key file or its protector. */
    private keyReason: KeyringLockReason | null = null;
    /** Why the table cannot be used with the key file that is there. */
    private tableReason: "key-missing" | "key-unreadable" | null = null;
    private unreadable = 0;

    constructor(options: SealedTableOptions) {
        this.dataDir = options.dataDir;
        this.context = {
            environment: options.environment,
            osProtector: options.osProtector,
            kdf: options.kdf ?? DEFAULT_KDF
        };
        this.opened = this.open();
        this.queue = this.opened;
    }

    /** Settles once the key file is opened, or the keyring is locked. Never rejects. */
    whenOpened(): Promise<void> {
        return this.opened;
    }

    getStatus(): KeyringStatus {
        const reason = this.getLockReason();
        const status: KeyringStatus = {
            state: reason ? "locked" : this.key ? "unlocked" : "uninitialized",
            store: "sealed-table",
            installation: this.installation
        };
        if (this.keyFile.kind === "valid") {
            status.protector = this.keyFile.file.protector;
        }
        if (reason) {
            status.reason = reason;
        } else {
            status.unreadable = this.unreadable;
        }
        return status;
    }

    setDocument(documentId: string | null) {
        return this.enqueue(async () => {
            if (documentId === null) {
                await this.recordReplacement();
                return;
            }
            this.documentId = documentId;
            if (!this.keyReason) {
                await this.checkTable();
            }
            this.countUnreadable(documentId);
        });
    }

    get(owner: string, name: string) {
        return this.enqueue(() => this.readItem(owner, name));
    }

    has(owner: string, name: string) {
        return this.enqueue(() => this.readItem(owner, name) !== null);
    }

    getRevision(owner: string, name: string) {
        return this.enqueue(() => {
            checkIdentifier(owner);
            checkIdentifier(name);
            this.assertItems();
            return this.getRow(owner, name)?.revision ?? 0;
        });
    }

    set(owner: string, name: string, value: string, guard?: WriteGuard) {
        return this.enqueue(async () => {
            checkIdentifier(owner);
            checkIdentifier(name);
            checkValue(value);
            const documentId = this.assertItems();
            const row = this.getRow(owner, name);
            const revision = row?.revision ?? 0;
            this.checkGuard(revision, guard, !row || this.openRow(row, documentId) === null);
            const key = await this.ensureKey();
            const sealed = sealItem(
                key.itemKey, { keyId: key.keyId, documentId, owner, name }, value
            );
            this.writeRow(owner, name, key.keyId, sealed, revision + 1);
            this.countUnreadable(documentId);
        });
    }

    delete(owner: string, name: string, guard?: WriteGuard) {
        return this.enqueue(() => {
            checkIdentifier(owner);
            checkIdentifier(name);
            const documentId = this.assertItems();
            const row = this.getRow(owner, name);
            const isPresent = row !== null && this.openRow(row, documentId) !== null;
            this.checkGuard(row?.revision ?? 0, guard, !isPresent);
            if (!row || !isPresent) {
                return false;
            }
            this.writeRow(owner, name, row.keyId, null, row.revision + 1);
            this.countUnreadable(documentId);
            return true;
        });
    }

    getNames(owner: string) {
        return this.enqueue(() => {
            checkIdentifier(owner);
            const documentId = this.assertItems();
            const rows = getSql().getRows<KeyringRow>(
                `${SELECT_ROW} WHERE owner = ? AND value IS NOT NULL ORDER BY name`, [ owner ]);
            return rows.filter((row) => this.openRow(row, documentId) !== null)
                .map((row) => row.name);
        });
    }

    getOwners(prefix: string) {
        return this.enqueue(() => {
            const documentId = this.assertItems();
            const rows = getSql().getRows<KeyringRow>(
                `${SELECT_ROW} WHERE value IS NOT NULL ORDER BY owner`);
            const owners = rows.filter((row) => row.owner.startsWith(prefix)
                && this.openRow(row, documentId) !== null);
            return [ ...new Set(owners.map((row) => row.owner)) ];
        });
    }

    deleteOwner(owner: string, installation: string) {
        return this.enqueue(() => {
            checkIdentifier(owner);
            const documentId = this.requireDocument();
            this.checkGuard(0, { installation });
            getSql().execute("DELETE FROM keyring WHERE owner = ?", [ owner ]);
            this.countUnreadable(documentId);
        });
    }

    getDeviceState(name: string) {
        return this.enqueue(() => {
            checkIdentifier(name);
            this.assertDeviceState();
            return this.state.entries.get(name)?.value ?? null;
        });
    }

    getDeviceStateRevision(name: string) {
        return this.enqueue(() => {
            checkIdentifier(name);
            this.assertDeviceState();
            return this.state.entries.get(name)?.revision ?? 0;
        });
    }

    setDeviceState(name: string, value: string | null, guard?: WriteGuard) {
        return this.enqueue(async () => {
            checkIdentifier(name);
            if (value !== null) {
                checkValue(value);
            }
            this.assertDeviceState();
            if (!this.key) {
                this.assertItems();
            }
            const revision = this.state.entries.get(name)?.revision ?? 0;
            this.checkGuard(revision, guard);
            const key = await this.ensureKey();
            const entries = new Map(this.state.entries);
            entries.set(name, { value, revision: revision + 1 });
            await this.writeState(key, { installation: this.state.installation, entries });
        });
    }

    reset(installation: string) {
        return this.enqueue(async () => {
            this.requireDocument();
            this.checkGuard(0, { installation });
            const next = newInstallation();
            // The installation first, then the key, then the rows: a crash in between leaves a
            // keyring that is locked or empty, never one that still opens with the old key.
            await writeSwapMarker(this.dataDir, next);
            await removeKeyFile(this.dataDir);
            this.key = null;
            this.keyFile = { kind: "absent" };
            this.state = { installation: next, entries: new Map() };
            this.marker = next;
            this.installation = next;
            this.keyReason = this.context.environment.reason;
            this.unreadable = 0;
            try {
                getSql().execute("DELETE FROM keyring");
                this.tableReason = null;
            } catch (e) {
                // Rows without a key file lock the table, as they do at the next start.
                this.tableReason = "key-missing";
                throw e;
            } finally {
                eventService.emit(eventService.KEYRING_INSTALLATION_CHANGED);
            }
            getLog().info(
                "The keyring was reset: its items, its device state and its key are gone.");
        });
    }

    /** Runs a step after the opening and every earlier step, and turns a failure into a code. */
    private enqueue<T>(step: () => T | Promise<T>): Promise<T> {
        const result = this.queue.then(async () => {
            try {
                return await step();
            } catch (e) {
                throw toKeyringError(e);
            }
        });
        this.queue = result.catch(() => undefined);
        return result;
    }

    private async open() {
        try {
            await this.openKeyFile();
        } catch (e) {
            this.key = null;
            this.keyReason = "key-unreadable";
            getLog().error(`The keyring could not be opened: ${describeError(e)}.`);
        }
    }

    private async openKeyFile() {
        const remaining = await sweepTemporaryFiles(this.dataDir);
        if (remaining.length > 0) {
            getLog().error("Temporary files of the keyring could not be deleted: "
                + `${remaining.join(", ")}.`);
        }
        for (const name of tightenPermissions(this.dataDir)) {
            getLog().warn(`Other users can read ${name}, and the keyring cannot change that.`);
        }
        this.marker = await readSwapMarker(this.dataDir);
        if (this.marker) {
            this.installation = this.marker;
        }
        this.keyFile = await readKeyFile(this.dataDir);
        if (this.context.environment.reason) {
            this.keyReason = this.context.environment.reason;
        } else if (this.keyFile.kind === "unsupported") {
            this.keyReason = this.keyFile.reason;
        } else if (this.keyFile.kind === "valid") {
            await this.openExistingKey(this.keyFile.file, true);
        }
    }

    /** Opens a key file with its protector, commits a waiting marker, and applies upgrades. */
    private async openExistingKey(file: KeyFile, isStart: boolean) {
        const opened = await openKey(file, this.context);
        if ("reason" in opened) {
            this.keyReason = opened.reason;
            return;
        }
        const key = await this.useKey(file, opened.key);
        await this.commitMarker();
        if (isStart) {
            await this.changeProtector(file, key,
                opened.isOpenedWithPrevious || opened.shouldReEncrypt);
        }
    }

    private async useKey(file: KeyFile, dataKey: Buffer): Promise<OpenKey> {
        const key: OpenKey = {
            keyId: file.keyId,
            dataKey,
            itemKey: deriveSubkey(dataKey, ITEM_KEY_LABEL),
            stateKey: deriveSubkey(dataKey, STATE_KEY_LABEL),
            protectedKey: pickProtectedKey(file)
        };
        this.key = key;
        this.keyFile = { kind: "valid", file };
        if (isTagOf(key.stateKey, stateText(file.state), file.stateTag)) {
            this.state = toDeviceState(file.state);
        } else {
            getLog().warn("The device state in keyring.json does not match its tag, so every "
                + "approval is withdrawn.");
            await this.writeState(key, { installation: newInstallation(), entries: new Map() });
        }
        if (!this.marker) {
            this.installation = this.state.installation;
        }
        return key;
    }

    /** Writes the installation of a waiting marker into the key file, without approvals. */
    private async commitMarker() {
        if (!this.marker || !this.key) {
            return;
        }
        if (this.state.installation !== this.marker) {
            await this.writeState(this.key, {
                installation: this.marker, entries: withdrawEntries(this.state.entries)
            });
        }
        await removeSwapMarker(this.dataDir);
        this.marker = null;
        this.installation = this.state.installation;
    }

    /**
     * Moves an opened key to the protector that the environment gives, or wraps it again under the
     * same one. A move that fails keeps the protector of the file. A move from `file` is complete
     * once no temporary file holds the key in clear text.
     */
    private async changeProtector(file: KeyFile, key: OpenKey, isWrapNeeded: boolean) {
        const { environment } = this.context;
        const target = chooseProtector(environment, await this.isOsAvailable());
        if (environment.protector && environment.protector !== target) {
            getLog().warn(`TRILIUM_KEYRING_PROTECTOR names ${environment.protector}, which `
                + "cannot be used here.");
        }
        if (target === file.protector && !isWrapNeeded) {
            return;
        }
        try {
            const protectedKey = await protectKey(target, key.dataKey, key.keyId, this.context);
            await this.writeState({ ...key, protectedKey }, this.state);
            key.protectedKey = protectedKey;
        } catch (e) {
            getLog().error(`The keyring's key could not be protected by ${target}, so it stays `
                + `protected by ${file.protector}: ${describeError(e)}.`);
            return;
        }
        if (file.protector === "file" && target !== "file") {
            const remaining = await sweepTemporaryFiles(this.dataDir);
            if (remaining.length > 0) {
                getLog().error(`The key is protected by ${target} now, but temporary files `
                    + "that hold it in clear text could not be deleted: "
                    + `${remaining.join(", ")}.`);
                return;
            }
        }
        getLog().info(target === file.protector
            ? `The keyring's key is protected again by ${target}.`
            : `The keyring's key is protected by ${target} now, instead of ${file.protector}.`);
    }

    /** Creates the data key at the first write of an uninitialized keyring. */
    private async ensureKey(): Promise<OpenKey> {
        if (this.key) {
            return this.key;
        }
        const dataKey = crypto.randomBytes(DATA_KEY_BYTES);
        const keyId = randomAlphanumeric(12);
        const protector = chooseProtector(this.context.environment, await this.isOsAvailable());
        const protectedKey = await protectKey(protector, dataKey, keyId, this.context);
        const stateKey = deriveSubkey(dataKey, STATE_KEY_LABEL);
        const file = assembleKeyFile(keyId, protectedKey, stateKey,
            { installation: this.installation, entries: [] });

        if (await publishKeyFile(this.dataDir, file)) {
            await this.useKey(file, dataKey);
            getLog().info(`Created the keyring's key in keyring.json, protected by ${protector}.`);
        } else {
            // Another process published its key first, which this one opens instead.
            this.keyFile = await readKeyFile(this.dataDir);
            if (this.keyFile.kind === "valid") {
                await this.openExistingKey(this.keyFile.file, false);
            } else {
                this.keyReason = "key-unreadable";
            }
        }
        await this.commitMarker();
        if (!this.key) {
            throw new KeyringError("locked");
        }
        return this.key;
    }

    /** Records a replacement: a marker with a new installation, committed where the key is open. */
    private async recordReplacement() {
        const next = newInstallation();
        await writeSwapMarker(this.dataDir, next);
        this.marker = next;
        this.installation = next;
        this.documentId = null;
        this.tableReason = null;
        this.unreadable = 0;
        await this.commitMarker();
    }

    /** Locks a table with rows that no key file opens; sets aside a key file that is not valid. */
    private async checkTable() {
        this.tableReason = null;
        const hasRows = getSql().getValue<number | undefined>(
            "SELECT 1 FROM keyring WHERE value IS NOT NULL LIMIT 1") === 1;
        if (this.keyFile.kind === "absent" && hasRows) {
            this.tableReason = "key-missing";
        } else if (this.keyFile.kind === "invalid") {
            const asideName = hasRows ? null : await setAsideKeyFile(this.dataDir);
            if (asideName) {
                this.keyFile = { kind: "absent" };
                getLog().warn("keyring.json could not be read, so it was renamed to "
                    + `${asideName}; the next secret creates a new key.`);
            } else {
                this.tableReason = "key-unreadable";
            }
        }
    }

    private async writeState(key: OpenKey, state: DeviceState) {
        const file = assembleKeyFile(key.keyId, key.protectedKey, key.stateKey,
            toStoredState(state));
        await replaceKeyFile(this.dataDir, file);
        this.keyFile = { kind: "valid", file };
        this.state = state;
    }

    private readItem(owner: string, name: string): string | null {
        checkIdentifier(owner);
        checkIdentifier(name);
        const documentId = this.assertItems();
        const row = this.getRow(owner, name);
        return row ? this.openRow(row, documentId) : null;
    }

    private getRow(owner: string, name: string) {
        return getSql().getRowOrNull<KeyringRow>(`${SELECT_ROW} WHERE owner = ? AND name = ?`,
            [ owner, name ]);
    }

    private writeRow(owner: string, name: string, keyId: string, value: Buffer | null,
        revision: number) {
        getSql().execute(/*sql*/`INSERT INTO keyring
            (owner, name, keyId, value, revision, utcDateModified) VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT (owner, name) DO UPDATE SET keyId = excluded.keyId, value = excluded.value,
                revision = excluded.revision, utcDateModified = excluded.utcDateModified`,
        [ owner, name, keyId, value, revision, dateUtils.utcNowDateTime() ]);
    }

    /** The value of a row, or `null` for a row of another key or document, or a removed one. */
    private openRow(row: KeyringRow, documentId: string): string | null {
        if (!row.value || !this.key || row.keyId !== this.key.keyId) {
            return null;
        }
        return openItem(this.key.itemKey, {
            keyId: row.keyId, documentId, owner: row.owner, name: row.name
        }, Buffer.from(row.value));
    }

    private countUnreadable(documentId: string) {
        const rows = getSql().getRows<KeyringRow>(`${SELECT_ROW} WHERE value IS NOT NULL`);
        this.unreadable = rows.filter((row) => this.openRow(row, documentId) === null).length;
    }

    private getLockReason(): KeyringLockReason | null {
        return this.keyReason ?? this.tableReason
            ?? (this.documentId === null ? "no-document" : null);
    }

    /** Items need a document, and a key or none yet to create. Returns the document. */
    private assertItems(): string {
        if (this.getLockReason()) {
            throw new KeyringError("locked");
        }
        return this.requireDocument();
    }

    private requireDocument(): string {
        if (this.documentId === null) {
            throw new KeyringError("locked");
        }
        return this.documentId;
    }

    /** Device state can be read with the key open, and is empty while there is no key file. */
    private assertDeviceState() {
        if (!this.key && (this.keyFile.kind !== "absent" || this.keyReason)) {
            throw new KeyringError("locked");
        }
    }

    /** Checks the guard of a write. A revision of 0 also matches an item that `isAbsent`. */
    private checkGuard(revision: number, guard?: WriteGuard, isAbsent = false) {
        if (guard?.installation !== undefined && guard.installation !== this.installation) {
            throw new KeyringError("stale");
        }
        if (guard?.revision !== undefined && guard.revision !== revision
            && !(isAbsent && guard.revision === 0)) {
            throw new KeyringError("stale");
        }
    }

    private async isOsAvailable() {
        return this.context.osProtector ? await this.context.osProtector.isAvailable() : false;
    }

}

/** The text that the state tag covers, with the entries in the order of their names. */
export function stateText(state: StoredState): string {
    const entries = [ ...state.entries ]
        .sort((a, b) => compareNames(a.name, b.name))
        .map(({ name, value, revision }) => [ name, value, revision ]);
    return JSON.stringify([ STATE_KEY_LABEL, state.installation, entries ]);
}

function assembleKeyFile(keyId: string, protectedKey: ProtectedKey, stateKey: Buffer,
    state: StoredState): KeyFile {
    return {
        ...protectedKey,
        version: 1,
        keyId,
        store: "sealed-table",
        state,
        stateTag: tagText(stateKey, stateText(state))
    };
}

function pickProtectedKey(file: KeyFile): ProtectedKey {
    switch (file.protector) {
        case "file":
            return { protector: "file", key: file.key };
        case "password":
            return { protector: "password", kdf: file.kdf, wrappedKey: file.wrappedKey };
        case "os":
            return { protector: "os", wrappedKey: file.wrappedKey };
    }
}

function toDeviceState(state: StoredState): DeviceState {
    return {
        installation: state.installation,
        entries: new Map(state.entries.map(({ name, value, revision }) => [
            name, { value, revision }
        ]))
    };
}

function toStoredState(state: DeviceState): StoredState {
    return {
        installation: state.installation,
        entries: [ ...state.entries ]
            .sort(([ a ], [ b ]) => compareNames(a, b))
            .map(([ name, { value, revision } ]) => ({ name, value, revision }))
    };
}

/** Every entry without its value, one revision higher; removed entries stay as they are. */
function withdrawEntries(entries: Map<string, StateEntry>): Map<string, StateEntry> {
    return new Map([ ...entries ].map(([ name, entry ]) => [
        name,
        entry.value === null ? entry : { value: null, revision: entry.revision + 1 }
    ]));
}

/** Orders names by their code units. Names of one state are unique, so none compare equal. */
function compareNames(a: string, b: string) {
    return a < b ? -1 : 1;
}

/** A refusal of the keyring as it is, and any other failure as `failed`, logged by its code. */
function toKeyringError(error: unknown): KeyringError {
    if (error instanceof KeyringError) {
        return error;
    }
    getLog().error(`A keyring operation failed: ${describeError(error)}.`);
    return new KeyringError("failed");
}

/** The code of a failure, or the message of one without a code. Node's messages hold paths. */
function describeError(error: unknown): string {
    if (error instanceof Error) {
        return getErrorCode(error) ?? error.message;
    }
    return String(error);
}
