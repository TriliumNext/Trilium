import fs from "fs";
import type { FileHandle } from "fs/promises";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Handler = (event: unknown, request?: unknown) => unknown;
type Callback = (error: object | null, stdout?: string, stderr?: string) => void;

const h = vi.hoisted(() => ({
    handlers: new Map<string, (event: unknown, request?: unknown) => unknown>(),
    paths: {} as Record<string, string>,
    isPackaged: true,
    isInstalled: false,
    writeShortcutLink: vi.fn(),
    window: {} as object | null,
    showMessageBox: vi.fn(),
    /** Whether the content of the note is available, which it is not while it is locked. */
    isAvailable: true,
    /** What runs when the protected session ends. */
    lock: () => {},
    readPicture: vi.fn((url: unknown, _size: number): unknown => ({ png: Buffer.from(`${url}`) })),
    /** The programs that ran and the changes of modes, in order. */
    calls: [] as unknown[][],
    execError: null as object | null,
    log: { info: vi.fn(), error: vi.fn() }
}));

vi.mock("electron", () => ({
    default: {
        app: {
            get isPackaged() { return h.isPackaged; },
            getPath(name: string) {
                if (!h.paths[name]) throw new Error(`Failed to get '${name}' path`);
                return h.paths[name];
            }
        },
        ipcMain: {
            on: (channel: string, fn: Handler) => h.handlers.set(channel, fn),
            handle: (channel: string, fn: Handler) => h.handlers.set(channel, fn)
        },
        BrowserWindow: { fromWebContents: () => h.window },
        dialog: { showMessageBox: h.showMessageBox },
        shell: { writeShortcutLink: h.writeShortcutLink }
    }
}));
vi.mock("child_process", () => ({
    execFile: (file: string, args: string[], _options: unknown, done: Callback) => {
        h.calls.push([ file, ...args ]);
        done(h.execError, "", "");
    }
}));
vi.mock("i18next", () => ({
    t: (key: string, values?: { name: string }) => values ? `${key} ${values.name}` : key
}));
vi.mock("@triliumnext/core", async () => ({
    becca: { getNote: (noteId: string) =>
        noteId === "note1" ? { isContentAvailable: () => h.isAvailable } : null },
    binary_utils: await import("@triliumnext/core/src/services/utils/binary.js"),
    events: {
        LEAVE_PROTECTED_SESSION: "leave",
        subscribe: (event: string, listener: () => void) => {
            if (event === "leave") h.lock = listener;
        }
    },
    getLog: () => h.log,
    sanitize: { sanitizeFileName: (await import("sanitize-filename")).default }
}));
vi.mock("../app_links.js", () => ({
    getAppLinkScheme: () => "trilium", isSquirrelInstall: () => h.isInstalled
}));
vi.mock("../auto_launch.js", () => ({
    getLinuxLaunchCommand: () => "\"/opt/Trilium Notes/trilium\""
}));
vi.mock("../system_notifications/icons.js", () => ({ readPicture: h.readPicture }));

import { getShortcutName, setupNoteShortcuts } from "./shortcuts.js";

const URLS = Array.from({ length: 14 }, (_, index) => `picture ${index}`);
const REQUEST = {
    notePath: "root/abcd/note1", name: "My: note?", isTitleKnown: true, pictures: URLS
};
const { platform, execPath } = process;
let root: string;

function call(channel: string, request?: unknown, event: unknown = {}) {
    const handler = h.handlers.get(channel);
    if (!handler) throw new Error(`No handler for ${channel}`);
    return handler(event, request);
}

const create = (request: unknown) => call("note-shortcut-create", request);
const setPlatform = (value: string) => Object.defineProperty(process, "platform", { value });
const SYSTEMS = { win32: ".lnk", darwin: ".inetloc", linux: ".desktop" };

/** Switches to a system, and returns a request with as many pictures as it needs. */
function useSystem(system: string) {
    setPlatform(system);
    vi.stubEnv("FLATPAK_ID", "");
    vi.stubEnv("XDG_CURRENT_DESKTOP", "ubuntu:GNOME");
    return { ...REQUEST, pictures: system === "win32" ? URLS : [ "picture" ] };
}

/** An error of the file system. Its message contains a path, as a real one does. */
const fsError = (code: string) => Object.assign(new Error(`${code}: 'C:\\Users\\me'`), { code });

