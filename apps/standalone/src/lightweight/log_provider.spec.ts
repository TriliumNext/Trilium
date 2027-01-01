import type { LogFileInfo, LogFileTail } from "@triliumnext/core";
import { afterEach, describe, expect, it, vi } from "vitest";

import StandaloneLogService, { FLUSH_DELAY_MS, MAX_PENDING_ENTRIES } from "./log_provider.js";

interface NavWithStorage {
    storage?: { getDirectory?: () => Promise<unknown> };
}

interface LogInternals {
    readonly eol: string;
    ensureLogDirectory(): Promise<void>;
    openLogFile(fileName: string): Promise<void>;
    closeLogFile(): void;
    writeEntry(entry: string): void;
    readLogFile(fileName: string, maxBytes: number): LogFileTail | null;
    listLogFiles(): Promise<LogFileInfo[]>;
    deleteLogFile(fileName: string): Promise<void>;
    getRetentionDays(): number;
    currentFile: unknown;
    currentFileName: string;
    logDir: unknown;
    pendingEntries: string[];
}

const realStorageDescriptor = Object.getOwnPropertyDescriptor(navigator, "storage");

/** A fake FileSystemSyncAccessHandle backed by a growable byte array. */
function makeSyncHandle() {
    let data = new Uint8Array();
    const close = vi.fn();
    return {
        getSize: () => data.length,
        truncate: (n: number) => { data = data.slice(0, n); },
        write: (chunk: ArrayBufferView, opts?: { at?: number }) => {
            const at = opts?.at ?? 0;
            const incoming = new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength);
            if (at + incoming.length > data.length) {
                const grown = new Uint8Array(at + incoming.length);
                grown.set(data);
                data = grown;
            }
            data.set(incoming, at);
            return incoming.length;
        },
        read: (view: ArrayBufferView, opts?: { at?: number }) => {
            const at = opts?.at ?? 0;
            const out = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
            const slice = data.subarray(at, at + out.length);
            out.set(slice);
            return slice.length;
        },
        flush: vi.fn(),
        close
    };
}

/** Install an OPFS root whose log directory uses the given file handle + entries. */
function installOpfs(opts: {
    createSyncAccessHandle?: () => Promise<unknown>;
    entries?: () => AsyncGenerator<[string, unknown]>;
    removeEntry?: (name: string) => Promise<void>;
}) {
    const dir = {
        async getFileHandle() {
            return { createSyncAccessHandle: opts.createSyncAccessHandle ?? (async () => makeSyncHandle()) };
        },
        async *entries() {
            if (opts.entries) {
                yield* opts.entries();
            }
        },
        removeEntry: opts.removeEntry ?? (async () => {})
    };
    Object.defineProperty(navigator, "storage", {
        value: { getDirectory: async () => ({ async getDirectoryHandle() { return dir; } }) },
        configurable: true
    });
    return dir;
}

function internalsOf(service: StandaloneLogService): LogInternals {
    return service as unknown as LogInternals;
}

afterEach(() => {
    if (realStorageDescriptor) {
        Object.defineProperty(navigator, "storage", realStorageDescriptor);
    } else {
        delete (navigator as unknown as NavWithStorage).storage;
    }
    vi.restoreAllMocks();
});

describe("StandaloneLogService basics", () => {
    it("uses LF line endings and the default 7-day retention", () => {
        const internal = internalsOf(new StandaloneLogService());
        expect(internal.eol).toBe("\n");
        expect(internal.getRetentionDays()).toBe(7);
    });
});

