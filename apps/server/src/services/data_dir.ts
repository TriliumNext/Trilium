/*
 * This file resolves trilium data path in this order of priority:
 * - case A) if TRILIUM_DATA_DIR environment variable exists, then its value is used as the path
 * - case B) if "trilium-data" dir exists directly in the home dir, then it is used
 * - case C) based on OS convention, if the "app data directory" exists, we'll use or create "trilium-data" directory there
 * - case D) as a fallback if the previous step fails, we'll use home dir
 */

import fs from "node:fs";
import os from "node:os";
import { dirname, join as pathJoin } from "node:path";

const DIR_NAME = "trilium-data";
const FOLDER_PERMISSIONS = 0o700;

export function getTriliumDataDir(dataDirName: string) {
    // case A
    if (process.env.TRILIUM_DATA_DIR) {
        createDirIfNotExisting(process.env.TRILIUM_DATA_DIR);
        return process.env.TRILIUM_DATA_DIR;
    }

    // case B
    const homePath = pathJoin(os.homedir(), dataDirName);
    if (fs.existsSync(homePath)) {
        return homePath;
    }

    // case C
    const platformAppDataDir = getPlatformAppDataDir(os.platform(), process.env.APPDATA);
    if (platformAppDataDir && fs.existsSync(platformAppDataDir)) {
        const appDataDirPath = pathJoin(platformAppDataDir, dataDirName);
        createDirIfNotExisting(appDataDirPath);
        return appDataDirPath;
    }

    // case D
    createDirIfNotExisting(homePath);
    return homePath;
}

export function getDataDirs(TRILIUM_DATA_DIR: string) {
    const dataDirs = {
        TRILIUM_DATA_DIR,
        DOCUMENT_PATH: process.env.TRILIUM_DOCUMENT_PATH || pathJoin(TRILIUM_DATA_DIR, "document.db"),
        BACKUP_DIR: process.env.TRILIUM_BACKUP_DIR || pathJoin(TRILIUM_DATA_DIR, "backup"),
        LOG_DIR: process.env.TRILIUM_LOG_DIR || pathJoin(TRILIUM_DATA_DIR, "log"),
        TMP_DIR: process.env.TRILIUM_TMP_DIR || pathJoin(TRILIUM_DATA_DIR, "tmp"),
        ANONYMIZED_DB_DIR: process.env.TRILIUM_ANONYMIZED_DB_DIR || pathJoin(TRILIUM_DATA_DIR, "anonymized-db"),
        CONFIG_INI_PATH: process.env.TRILIUM_CONFIG_INI_PATH || pathJoin(TRILIUM_DATA_DIR, "config.ini"),
        OCR_CACHE_DIR: process.env.TRILIUM_OCR_CACHE_DIR || pathJoin(TRILIUM_DATA_DIR, "ocr-cache"),
        RESOURCES_DIR: process.env.TRILIUM_RESOURCES_DIR || pathJoin(TRILIUM_DATA_DIR, "resources")
    } as const;

    checkContainerDocument(dataDirs);
    createDirIfNotExisting(dataDirs.TMP_DIR, TRILIUM_DATA_DIR);
    checkExistingEntries(dataDirs);

    Object.freeze(dataDirs);
    return dataDirs;
}

/**
 * Stops startup when entries left in the data directory cannot be used, typically because
 * an earlier run as another user (root, `sudo`, a container without `--user`) owns them.
 * Otherwise SQLite opens such a database read-only and only fails at the first write.
 */