const onDesktop = (...parts: string[]) => path.join(root, "desktop", ...parts);
const inProfile = (...parts: string[]) => path.join(root, "profile", "note-shortcuts", ...parts);
const list = (folder: string) => fs.existsSync(folder) ? fs.readdirSync(folder) : [];
const icons = () => list(inProfile()).filter((name) => !name.startsWith("draft-"));
const drafts = () => list(inProfile()).filter((name) => name.startsWith("draft-"));
/** Changes the handle of each file that is opened on the desktop. */
function changeHandles(change: (handle: FileHandle, file: string) => void) {
    const { open } = fs.promises;
    return vi.spyOn(fs.promises, "open").mockImplementation(async (file, ...rest) => {
        const handle = await open(file, ...rest);
        if (String(file).startsWith(onDesktop())) change(handle, String(file));
        return handle;
    });
}

/** The fields that the last `.lnk` file was written with. */
const lastLink = () => h.writeShortcutLink.mock.calls.at(-1)?.[2];

beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "note-shortcuts-"));
    h.paths = {
        userData: path.join(root, "profile"), desktop: onDesktop(), home: root
    };
    fs.mkdirSync(h.paths.desktop);
    h.isPackaged = true;
    h.isInstalled = false;
    h.calls = [];
    h.execError = null;
    h.window = {};
    h.isAvailable = true;
    h.showMessageBox.mockReset().mockResolvedValue({ response: 1 });
    h.writeShortcutLink.mockReset().mockImplementation((file: string) => {
        fs.writeFileSync(file, "a shortcut");
        return true;
    });
    vi.clearAllMocks();
    vi.stubEnv("TRILIUM_ELECTRON_DATA_DIR", "");
    setPlatform("win32");
    process.execPath = path.join(root, "trilium", "app-1.0.0", "trilium.exe");
    setupNoteShortcuts();
});

afterEach(() => {
    setPlatform(platform);
    process.execPath = execPath;
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    fs.rmSync(root, { recursive: true, force: true });
});