describe("StandaloneLogService file handling", () => {
    it("opens, writes, reads back, and closes the current log file", async () => {
        const handle = makeSyncHandle();
        installOpfs({ createSyncAccessHandle: async () => handle });

        const service = new StandaloneLogService();
        const internal = internalsOf(service);
        await internal.ensureLogDirectory();
        await internal.openLogFile("trilium-2024-01-15.log");
        expect(internal.currentFileName).toBe("trilium-2024-01-15.log");

        internal.writeEntry("hello world\n");
        const read = (maxBytes: number) => {
            const tail = internal.readLogFile("trilium-2024-01-15.log", maxBytes);
            return tail && { text: new TextDecoder().decode(tail.bytes), omittedBytes: tail.omittedBytes };
        };
        expect(read(1024)).toEqual({ text: "hello world\n", omittedBytes: 0 });
        expect(read(6)).toEqual({ text: "world\n", omittedBytes: 6 });

        // A different file name cannot be read via the sync handle.
        expect(internal.readLogFile("trilium-2024-01-14.log", 1024)).toBeNull();

        internal.closeLogFile();
        expect(handle.close).toHaveBeenCalled();
        expect(internal.currentFile).toBeNull();
    });

    it("flushes a burst of entries once, and a pending flush before the file closes", async () => {
        vi.useFakeTimers();
        try {
            const handle = makeSyncHandle();
            installOpfs({ createSyncAccessHandle: async () => handle });
            const internal = internalsOf(new StandaloneLogService());
            await internal.openLogFile("trilium-2024-01-15.log");

            internal.writeEntry("one\n");
            internal.writeEntry("two\n");
            internal.writeEntry("three\n");
            expect(handle.flush).not.toHaveBeenCalled();
            vi.advanceTimersByTime(FLUSH_DELAY_MS);
            expect(handle.flush).toHaveBeenCalledTimes(1);

            internal.writeEntry("four\n");
            internal.closeLogFile();
            expect(handle.flush).toHaveBeenCalledTimes(2);
            expect(handle.flush.mock.invocationCallOrder[1]).toBeLessThan(handle.close.mock.invocationCallOrder[0]);
            vi.advanceTimersByTime(FLUSH_DELAY_MS);
            expect(handle.flush).toHaveBeenCalledTimes(2);
        } finally {
            vi.useRealTimers();
        }
    });

    it("opens the directory lazily and replaces an already-open file", async () => {
        installOpfs({ createSyncAccessHandle: async () => makeSyncHandle() });
        const service = new StandaloneLogService();
        const internal = internalsOf(service);

        // No ensureLogDirectory() call first → openLogFile creates the directory.
        await internal.openLogFile("trilium-2024-02-01.log");
        await internal.openLogFile("trilium-2024-02-02.log");
        expect(internal.currentFileName).toBe("trilium-2024-02-02.log");
    });

    it("retries acquiring the sync handle and recovers", async () => {
        let attempts = 0;
        installOpfs({
            createSyncAccessHandle: async () => {
                attempts++;
                if (attempts === 1) {
                    throw new Error("locked");
                }
                return makeSyncHandle();
            }
        });
        const internal = internalsOf(new StandaloneLogService());
        await internal.ensureLogDirectory();
        await internal.openLogFile("trilium-2024-03-01.log");
        expect(attempts).toBe(2);
        expect(internal.currentFileName).toBe("trilium-2024-03-01.log");
    });

    it("falls back to console-only logging when the handle never opens", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => {});
        installOpfs({ createSyncAccessHandle: async () => { throw new Error("always locked"); } });
        const internal = internalsOf(new StandaloneLogService());
        await internal.ensureLogDirectory();
        await internal.openLogFile("trilium-2024-04-01.log");
        expect(internal.currentFile).toBeNull();
        expect(internal.currentFileName).toBe("");
    });

    it("keeps entries in memory while no file is open, dropping the oldest past the cap", () => {
        const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
        const internal = internalsOf(new StandaloneLogService());
        for (let i = 0; i <= MAX_PENDING_ENTRIES; i++) {
            internal.writeEntry(`entry ${i}\n`);
        }
        expect(logSpy).not.toHaveBeenCalled();
        expect(internal.pendingEntries).toHaveLength(MAX_PENDING_ENTRIES);
        expect(internal.pendingEntries[0]).toBe("entry 1\n");
    });

    it("closeLogFile is a no-op when nothing is open", () => {
        expect(() => internalsOf(new StandaloneLogService()).closeLogFile()).not.toThrow();
    });

    it("readLogFile returns null without a directory and swallows read errors", async () => {
        const service = new StandaloneLogService();
        const internal = internalsOf(service);
        expect(internal.readLogFile("trilium-2024-01-15.log", 1024)).toBeNull();

        // With an open current file whose read throws → caught, returns null.
        const handle = makeSyncHandle();
        handle.read = () => { throw new Error("read fail"); };
        installOpfs({ createSyncAccessHandle: async () => handle });
        await internal.openLogFile("trilium-2024-05-01.log");
        expect(internal.readLogFile("trilium-2024-05-01.log", 1024)).toBeNull();
    });
});