function checkExistingEntries(dataDirs: ReturnType<typeof getDataDirs>) {
    const { R_OK, W_OK, X_OK } = fs.constants;
    const inDataDir = (name: string) => pathJoin(dataDirs.TRILIUM_DATA_DIR, name);
    const required: [ path: string, mode: number ][] = [
        [ dataDirs.DOCUMENT_PATH, R_OK | W_OK ],
        [ `${dataDirs.DOCUMENT_PATH}-wal`, R_OK | W_OK ],
        [ `${dataDirs.DOCUMENT_PATH}-shm`, R_OK | W_OK ],
        [ dataDirs.LOG_DIR, R_OK | W_OK | X_OK ],
        [ dataDirs.TMP_DIR, R_OK | W_OK | X_OK ],
        [ dataDirs.BACKUP_DIR, R_OK | W_OK | X_OK ],
        [ dataDirs.ANONYMIZED_DB_DIR, R_OK | W_OK | X_OK ],
        [ dataDirs.OCR_CACHE_DIR, R_OK | W_OK | X_OK ],
        [ dataDirs.RESOURCES_DIR, R_OK | W_OK | X_OK ],
        [ dataDirs.CONFIG_INI_PATH, R_OK ],
        [ inDataDir("session_secret.txt"), R_OK ]
    ];

    const unusable = required.filter(([ path, mode ]) => {
        if (!fs.existsSync(path)) {
            return false;
        }
        try {
            fs.accessSync(path, mode);
            return false;
        } catch {
            return true;
        }
    });
    if (!unusable.length) {
        return;
    }

    const dataDir = dataDirs.TRILIUM_DATA_DIR;
    const user = getProcessUser();
    stopStartup([
        `Trilium cannot start because it cannot use some of the files in its data directory, ${dataDir}.`,
        "",
        user ? `Trilium runs as UID:GID ${user}, but:` : "The user running Trilium cannot use them:",
        ...unusable.map(([ path ]) => `  - ${relativeToDir(path, dataDir)} ${describeOwnership(path)}`),
        "",
        ...(user
            ? [ "To fix this, give the data directory and everything in it to that user:", `  sudo chown -R ${user} ${dataDir}` ]
            : [ "To fix this, give the user running Trilium full control of the data directory and everything in it." ]),
        ...containerHint()
    ].join("\n"));
}

/**
 * Guards the document of a container against the two ways a volume can miss it. When the document
 * is missing but a directory on another mount holds one, the volume is mounted on another path, and
 * startup stops instead of creating an empty document. When the document is on the container's own
 * filesystem or on tmpfs, it is deleted with the container, so the logs say so at every start.
 * Outside a container, `TRILIUM_DATA_DIR` naming a new directory is a deliberate setup.
 */