describe("a shortcut on the desktop", () => {
    it("starts the app with the link to the note, under a name that a file can have", async () => {
        expect(await create(REQUEST)).toBe("created");
        expect(fs.readdirSync(onDesktop())).toEqual([ "My note.lnk" ]);
        expect(h.writeShortcutLink).toHaveBeenCalledExactlyOnceWith(expect.any(String), "create", {
            target: process.execPath,
            cwd: path.dirname(process.execPath),
            args: "trilium://notes/root/abcd/note1",
            description: "note_shortcuts.description",
            icon: expect.stringMatching(/[/\\][0-9a-f]{16}\.ico$/),
            iconIndex: 0
        });
        // The icon has a picture for each size.
        expect(icons()).toEqual([ path.basename(lastLink().icon) ]);
        expect(fs.readFileSync(lastLink().icon).readUInt16LE(4)).toBe(14);
        expect(drafts()).toEqual([]);
    });

    it("starts an installed copy through the launcher, which survives updates", async () => {
        const launcher = path.join(root, "trilium", "trilium.exe");
        const starts = async () => {
            await create(REQUEST);
            return [ lastLink().target, lastLink().cwd ];
        };
        h.isInstalled = true;
        expect(await starts()).toEqual([ process.execPath, path.dirname(process.execPath) ]);
        fs.mkdirSync(path.dirname(launcher));
        fs.writeFileSync(launcher, "");
        expect(await starts()).toEqual([ launcher, path.dirname(launcher) ]);
        // Another program with the name can lie above an unpacked .zip.
        h.isInstalled = false;
        expect(await starts()).toEqual([ process.execPath, path.dirname(process.execPath) ]);
    });

    it("numbers a taken name, and overwrites nothing", async () => {
        fs.writeFileSync(onDesktop("My note.lnk"), "of the user");
        await create(REQUEST);
        await create(REQUEST);
        expect(fs.readFileSync(onDesktop("My note.lnk"), "utf8")).toBe("of the user");
        expect(fs.readdirSync(onDesktop()).sort())
            .toEqual([ "My note (2).lnk", "My note (3).lnk", "My note.lnk" ]);
    });

    it("numbers a name that a folder has, and stops at a refused write to a free one", async () => {
        fs.mkdirSync(onDesktop("My note.lnk"));
        expect(await create(REQUEST)).toBe("created");
        expect(fs.readdirSync(onDesktop()).sort()).toEqual([ "My note (2).lnk", "My note.lnk" ]);
        expect(fs.readdirSync(onDesktop("My note.lnk"))).toEqual([]);

        const copy = vi.spyOn(fs.promises, "copyFile").mockRejectedValue(fsError("EPERM"));
        expect(await create({ ...REQUEST, name: "Free" })).toBe("failed");
        expect(copy).toHaveBeenCalledOnce();
        expect(h.log.error).toHaveBeenLastCalledWith("Note shortcuts: not created: EPERM");
    });

    it("leaves it to the file system whether another case is the same name", async () => {
        await create({ ...REQUEST, name: "Budget" });
        const isSameName = fs.existsSync(onDesktop("BUDGET.lnk"));
        await create({ ...REQUEST, name: "budget" });
        expect(fs.readdirSync(onDesktop()))
            .toEqual(expect.arrayContaining([ isSameName ? "budget (2).lnk" : "budget.lnk" ]));
    });

    it("shares the file of an equal icon, and gives a changed icon a file of its own", async () => {
        await create(REQUEST);
        await create(REQUEST);
        expect(icons()).toHaveLength(1);
        await create({ ...REQUEST, pictures: URLS.map((url) => `${url} changed`) });
        expect(icons()).toHaveLength(2);
    });

    it("has a default icon when a picture is missing or refused", async () => {
        for (const pictures of [ null, "x", URLS.slice(1), undefined ]) {
            expect(await create({ ...REQUEST, pictures })).toBe("created");
            expect(lastLink()).not.toHaveProperty("icon");
        }
        h.readPicture.mockReturnValueOnce("dimensions");
        expect(await create(REQUEST)).toBe("created");
        expect(lastLink()).not.toHaveProperty("icon");
        expect(h.log.info)
            .toHaveBeenCalledWith("Note shortcuts: no picture of an icon: dimensions");
        expect(h.readPicture.mock.calls[0]).toEqual([ "picture 0", 16 ]);
    });

    it("refuses a request that names no note of this database, or that has no name", async () => {
        const paths = [
            undefined, 5, "", "missing", "root/note1 --flag", "note1\"", "../note1", "root//note1"
        ];
        for (const notePath of paths) {
            expect(await create({ ...REQUEST, notePath })).toBe("failed");
        }
        expect(await create({ ...REQUEST, name: undefined })).toBe("failed");
        expect(await create(null)).toBe("failed");
        // Each one is refused for this reason, and not by an error of a later step.
        expect([ ...new Set(h.log.error.mock.calls.flat()) ])
            .toEqual([ "Note shortcuts: not created: the request is not valid" ]);
        expect(h.showMessageBox).not.toHaveBeenCalled();
        expect(h.writeShortcutLink).not.toHaveBeenCalled();
    });

    it("reports a failure, whose cause is in the log without a path", async () => {
        vi.spyOn(fs.promises, "copyFile").mockRejectedValueOnce(fsError("EPERM"));
        expect(await create(REQUEST)).toBe("failed");
        expect(h.log.error).toHaveBeenLastCalledWith("Note shortcuts: not created: EPERM");

        h.writeShortcutLink.mockReturnValueOnce(false);
        expect(await create(REQUEST)).toBe("failed");
        expect(h.log.error).toHaveBeenLastCalledWith(
            "Note shortcuts: not created: Windows did not write the shortcut");
        expect([ fs.readdirSync(onDesktop()), drafts() ]).toEqual([ [], [] ]);
    });

    it("gives up once every number is taken", async () => {
        const copy = vi.spyOn(fs.promises, "copyFile").mockRejectedValue(fsError("EEXIST"));
        expect(await create(REQUEST)).toBe("failed");
        expect(copy).toHaveBeenCalledTimes(99);
        expect(copy.mock.lastCall?.[1]).toBe(onDesktop("My note (99).lnk"));
    });
});