describe("StandaloneLogService.getLogContents", () => {
    it("serves the pending entries alone, or nothing for a file it cannot read back", async () => {
        const internal = internalsOf(new StandaloneLogService());
        const service = internal as unknown as StandaloneLogService;
        (internal as unknown as { todaysMidnight: Date }).todaysMidnight = new Date();
        internal.writeEntry("pending\n");
        expect(service.getLogContents()).toBe("pending\n");

        installOpfs({ createSyncAccessHandle: async () => makeSyncHandle() });
        await internal.openLogFile("trilium-2000-01-01.log");
        expect(service.getLogContents()).toBeNull();
    });
});

describe("StandaloneLogService opening a file", () => {
    it("gives up when no directory could be set up", async () => {
        const createSyncAccessHandle = vi.fn(async () => makeSyncHandle());
        installOpfs({ createSyncAccessHandle });
        const internal = internalsOf(new StandaloneLogService());
        vi.spyOn(internal, "ensureLogDirectory").mockResolvedValue(undefined);

        await internal.openLogFile("trilium-2024-01-15.log");

        expect(createSyncAccessHandle).not.toHaveBeenCalled();
        expect(internal.currentFile).toBeNull();
    });

    it("closes a handle that arrives after the file was closed", async () => {
        const handle = makeSyncHandle();
        const pending: { deliver?: (value: unknown) => void } = {};
        installOpfs({ createSyncAccessHandle: () => new Promise((resolve) => { pending.deliver = resolve; }) });
        const internal = internalsOf(new StandaloneLogService());
        await internal.ensureLogDirectory();

        const open = internal.openLogFile("trilium-2024-01-15.log");
        await vi.waitFor(() => expect(pending.deliver).toBeDefined());
        internal.closeLogFile();
        pending.deliver?.(handle);
        await open;

        expect(handle.close).toHaveBeenCalledOnce();
        expect(internal.currentFile).toBeNull();
    });
});