function checkContainerDocument(dataDirs: { TRILIUM_DATA_DIR: string; DOCUMENT_PATH: string; BACKUP_DIR: string }) {
    if (!isInContainer()) {
        return;
    }

    const mounts = readMountTable();
    const documentPath = realPath(dataDirs.DOCUMENT_PATH);
    const documentDir = realPath(dirname(documentPath));
    const documentMount = mounts.find(documentDir);
    const appDataDir = getPlatformAppDataDir(os.platform(), process.env.APPDATA);
    const oldPathDir = appDataDir ? pathJoin(appDataDir, DIR_NAME) : undefined;
    const defaultDirs = [ pathJoin(os.homedir(), DIR_NAME), ...(oldPathDir ? [ oldPathDir ] : []) ];
    const other = findOtherDocument(documentDir, documentMount, defaultDirs, mounts);

    const onAnotherMount = documentMount && other?.mount && documentMount.id !== other.mount.id;
    if (other && onAnotherMount && !fs.existsSync(documentPath)) {
        stopStartup(banner("TRILIUM DID NOT START: YOUR NOTES ARE IN ANOTHER FOLDER", [
            "Trilium keeps your notes in this folder, but there are none in it:",
            `  ${documentDir}`,
            "There are notes in this folder instead:",
            `  ${other.dir}`,
            "Trilium stopped so that it does not start you over with no notes.",
            "",
            "To fix this, do one of these:",
            "  - Mount your volume at the folder Trilium uses:",
            `      -v /path/on/host:${documentDir}`,
            "  - Or tell Trilium to use the folder your notes are in:",
            process.env.TRILIUM_DOCUMENT_PATH
                ? `      -e TRILIUM_DOCUMENT_PATH=${pathJoin(other.dir, "document.db")}`
                : `      -e TRILIUM_DATA_DIR=${other.dir}`,
            ...(other.dir === oldPathDir ? [
                "",
                "Why this happened: Trilium v0.105 and older also used this folder. Newer versions do not.",
                "If you ran v0.106 to v0.108 like this, the notes you wrote with them are not on your",
                "volume. They are inside the container you ran them in. If that container still exists",
                "(check with docker ps -a), copy them out before you remove it:",
                "  docker stop <old container>",
                `  docker cp <old container>:${documentDir} ./trilium-data-recent`
            ] : []),
            "",
            "To start over with no notes on purpose, stop Trilium and move every file out of",
            `  ${other.dir}`,
            "Move them all together: document.db-wal can hold your latest changes."
        ]));
    }

    if (!documentMount || documentMount.kind === "volume") {
        return;
    }

    if (mounts.find(documentPath)?.id === documentPath) {
        console.warn(banner("WARNING: SOME OF YOUR CHANGES ARE NOT SAVED ON YOUR VOLUME", [
            "Only this file is mounted from your volume:",
            `  ${documentPath}`,
            "Trilium also writes files next to it, in a folder inside the container. One of them,",
            "document.db-wal, holds your latest changes until they are copied into document.db.",
            "If the container is replaced without a clean stop, those changes are lost, along with",
            "everything else in that folder.",
            "",
            "To fix this, mount the whole folder instead of the file, with document.db in it:",
            `  -v /path/on/host:${documentDir}`
        ]));
        return;
    }

    if (documentMount.kind === "memory") {
        console.warn(banner("WARNING: YOUR NOTES WILL BE DELETED WHEN THIS CONTAINER STOPS", [
            "Your notes are in this folder:",
            `  ${documentDir}`,
            documentMount.id === documentDir
                ? "It is a tmpfs mount, which keeps files in memory only. Stopping or restarting"
                : `It is on a tmpfs mount at ${documentMount.id}, which keeps files in memory only. Stopping or restarting`,
            "the container deletes everything in it, including your notes.",
            "",
            "To keep your notes, do this before the container stops:",
            "  1. In Trilium, open Options > Backup and click \"Backup now\".",
            "  2. Copy the backup out of the container (docker cp cannot read a tmpfs mount):",
            `       docker exec <this container> tar -C ${dataDirs.BACKUP_DIR} -cf - . > trilium-backup.tar`,
            "  3. Unpack trilium-backup.tar. It holds a .db or a .tnbackup file.",
            "  4. Replace the tmpfs mount with an empty volume:",
            `       -v /path/on/host:${documentDir}`,
            "  5. Start Trilium. On the setup screen, choose \"Restore from backup\" and pick that file."
        ]));
        return;
    }

    const usedVolumeDir = other?.mount?.kind === "volume" ? other.dir : undefined;
    const unusedVolumeDir = usedVolumeDir
        ?? defaultDirs.find((dir) => dir !== documentDir && fs.existsSync(dir)
            && mounts.find(dir)?.kind === "volume");
    console.warn(banner("WARNING: YOUR NOTES WILL BE DELETED WHEN THIS CONTAINER IS REPLACED", [
        "Your notes are in this folder:",
        `  ${documentDir}`,
        "It is inside the container, not on a volume. Updating to a new image replaces the",
        "container and deletes everything in it, including your notes.",
        "",
        ...describeVolumeSteps(documentDir, usedVolumeDir, unusedVolumeDir)
    ]));
}

/**
 * Lists what the volumes hold and the steps that keep the notes in a container's own storage. A
 * volume with an older document holds a separate set of notes, so the steps keep both.
 */