describe.each(Object.entries(SYSTEMS))("publishing on %s", (system, extension) => {
    const file = () => onDesktop(`My note${extension}`);

    it("puts a finished file on the desktop, and does nothing else there", async () => {
        const request = useSystem(system);
        const touched: string[] = [];
        const { promises } = fs;
        const METHODS = [
            "appendFile", "chmod", "copyFile", "link", "open", "rename", "rm", "truncate",
            "unlink", "utimes", "writeFile"
        ] as const;
        for (const method of METHODS) {
            const original = promises[method] as (...args: unknown[]) => Promise<unknown>;
            vi.spyOn(promises, method).mockImplementation((async (...args: unknown[]) => {
                if (args.some((arg) => String(arg).startsWith(onDesktop()))) touched.push(method);
                return await original.apply(promises, args);
            }) as never);
        }
        expect(await create(request)).toBe("created");
        expect(touched).toEqual([ system === "win32" ? "copyFile" : "link" ]);
        // No program gets a path of the desktop either.
        expect(JSON.stringify(h.calls)).not.toContain(JSON.stringify(onDesktop()).slice(1, -1));
        expect(fs.readdirSync(onDesktop())).toEqual([ path.basename(file()) ]);
        expect(drafts()).toEqual([]);
    });

    it("leaves the name free after a failed write, and spares a file of the user", async () => {
        const request = useSystem(system);
        const fail = (draft: string) => {
            fs.writeFileSync(draft, "a part");
            throw fsError("ENOSPC");
        };
        const write = fs.promises.writeFile;
        const spy = vi.spyOn(fs.promises, "writeFile").mockImplementation(async (to, ...rest) =>
            path.extname(String(to)) === extension ? fail(String(to)) : await write(to, ...rest));
        h.writeShortcutLink.mockImplementationOnce(fail);
        expect(await create(request)).toBe("failed");
        expect(h.log.error).toHaveBeenLastCalledWith("Note shortcuts: not created: ENOSPC");
        expect([ fs.readdirSync(onDesktop()), drafts() ]).toEqual([ [], [] ]);

        spy.mockRestore();
        fs.writeFileSync(file(), "of the user");
        expect(await create(request)).toBe("created");
        expect(fs.readdirSync(onDesktop()).sort())
            .toEqual([ `My note (2)${extension}`, `My note${extension}` ]);
        expect(fs.readFileSync(file(), "utf8")).toBe("of the user");
    });

    it("keeps its outcome when the draft cannot be removed", async () => {
        const request = useSystem(system);
        fs.writeFileSync(file(), "of the user");
        // The user replaces the new shortcut before the cleanup.
        const second = onDesktop(`My note (2)${extension}`);
        const remove = fs.promises.rm;
        vi.spyOn(fs.promises, "rm").mockImplementation(async (target, options) => {
            // Writing the icon file removes a file of its own.
            if (!path.basename(String(target)).startsWith("draft-")) {
                return await remove(target, options);
            }
            fs.rmSync(second);
            fs.writeFileSync(second, "of the user");
            throw fsError("EBUSY");
        });
        expect(await create(request)).toBe("created");
        expect(h.log.error).not.toHaveBeenCalled();
        expect(h.log.info).toHaveBeenLastCalledWith("Note shortcuts: draft not removed: EBUSY");
        expect(fs.readdirSync(onDesktop())).toHaveLength(2);
        expect(fs.readFileSync(second, "utf8")).toBe("of the user");
    });
});

describe("the copy on Windows", () => {
    it("leaves the name free when it breaks off, and spares a file of the user", async () => {
        fs.writeFileSync(onDesktop("My note.lnk"), "of the user");
        const copy = fs.promises.copyFile;
        const spy = vi.spyOn(fs.promises, "copyFile").mockImplementation(async (from, to, mode) => {
            await copy(from, to, mode);
            // As Windows does with the part of a copy that failed.
            fs.rmSync(String(to));
            throw fsError("ENOSPC");
        });
        expect(await create(REQUEST)).toBe("failed");
        expect(h.log.error).toHaveBeenLastCalledWith("Note shortcuts: not created: ENOSPC");
        expect([ fs.readdirSync(onDesktop()), drafts() ]).toEqual([ [ "My note.lnk" ], [] ]);

        spy.mockRestore();
        expect(await create(REQUEST)).toBe("created");
        expect(fs.readdirSync(onDesktop()).sort()).toEqual([ "My note (2).lnk", "My note.lnk" ]);
        expect(fs.readFileSync(onDesktop("My note.lnk"), "utf8")).toBe("of the user");
    });
});