describe("StandaloneLogService when the log file is held elsewhere", () => {
    afterEach(() => {
        vi.useRealTimers();
    });

    /** Sync access handles fail until `release()` is called, as when another worker holds them. */
    function installHeldOpfs() {
        const handle = makeSyncHandle();
        let held = true;
        let attempts = 0;
        installOpfs({
            createSyncAccessHandle: async () => {
                attempts++;
                if (held) {
                    throw new Error("locked");
                }
                return handle;
            }
        });
        return { handle, release: () => { held = false; }, attempts: () => attempts };
    }

    it("serves the in-memory entries, then writes them to the file once it opens", async () => {
        vi.useFakeTimers();
        vi.spyOn(console, "warn").mockImplementation(() => {});
        vi.spyOn(console, "log").mockImplementation(() => {});
        const opfs = installHeldOpfs();

        const service = new StandaloneLogService();
        const init = service.initialize();
        await vi.advanceTimersByTimeAsync(1_000);
        await init;
        expect(internalsOf(service).currentFile).toBeNull();

        service.info("while held");
        const inMemory = service.getLogContents();
        expect(inMemory).toContain("The log file could not be opened");
        expect(inMemory).toContain("while held");

        // Retries keep going in the background.
        const attemptsBefore = opfs.attempts();
        await vi.advanceTimersByTimeAsync(60_000);
        expect(opfs.attempts()).toBeGreaterThan(attemptsBefore);

        opfs.release();
        await vi.advanceTimersByTimeAsync(60_000);
        expect(internalsOf(service).currentFile).toBe(opfs.handle);
        expect(internalsOf(service).pendingEntries).toEqual([]);

        service.info("after release");
        const fromFile = service.getLogContents();
        expect(fromFile).not.toContain("The log file could not be opened");
        expect(fromFile).toMatch(/while held\n.*after release\n$/s);
    });

    it("stops retrying once the file is closed", async () => {
        vi.useFakeTimers();
        vi.spyOn(console, "warn").mockImplementation(() => {});
        const opfs = installHeldOpfs();
        const internal = internalsOf(new StandaloneLogService());

        const open = internal.openLogFile("trilium-2024-07-01.log");
        await vi.advanceTimersByTimeAsync(1_000);
        await open;
        internal.closeLogFile();

        const attemptsAfterClose = opfs.attempts();
        opfs.release();
        await vi.advanceTimersByTimeAsync(120_000);
        expect(opfs.attempts()).toBe(attemptsAfterClose);
        expect(internal.currentFile).toBeNull();
    });

    it("does not retry again when the file is closed while a retry is in flight", async () => {
        vi.useFakeTimers();
        vi.spyOn(console, "warn").mockImplementation(() => {});
        let attempts = 0;
        let refuse: (error: Error) => void = () => {};
        installOpfs({
            createSyncAccessHandle: () => {
                attempts++;
                if (attempts <= 3) {
                    return Promise.reject(new Error("locked"));
                }
                return new Promise((_resolve, reject) => { refuse = reject; });
            }
        });
        const internal = internalsOf(new StandaloneLogService());

        const open = internal.openLogFile("trilium-2024-07-01.log");
        await vi.advanceTimersByTimeAsync(1_000);
        await open;
        await vi.advanceTimersByTimeAsync(1_000);
        expect(attempts).toBe(4);

        internal.closeLogFile();
        refuse(new Error("locked"));
        await vi.advanceTimersByTimeAsync(120_000);
        expect(attempts).toBe(4);
    });
});

describe("StandaloneLogService listing and deletion", () => {
    it("lists only well-formed log files with parsed dates", async () => {
        installOpfs({
            entries: async function* () {
                yield ["nested", { kind: "directory" }];
                yield ["trilium-2024-01-15.log", { kind: "file" }];
                yield ["not-a-log.txt", { kind: "file" }];
            }
        });
        const internal = internalsOf(new StandaloneLogService());
        await internal.ensureLogDirectory();
        const files = await internal.listLogFiles();
        expect(files).toHaveLength(1);
        expect(files[0].name).toBe("trilium-2024-01-15.log");
        expect(files[0].mtime.getFullYear()).toBe(2024);
    });

    it("returns an empty list when there is no directory", async () => {
        expect(await internalsOf(new StandaloneLogService()).listLogFiles()).toEqual([]);
    });

    it("deletes other files, skips the current file, and ignores removal errors", async () => {
        const removeEntry = vi.fn(async () => {});
        installOpfs({ createSyncAccessHandle: async () => makeSyncHandle(), removeEntry });
        const internal = internalsOf(new StandaloneLogService());

        // No directory yet → early return.
        await internal.deleteLogFile("trilium-2024-01-01.log");
        expect(removeEntry).not.toHaveBeenCalled();

        await internal.ensureLogDirectory();
        await internal.openLogFile("trilium-2024-06-01.log");

        // Skips the current file.
        await internal.deleteLogFile("trilium-2024-06-01.log");
        expect(removeEntry).not.toHaveBeenCalled();

        // Deletes a different file.
        await internal.deleteLogFile("trilium-2024-05-01.log");
        expect(removeEntry).toHaveBeenCalledWith("trilium-2024-05-01.log");
    });

    it("swallows errors thrown by removeEntry", async () => {
        installOpfs({
            createSyncAccessHandle: async () => makeSyncHandle(),
            removeEntry: async () => { throw new Error("locked"); }
        });
        const internal = internalsOf(new StandaloneLogService());
        await internal.ensureLogDirectory();
        await expect(internal.deleteLogFile("trilium-2024-05-01.log")).resolves.toBeUndefined();
    });
});