function describeVolumeSteps(documentDir: string, usedVolumeDir: string | undefined, unusedVolumeDir: string | undefined) {
    const saveSteps = [
        "To keep your notes:",
        "  1. Stop the container. Do not remove it.",
        "       docker stop <this container>",
        "  2. Copy your notes out of it:",
        `       docker cp <this container>:${documentDir} ./trilium-data-recent`
    ];
    if (usedVolumeDir) {
        return [
            "Your volume has a different, older set of notes, which Trilium is not using:",
            `  ${usedVolumeDir}`,
            "",
            ...saveSteps,
            "  3. Mount that volume at the folder Trilium uses, and Trilium opens the older notes:",
            `       -v /path/on/host:${documentDir}`,
            "     The copy from step 2 is a separate set: the notes you wrote since. Keep it. To bring",
            "     those notes over, open the copy in a second Trilium and export them."
        ];
    }
    return [
        ...(unusedVolumeDir
            ? [ "You mounted a volume here, but Trilium does not use it:", `  ${unusedVolumeDir}` ]
            : [ "No volume is mounted there." ]),
        "",
        ...saveSteps,
        "  3. Put the copied files in a folder on the host, and mount it at the folder Trilium uses:",
        `       -v /path/on/host:${documentDir}`
    ];
}

/**
 * Returns a directory other than `documentDir` that holds a document: a default data directory,
 * or one at or directly under a mount point, which is where a volume holds one. One on another
 * mount than `documentMount` comes first, since a document on the same mount cannot be a volume
 * mounted on the wrong path.
 */
function findOtherDocument(
    documentDir: string, documentMount: Mount | undefined, defaultDirs: string[], mounts: MountTable
) {
    const mountDirs = mounts.points.flatMap((point) => [ point, pathJoin(point, DIR_NAME) ]);
    const found = [ ...defaultDirs, ...mountDirs ]
        .map(realPath)
        .filter((dir) => dir !== documentDir && fs.existsSync(pathJoin(dir, "document.db")))
        .map((dir) => ({ dir, mount: mounts.find(dir) }));
    return found.find(({ mount }) => mount?.id !== documentMount?.id) ?? found.at(0);
}

interface Mount {
    /** The mount point, or the device number when `/proc/self/mountinfo` cannot be read. */
    id: string;
    /**
     * `root` for the container's own filesystem, deleted with the container; `memory` for tmpfs,
     * lost when it stops; `volume` for anything else.
     */
    kind: "root" | "memory" | "volume";
}

interface MountTable {
    /** The mount points other than `/`, empty when `/proc/self/mountinfo` cannot be read. */
    points: string[];
    /** Returns the mount holding `path`, or `undefined` when that cannot be told. */
    find(path: string): Mount | undefined;
}

const VOLATILE_FILESYSTEMS = new Set([ "tmpfs", "ramfs" ]);

/**
 * Reads the mounts of this process from `/proc/self/mountinfo`, which names a bind mount even
 * when it comes from the same filesystem as the root. Without it, a path counts as being on
 * another mount when its device differs from the root's, which Docker's vfs storage driver defeats.
 */
function readMountTable(): MountTable {
    let mounts: ReturnType<typeof parseMountInfo>;
    try {
        mounts = parseMountInfo(fs.readFileSync("/proc/self/mountinfo", "utf8"));
    } catch {
        const rootDevice = getDevice("/");
        return {
            points: [],
            find(path) {
                const device = getDevice(realPath(path));
                if (device === undefined || rootDevice === undefined) {
                    return undefined;
                }
                return { id: `device ${device}`, kind: device === rootDevice ? "root" : "volume" };
            }
        };
    }

    return {
        points: mounts.map(({ point }) => point).filter((point) => point !== "/"),
        find(path) {
            const target = realPath(path);
            let found: (typeof mounts)[number] | undefined;
            // A later entry for the same mount point is mounted over the earlier one.
            for (const mount of mounts) {
                if (isWithin(target, mount.point) && (!found || mount.point.length >= found.point.length)) {
                    found = mount;
                }
            }
            return found && { id: found.point, kind: getMountKind(found) };
        }
    };
}

/**
 * Parses `/proc/self/mountinfo` into mount points and filesystem types. The mount point is the
 * fifth field and the filesystem type the first after the ` - ` separator; the kernel escapes
 * space, tab, newline and backslash in paths as three octal digits.
 */
