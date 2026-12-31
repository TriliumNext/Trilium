import type { KeyringLockReason, KeyringStatus } from "@triliumnext/commons";

import events from "../services/events.js";
import {
    checkIdentifier,
    checkValue,
    KeyringError,
    type KeyringProvider,
    type WriteGuard
} from "../services/keyring/keyring.js";
import { randomString } from "../services/utils/index.js";

interface MemoryItem {
    documentId: string;
    value: string | null;
    revision: number;
}

interface MemoryEntry {
    value: string | null;
    revision: number;
}

/**
 * A store that keeps its items in memory, for the specs of consumers. It keeps the contract of
 * `KeyringProvider`: documents, revisions, installations and one queue for every call. Each call
 * checks its input first, then the state of the store, then its guard.
 */
export class MemoryKeyring implements KeyringProvider {

    private items = new Map<string, MemoryItem>();
    private entries = new Map<string, MemoryEntry>();
    private documentId: string | null = null;
    private installation = randomString(16);
    private lockReason: KeyringLockReason | null = null;
    private queue: Promise<unknown> = Promise.resolve();

    /** Locks the store with a reason, as a store whose key does not open. */
    lock(reason: KeyringLockReason) {
        this.lockReason = reason;
    }

    unlock() {
        this.lockReason = null;
    }

    getStatus(): KeyringStatus {
        const reason = this.lockReason ?? (this.documentId === null ? "no-document" : null);
        const unreadable = [ ...this.items.values() ].filter((item) =>
            item.value !== null && item.documentId !== this.documentId).length;
        return {
            state: reason ? "locked" : "unlocked",
            store: "memory",
            ...(reason ? { reason } : {}),
            unreadable: this.documentId === null ? 0 : unreadable,
            installation: this.installation
        };
    }

    setDocument(documentId: string | null) {
        return this.enqueue(() => {
            if (documentId === null) {
                this.installation = randomString(16);
                for (const entry of this.entries.values()) {
                    if (entry.value !== null) {
                        entry.value = null;
                        entry.revision++;
                    }
                }
            }
            this.documentId = documentId;
        });
    }

    get(owner: string, name: string) {
        return this.enqueue(() => this.readItem(itemKey(owner, name))?.value ?? null);
    }

    getRevision(owner: string, name: string) {
        return this.enqueue(() => {
            const key = itemKey(owner, name);
            this.assertOpen();
            return this.items.get(key)?.revision ?? 0;
        });
    }

    set(owner: string, name: string, value: string, guard?: WriteGuard) {
        return this.enqueue(() => {
            const key = itemKey(owner, name);
            checkValue(value);
            const documentId = this.assertOpen();
            const revision = this.checkGuard(this.items.get(key)?.revision ?? 0, guard,
                !this.readItem(key));
            this.items.set(key, { documentId, value, revision: revision + 1 });
        });
    }

    has(owner: string, name: string) {
        return this.enqueue(() => this.readItem(itemKey(owner, name)) !== null);
    }

    delete(owner: string, name: string, guard?: WriteGuard) {
        return this.enqueue(() => {
            const key = itemKey(owner, name);
            this.assertOpen();
            const stored = this.items.get(key);
            const isPresent = this.readItem(key) !== null;
            this.checkGuard(stored?.revision ?? 0, guard, !isPresent);
            if (!stored || !isPresent) {
                return false;
            }
            stored.value = null;
            stored.revision++;
            return true;
        });
    }

    getNames(owner: string) {
        return this.enqueue(() => {
            checkIdentifier(owner);
            this.assertOpen();
            return [ ...this.items.keys() ]
                .filter((key) => key.startsWith(`${owner}\n`) && this.readItem(key))
                .map((key) => key.slice(owner.length + 1))
                .sort();
        });
    }

    getOwners(prefix: string) {
        return this.enqueue(() => {
            this.assertOpen();
            const owners = new Set<string>();
            for (const key of this.items.keys()) {
                const owner = key.slice(0, key.indexOf("\n"));
                if (owner.startsWith(prefix) && this.readItem(key)) {
                    owners.add(owner);
                }
            }
            return [ ...owners ].sort();
        });
    }

    deleteOwner(owner: string, installation: string) {
        return this.enqueue(() => {
            checkIdentifier(owner);
            this.assertDocument();
            this.checkInstallation(installation);
            for (const key of [ ...this.items.keys() ]) {
                if (key.startsWith(`${owner}\n`)) {
                    this.items.delete(key);
                }
            }
        });
    }

    getDeviceState(name: string) {
        return this.enqueue(() => {
            checkIdentifier(name);
            this.assertKey();
            return this.entries.get(name)?.value ?? null;
        });
    }

    getDeviceStateRevision(name: string) {
        return this.enqueue(() => {
            checkIdentifier(name);
            this.assertKey();
            return this.entries.get(name)?.revision ?? 0;
        });
    }

    setDeviceState(name: string, value: string | null, guard?: WriteGuard) {
        return this.enqueue(() => {
            checkIdentifier(name);
            if (value !== null) {
                checkValue(value);
            }
            this.assertKey();
            const revision = this.checkGuard(this.entries.get(name)?.revision ?? 0, guard);
            this.entries.set(name, { value, revision: revision + 1 });
        });
    }

    reset(installation: string) {
        return this.enqueue(() => {
            this.assertDocument();
            this.checkInstallation(installation);
            this.items.clear();
            this.entries.clear();
            this.lockReason = null;
            this.installation = randomString(16);
            events.emit(events.KEYRING_INSTALLATION_CHANGED);
        });
    }

    private enqueue<T>(step: () => T): Promise<T> {
        const result = this.queue.then(step);
        this.queue = result.catch(() => undefined);
        return result;
    }

    /** The item if it opens: it exists, holds a value and belongs to the open document. */
    private readItem(key: string) {
        this.assertOpen();
        const item = this.items.get(key);
        return item && item.value !== null && item.documentId === this.documentId ? item : null;
    }

    /** Items need the key and a document. Returns the document. */
    private assertOpen(): string {
        this.assertKey();
        return this.assertDocument();
    }

    private assertKey() {
        if (this.lockReason) {
            throw new KeyringError("locked");
        }
    }

    private assertDocument(): string {
        if (this.documentId === null) {
            throw new KeyringError("locked");
        }
        return this.documentId;
    }

    /**
     * Checks the guard of a write. A revision of 0 also matches an item that `isAbsent`. Returns the
     * current revision.
     */
    private checkGuard(revision: number, guard?: WriteGuard, isAbsent = false) {
        if (guard?.installation !== undefined) {
            this.checkInstallation(guard.installation);
        }
        if (guard?.revision !== undefined && guard.revision !== revision
            && !(isAbsent && guard.revision === 0)) {
            throw new KeyringError("stale");
        }
        return revision;
    }

    private checkInstallation(installation: string) {
        if (installation !== this.installation) {
            throw new KeyringError("stale");
        }
    }

}

function itemKey(owner: string, name: string) {
    return `${checkIdentifier(owner)}\n${checkIdentifier(name)}`;
}