describe.each([ "darwin", "linux" ] as const)("a desktop without hard links on %s", (system) => {
    const file = (number = "") => onDesktop(`My note${number}${SYSTEMS[system]}`);

    it.each([ "EXDEV", "EPERM", "ENOTSUP" ])("gets a copy with the mode after %s", async (code) => {
        const request = useSystem(system);
        fs.writeFileSync(file(), "of the user");
        vi.spyOn(fs.promises, "link").mockRejectedValue(fsError(code));
        const steps: unknown[] = [];
        changeHandles((handle) => {
            const write = handle.writeFile.bind(handle);
            handle.chmod = async (mode) => { steps.push(mode); };
            handle.writeFile = async (...args) => { steps.push("write"); await write(...args); };
        });
        vi.spyOn(fs.promises, "stat").mockResolvedValue({ mode: 0o100755 } as fs.Stats);
        expect(await create(request)).toBe("created");
        expect(steps).toEqual([ 0o100755, "write" ]);
        expect(fs.readFileSync(file(), "utf8")).toBe("of the user");
        expect(fs.readFileSync(file(" (2)"), "utf8")).toContain("trilium://notes/root/abcd/note1");
        expect([ fs.readdirSync(onDesktop()).length, drafts() ]).toEqual([ 2, [] ]);
    });

    it.each([ true, false ])("deletes nothing when the copy breaks off, replaced: %s", async (
        isReplaced
    ) => {
        const request = useSystem(system);
        vi.spyOn(fs.promises, "link").mockRejectedValue(fsError("EXDEV"));
        const close = vi.fn();
        const spy = changeHandles((handle, path) => {
            const write = handle.write.bind(handle);
            const closeHandle = handle.close.bind(handle);
            handle.writeFile = async () => {
                await write("a part");
                if (isReplaced) {
                    fs.renameSync(path, onDesktop("moved"));
                    fs.writeFileSync(path, "of the user");
                }
                throw fsError("ENOSPC");
            };
            handle.close = async () => { close(); await closeHandle(); };
        });
        expect(await create(request)).toBe("failed");
        expect(h.log.error).toHaveBeenLastCalledWith("Note shortcuts: not created: ENOSPC");
        expect(close).toHaveBeenCalledOnce();
        const left = isReplaced ? "of the user" : "a part";
        expect(fs.readFileSync(file(), "utf8")).toBe(left);
        expect(drafts()).toEqual([]);

        spy.mockRestore();
        expect(await create(request)).toBe("created");
        expect(fs.readFileSync(file(), "utf8")).toBe(left);
        expect(fs.existsSync(file(" (2)"))).toBe(true);
    });

    it("fails without the mode, before the file has any content", async () => {
        const request = useSystem(system);
        vi.spyOn(fs.promises, "link").mockRejectedValue(fsError("EXDEV"));
        changeHandles((handle) => { handle.chmod = () => Promise.reject(fsError("EPERM")); });
        expect(await create(request)).toBe("failed");
        expect(fs.readFileSync(file(), "utf8")).toBe("");
    });
});

describe("a refused write on macOS", () => {
    it("does not look at the desktop, as the system could ask for access to it", async () => {
        const request = useSystem("darwin");
        vi.spyOn(fs.promises, "link").mockRejectedValue(fsError("EPERM"));
        const { open } = fs.promises;
        vi.spyOn(fs.promises, "open").mockImplementation(async (file, ...rest) => {
            if (String(file).startsWith(onDesktop())) throw fsError("EPERM");
            return await open(file, ...rest);
        });
        const looks = [ "access", "lstat", "opendir", "readdir", "stat" ] as const;
        const spies = looks.map((method) => vi.spyOn(fs.promises, method));
        expect(await create(request)).toBe("failed");
        const paths = spies.flatMap((spy) => spy.mock.calls.map(([ target ]) => String(target)));
        expect(paths.filter((target) => target.startsWith(onDesktop()))).toEqual([]);
    });
});