export function parseMountInfo(text: string) {
    const mounts: { point: string; fsType: string }[] = [];
    for (const line of text.split("\n")) {
        const [ fields, separated ] = line.split(" - ");
        const point = fields.split(" ")[4];
        const fsType = separated?.split(" ")[0];
        if (point && fsType) {
            mounts.push({
                point: point.replace(/\\([0-7]{3})/g,
                    (_, code: string) => String.fromCharCode(parseInt(code, 8))),
                fsType
            });
        }
    }
    return mounts;
}

function getMountKind({ point, fsType }: { point: string; fsType: string }): Mount["kind"] {
    if (point === "/") {
        return "root";
    }
    return VOLATILE_FILESYSTEMS.has(fsType) ? "memory" : "volume";
}

function isWithin(path: string, dir: string) {
    return dir === "/" || path === dir || path.startsWith(`${dir}/`);
}

/** Resolves symlinks in `path`, which might not exist yet, in which case it is returned as is. */
function realPath(path: string) {
    try {
        return fs.realpathSync(path);
    } catch {
        return path;
    }
}

function getDevice(path: string) {
    try {
        return fs.statSync(path).dev;
    } catch {
        return undefined;
    }
}

/** Frames `lines` under `title` so the message stands out in container logs full of request lines. */
function banner(title: string, lines: string[]) {
    const rule = "!".repeat(96);
    return [ rule, `!!! ${title}`, rule, "", ...lines, "", rule ].join("\n");
}

/**
 * Whether Trilium runs in a container: Docker and Podman create these files, and Kubernetes,
 * whose containerd runtime creates neither, sets `KUBERNETES_SERVICE_HOST` in every pod.
 */
function isInContainer() {
    return fs.existsSync("/.dockerenv") || fs.existsSync("/run/.containerenv")
        || !!process.env.KUBERNETES_SERVICE_HOST;
}

export function getPlatformAppDataDir(platform: ReturnType<typeof os.platform>, ENV_APPDATA_DIR: string | undefined = process.env.APPDATA) {
    switch (true) {
        case platform === "win32" && !!ENV_APPDATA_DIR:
            return ENV_APPDATA_DIR;

        case platform === "linux":
            return `${os.homedir()}/.local/share`;

        case platform === "darwin":
            return `${os.homedir()}/Library/Application Support`;

        default:
            // if OS is not recognized
            return null;
    }
}

/**
 * Stops startup with `message`. The server prints it and exits, since a stack trace adds nothing.
 * Electron shows an uncaught main-process error in a dialog, which is the only place a desktop
 * user sees it, so there the message is thrown.
 */
function stopStartup(message: string, cause?: unknown): never {
    if (process.versions.electron) {
        throw new Error(message, { cause });
    }
    console.error(`\n${message}\n`);
    process.exit(1);
}

/** Returns the process's `UID:GID`, or `undefined` on Windows, which has neither. */
function getProcessUser() {
    if (process.getuid && process.getgid) {
        return `${process.getuid()}:${process.getgid()}`;
    }
}

/**
 * Completes a sentence about `path`: "is owned by UID:GID 1000:1000 with permissions 700". Windows
 * has no UIDs, and `fs.statSync()` reports 0 there, so it only says whether a file is read-only.
 */
function describeOwnership(path: string) {
    try {
        const stats = fs.statSync(path);
        if (!getProcessUser()) {
            return stats.isFile() && !(stats.mode & 0o200) ? "is read-only" : "cannot be accessed";
        }
        return `is owned by UID:GID ${stats.uid}:${stats.gid} with permissions ${(stats.mode & 0o777).toString(8)}`;
    } catch {
        return "cannot be inspected";
    }
}

/**
 * The paths in a message are the ones Trilium sees, which in a container are not the host paths a
 * fix has to be applied to. Desktop never runs in a container, so its dialog leaves this out.
 */
function containerHint() {
    if (process.versions.electron) {
        return [];
    }
    return [
        "",
        "In Docker, the paths above are inside the container. Apply the fix to the directory mounted",
        "there from the host, or start the container without --user."
    ];
}

function relativeToDir(path: string, dir: string) {
    const separator = path.charAt(dir.length);
    return path.startsWith(dir) && (separator === "/" || separator === "\\") ? path.slice(dir.length + 1) : path;
}

function failWithPermissionError(targetPath: fs.PathLike, dataDir: string | undefined, cause: unknown): never {
    stopStartup(describePermissionError(targetPath.toString(), dataDir), cause);
}

/**
 * Explains why `path` cannot be created. `dataDir` is the data directory `path` belongs in, or
 * `undefined` when `path` is the data directory itself.
 */
function describePermissionError(path: string, dataDir: string | undefined) {
    const parent = dirname(path);
    const blockedDir = findUnreachableAncestor(parent);
    const user = getProcessUser();
    const subject = user ? `Trilium runs as UID:GID ${user}, which` : "The user running Trilium";

    let lines: string[];
    if (blockedDir && blockedDir !== dataDir) {
        lines = [
            `Trilium cannot start because it cannot reach ${path}.`,
            "",
            `${subject} cannot enter ${blockedDir}: it ${describeOwnership(blockedDir)}.`,
            "",
            ...(user
                ? [ "To fix this, let that user enter it:", `  sudo chmod o+x ${blockedDir}` ]
                : [ `To fix this, let the user running Trilium enter ${blockedDir}.` ]),
            "Or set TRILIUM_DATA_DIR to a directory that user can reach."
        ];
    } else if (dataDir && (blockedDir === dataDir || parent === dataDir)) {
        // A data directory the user cannot enter needs the same fix as one it cannot write to.
        const access = blockedDir ? "use" : "write to";
        lines = [
            `Trilium cannot start because it cannot create ${path}.`,
            "",
            `${subject} cannot ${access} its data directory, ${dataDir}: it ${describeOwnership(dataDir)}.`,
            "",
            ...(user
                ? [ "To fix this, give the data directory and everything in it to that user:", `  sudo chown -R ${user} ${dataDir}` ]
                : [ "To fix this, give the user running Trilium full control of the data directory." ]),
            "Or set TRILIUM_DATA_DIR to a directory that user owns."
        ];
    } else {
        lines = [
            `Trilium cannot start because it cannot create ${path}.`,
            "",
            `${subject} cannot write to ${parent}: it ${describeOwnership(parent)}.`,
            "",
            ...(user
                ? [ "To fix this, create the directory for that user:", `  sudo mkdir -p ${path} && sudo chown ${user} ${path}` ]
                : [ "To fix this, create the directory and give the user running Trilium full control of it." ])
        ];
        if (!dataDir) {
            lines.push("Or set TRILIUM_DATA_DIR to a directory that user owns.");
        }
    }
    return [ ...lines, ...containerHint() ].join("\n");
}

/**
 * Returns the highest directory on the way to `dir` that the process cannot enter. Every
 * directory below it fails the same check, so it is the one whose permissions need fixing.
 */
function findUnreachableAncestor(dir: string) {
    let blocked: string | undefined;
    for (let current = dir; ; current = dirname(current)) {
        try {
            fs.accessSync(current, fs.constants.X_OK);
        } catch {
            blocked = current;
        }
        if (dirname(current) === current) {
            return blocked;
        }
    }
}

/** `dataDir` is the data directory `path` belongs in, or `undefined` when `path` is the data directory. */
function createDirIfNotExisting(path: fs.PathLike, dataDir?: string) {
    try {
        fs.mkdirSync(path, FOLDER_PERMISSIONS);
    } catch (err: unknown) {
        if (err && typeof err === "object" && "code" in err) {
            const code = (err as { code: string }).code;

            if (code === "EACCES") {
                failWithPermissionError(path, dataDir, err);
            } else if (code === "EEXIST") {
                // Directory already exists - verify it's actually a directory
                try {
                    if (fs.statSync(path).isDirectory()) {
                        return;
                    }
                } catch {
                    // If we can't stat it, fall through to re-throw original error
                }
            }
        }
        throw err;
    }
}

const TRILIUM_DATA_DIR = getTriliumDataDir(DIR_NAME);
const dataDirs = getDataDirs(TRILIUM_DATA_DIR);

export default dataDirs;