describe("the approval", () => {
    /** Everything that a request can leave behind: files, icons, drafts and started programs. */
    const traces = () => [ fs.readdirSync(onDesktop()), icons(), drafts(), h.calls ];
    const NONE = [ [], [], [], [] ];

    it("asks with a name for files, in a dialog that defaults to Cancel", async () => {
        await create(REQUEST);
        expect(h.showMessageBox).toHaveBeenCalledExactlyOnceWith(h.window, {
            type: "question", noLink: true, defaultId: 0, cancelId: 0,
            buttons: [ "note_shortcuts.approve_cancel", "note_shortcuts.approve_create" ],
            title: "note_shortcuts.approve_title",
            message: "note_shortcuts.approve_message My note",
            detail: "note_shortcuts.approve_detail",
            signal: expect.any(AbortSignal)
        });
    });

    it("covers the number that a taken name gets, also if it is taken meanwhile", async () => {
        const budget = { ...REQUEST, name: "Budget" };
        fs.writeFileSync(onDesktop("Budget.lnk"), "of the user");
        h.showMessageBox.mockImplementationOnce(async () => {
            fs.writeFileSync(onDesktop("Budget (2).lnk"), "of the user");
            return { response: 1 };
        });
        expect(await create(budget)).toBe("created");
        expect(fs.readdirSync(onDesktop()).sort())
            .toEqual([ "Budget (2).lnk", "Budget (3).lnk", "Budget.lnk" ]);
        expect(fs.readFileSync(onDesktop("Budget (2).lnk"), "utf8")).toBe("of the user");
        // The user is asked once, whatever the number.
        expect(h.showMessageBox).toHaveBeenCalledOnce();
    });

    it.each(Object.keys(SYSTEMS))("leaves nothing on %s without one", async (system) => {
        const { pictures } = useSystem(system);
        h.showMessageBox.mockResolvedValue({ response: 0 });
        for (let i = 0; i < 5; i++) {
            const request = { ...REQUEST, name: `Name ${i}`, pictures: pictures.map((p) => p + i) };
            expect(await create(request)).toBe("canceled");
        }
        expect(h.showMessageBox).toHaveBeenCalledTimes(5);
        h.window = null;
        expect(await create({ ...REQUEST, pictures })).toBe("canceled");
        expect(h.showMessageBox).toHaveBeenCalledTimes(5);
        expect(h.readPicture).not.toHaveBeenCalled();
        expect(traces()).toEqual(NONE);
    });

    it("is good for one shortcut, and no other request runs meanwhile", async () => {
        let answer = (_: { response: number }) => {};
        h.showMessageBox.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
        const first = create({ ...REQUEST, name: "First" });
        const others = [ 1, 2, 3 ].map((i) => create({
            ...REQUEST, name: `Other ${i}`, pictures: URLS.map((url) => url + i)
        }));
        expect(await Promise.all(others)).toEqual([ "canceled", "canceled", "canceled" ]);
        expect(h.showMessageBox).toHaveBeenCalledOnce();
        expect(traces()).toEqual(NONE);

        answer({ response: 1 });
        expect(await first).toBe("created");
        expect([ fs.readdirSync(onDesktop()), icons().length ]).toEqual([ [ "First.lnk" ], 1 ]);

        // The next one asks again, also after a failure.
        h.showMessageBox.mockRejectedValueOnce(new Error("no dialog"));
        expect(await create(REQUEST)).toBe("failed");
        h.showMessageBox.mockResolvedValueOnce({ response: 0 });
        expect(await create(REQUEST)).toBe("canceled");
        expect(fs.readdirSync(onDesktop())).toEqual([ "First.lnk" ]);
    });

    it.each([ 0, 1 ])("ends with the protected session, also after the answer %i", async (
        response
    ) => {
        // Electron closes the dialog on the signal. An answer can be on its way by then.
        h.showMessageBox.mockImplementationOnce((_window, { signal }) => new Promise((resolve) => {
            signal.addEventListener("abort", () => resolve({ response }));
        }));
        const open = create(REQUEST);
        expect(h.showMessageBox).toHaveBeenCalledOnce();
        h.lock();
        expect(await open).toBe("canceled");
        expect(traces()).toEqual(NONE);
        expect(h.log.error).not.toHaveBeenCalled();

        // Without an open dialog, the event does nothing to a note that is not locked.
        h.lock();
        expect(await create(REQUEST)).toBe("created");
    });
});

describe("a request that arrives after the protected session ended", () => {
    it("shows no name that can be the title, and writes nothing", async () => {
        h.isAvailable = false;
        h.lock();
        // A window that does not say what it knew counts as one that knew the title.
        for (const isTitleKnown of [ true, undefined, "false" ]) {
            expect(await create({ ...REQUEST, isTitleKnown })).toBe("canceled");
        }
        expect(h.showMessageBox).not.toHaveBeenCalled();
        expect([ fs.readdirSync(onDesktop()), list(inProfile()) ]).toEqual([ [], [] ]);
        expect(h.log.error).not.toHaveBeenCalled();
    });

    it("asks as usual if the note is not locked, as its title is no secret then", async () => {
        // The note is not protected, or the user has opened the session again.
        h.lock();
        expect(await create(REQUEST)).toBe("created");
        expect(h.showMessageBox).toHaveBeenCalledOnce();
    });

    it("takes a name that the user typed for a locked note", async () => {
        h.isAvailable = false;
        expect(await create({ ...REQUEST, isTitleKnown: false })).toBe("created");
        expect(fs.readdirSync(onDesktop())).toEqual([ "My note.lnk" ]);
    });
});

describe("getShortcutName", () => {
    it.each([
        [ "C/C++: what's <new>?", "CC++ what's new" ],
        [ " Two\nlines\tand  spaces. ", "Two lines and spaces" ],
        [ "..\\..\\evil", "evil" ],
        [ ".gitignore", "gitignore" ],
        [ "日本語 👩‍👧", "日本語 👩‍👧" ],
        [ "", "note_shortcuts.untitled" ],
        [ "...", "note_shortcuts.untitled" ],
        [ "CON", "note_shortcuts.untitled" ],
        // Reserved only once the dots at the start are gone.
        [ ".CON", "note_shortcuts.untitled" ],
        [ "...NUL.txt", "note_shortcuts.untitled" ],
        [ "?.con .", "note_shortcuts.untitled" ],
        [ "???", "note_shortcuts.untitled" ],
        [ "x".repeat(500), "x".repeat(150) ],
        [ `${"x".repeat(149)} y`, "x".repeat(149) ],
        [ `${"x".repeat(149)}.b`, "x".repeat(149) ],
        [ `${"x".repeat(149)}😀`, "x".repeat(149) ]
    ])("turns %j into a file name", (name, expected) => {
        expect(getShortcutName(name)).toBe(expected);
    });
});

describe("the systems", () => {
    /** The sizes that a window has to draw, none where shortcuts are not available. */
    function getIconSizes() {
        const event = { returnValue: undefined };
        call("note-shortcut-icon-sizes", undefined, event);
        return event.returnValue;
    }

    /** Runs the script of an `osascript` call, and returns the calls that it makes to macOS. */
    function runMacosScript([ , , , , script, ...argv ]: unknown[]) {
        const calls: unknown[][] = [];
        const record = (...args: unknown[]) => calls.push(args);
        const bridge = Object.assign((value: unknown) => value, {
            NSFileManager: { defaultManager: { setAttributesOfItemAtPathError: record } },
            NSImage: { alloc: { initWithContentsOfFile: (file: string) => `image ${file}` } },
            NSWorkspace: { sharedWorkspace: { setIconForFileOptions: record } }
        });
        new Function("ObjC", "$", "argv", `${script}\nrun(argv);`)(
            { import: () => {} }, bridge, argv);
        return calls;
    }

    it("have shortcuts, except in a portable copy and on other systems", async () => {
        vi.stubEnv("FLATPAK_ID", "");
        vi.stubEnv("XDG_CURRENT_DESKTOP", "KDE");
        const windowsSizes = [ 16, 20, 24, 30, 32, 36, 40, 48, 60, 64, 72, 80, 96, 256 ];
        const systems = { win32: windowsSizes, darwin: [ 256 ], linux: [ 256 ], freebsd: [] };
        for (const [ system, sizes ] of Object.entries(systems)) {
            setPlatform(system);
            vi.stubEnv("TRILIUM_ELECTRON_DATA_DIR", "");
            h.isPackaged = true;
            expect([ system, getIconSizes() ]).toEqual([ system, sizes ]);
            vi.stubEnv("TRILIUM_ELECTRON_DATA_DIR", "./trilium-electron-data");
            expect([ system, getIconSizes() ]).toEqual([ system, [] ]);
            // A window can send a request without asking first.
            expect(await create(REQUEST)).toBe("failed");
            // A development run sets the variable as well.
            h.isPackaged = false;
            expect([ system, getIconSizes() ]).toEqual([ system, sizes ]);
        }
        expect(fs.readdirSync(onDesktop())).toEqual([]);
    });

    it("writes a link file on macOS, with its icon", async () => {
        const request = useSystem("darwin");
        fs.writeFileSync(onDesktop("My note.inetloc"), "of the user");
        expect(await create(request)).toBe("created");

        const link = "<key>URL</key>\n    <string>trilium://notes/root/abcd/note1</string>";
        expect(fs.readFileSync(onDesktop("My note (2).inetloc"), "utf8")).toContain(link);
        const icon = inProfile(icons()[0]);
        expect(icon).toMatch(/\.png$/);
        expect(fs.readFileSync(icon, "utf8")).toBe("picture");
        // Once, on the draft, as a taken name does not change the file.
        expect(h.calls).toEqual([ [
            "/usr/bin/osascript", "-l", "JavaScript", "-e",
            expect.stringContaining("function run("), expect.stringMatching(/draft\.inetloc$/), icon
        ] ]);
        const [ iconCall ] = h.calls;
        const draft = iconCall.at(-2);
        expect(runMacosScript(iconCall)).toEqual([
            [ { NSFileExtensionHidden: true }, draft, null ], [ `image ${icon}`, draft, 0 ]
        ]);

        // The shortcut works without its icon. A program that ran out of time has no code, and its
        // message contains the command with the path of the file.
        h.execError = Object.assign(new Error("Command failed: /Users/me/draft.inetloc"),
            { code: null, signal: "SIGTERM" });
        expect(await create({ ...request, pictures: null })).toBe("created");
        const plainCall = h.calls[1];
        expect(plainCall.at(-1)).toBe("");
        expect(runMacosScript(plainCall))
            .toEqual([ [ { NSFileExtensionHidden: true }, plainCall.at(-2), null ] ]);
        expect(h.log.info).toHaveBeenLastCalledWith("Note shortcuts: not completed: SIGTERM");
    });

    it("writes a launcher on Linux, and makes it executable before it is published", async () => {
        const request = useSystem("linux");
        const chmod = vi.spyOn(fs.promises, "chmod").mockImplementation(async () => {
            expect(fs.readdirSync(onDesktop())).toEqual([]);
        });
        expect(await create(request)).toBe("created");
        expect(fs.readFileSync(onDesktop("My note.desktop"), "utf8").split("\n")).toEqual([
            "[Desktop Entry]", "Type=Application", "Name=My note",
            "Exec=\"/opt/Trilium Notes/trilium\" trilium://notes/root/abcd/note1",
            `Icon=${inProfile(icons()[0])}`, "Terminal=false", ""
        ]);
        expect(chmod).toHaveBeenCalledExactlyOnceWith(
            expect.stringMatching(/draft\.desktop$/), 0o755);
        // No program runs, so nothing marks the file as trusted.
        expect(h.calls).toEqual([]);

        // The label has the number too.
        chmod.mockReset().mockResolvedValue();
        await create({ ...request, pictures: null });
        expect(fs.readFileSync(onDesktop("My note (2).desktop"), "utf8").split("\n"))
            .toEqual(expect.arrayContaining([ "Name=My note (2)", "Icon=trilium" ]));

        chmod.mockRejectedValue(fsError("EPERM"));
        expect(await create(request)).toBe("failed");
        expect(h.log.error).toHaveBeenLastCalledWith("Note shortcuts: not created: EPERM");
        expect(fs.readdirSync(onDesktop())).toHaveLength(2);
    });

    it("is not available on Linux without a desktop to write to", () => {
        setPlatform("linux");
        vi.stubEnv("FLATPAK_ID", "");
        for (const [ desktop, isAvailable ] of [
            [ "KDE", true ], [ "XFCE", true ], [ "ubuntu:GNOME", true ], [ undefined, true ],
            [ "GNOME", false ], [ "Pantheon", false ]
        ] as const) {
            vi.stubEnv("XDG_CURRENT_DESKTOP", desktop);
            expect([ desktop, getIconSizes() ]).toEqual([ desktop, isAvailable ? [ 256 ] : [] ]);
        }
        vi.stubEnv("XDG_CURRENT_DESKTOP", "KDE");
        for (const folder of [ h.paths.home, onDesktop("missing"), "" ]) {
            h.paths.desktop = folder;
            expect([ folder, getIconSizes() ]).toEqual([ folder, [] ]);
        }
        h.paths.desktop = onDesktop();
        vi.stubEnv("FLATPAK_ID", "org.triliumnotes.Trilium");
        expect(getIconSizes()).toEqual([]);
    });
});
