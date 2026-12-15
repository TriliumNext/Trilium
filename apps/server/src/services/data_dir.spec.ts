import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { getDataDirs as getDataDirsType, getPlatformAppDataDir as getPlatformAppDataDirType, getTriliumDataDir as getTriliumDataDirType, parseMountInfo as parseMountInfoType } from "./data_dir.js";

describe("data_dir.ts unit tests", () => {
    let getTriliumDataDir: typeof getTriliumDataDirType;
    let getPlatformAppDataDir: typeof getPlatformAppDataDirType;
    let getDataDirs: typeof getDataDirsType;
    let parseMountInfo: typeof parseMountInfoType;

    const mockFn = {
        accessSyncMock: vi.fn(),
        existsSyncMock: vi.fn(),
        mkdirSyncMock: vi.fn(),
        readFileSyncMock: vi.fn((): string => {
            throw new Error("ENOENT");
        }),
        realpathSyncMock: vi.fn((path: string) => path),
        statSyncMock: vi.fn(),
        osHomedirMock: vi.fn(),
        osPlatformMock: vi.fn(),
        pathJoinMock: vi.fn()
    };

    beforeAll(async () => {
        // Reset the module cache so the dynamic imports below get a fresh instance
        // of data_dir.ts with the mocked dependencies rather than the cached copy
        // loaded by spec/setup.ts. This must run inside beforeAll (not at
        // describe-level) so that spec/setup.ts's beforeAll completes first.
        vi.resetModules();

        // using doMock, to avoid hoisting, so that we can use the mockFn object
        // to collect all mocked Fns
        vi.doMock("node:fs", () => {
            return {
                default: {
                    accessSync: mockFn.accessSyncMock,
                    constants: { R_OK: 4, W_OK: 2, X_OK: 1 },
                    existsSync: mockFn.existsSyncMock,
                    mkdirSync: mockFn.mkdirSyncMock,
                    readFileSync: mockFn.readFileSyncMock,
                    realpathSync: mockFn.realpathSyncMock,
                    statSync: mockFn.statSyncMock
                }
            };
        });

        vi.doMock("node:os", () => {
            return {
                default: {
                    homedir: mockFn.osHomedirMock,
                    platform: mockFn.osPlatformMock
                }
            };
        });

        const { dirname } = await vi.importActual<typeof import("node:path")>("node:path");
        vi.doMock("node:path", () => {
            return {
                dirname,
                join: mockFn.pathJoinMock
            };
        });

        // import function to test now, after creating the mocks
        ({ getTriliumDataDir } = await import("./data_dir.js"));
        ({ getPlatformAppDataDir } = await import("./data_dir.js"));
        ({ getDataDirs } = await import("./data_dir.js"));
        ({ parseMountInfo } = await import("./data_dir.js"));
    });

    // helper to reset call counts
    const resetAllMocks = () => {
        Object.values(mockFn).forEach((mockedFn) => {
            mockedFn.mockReset();
        });
    };

    type ProcessWithIds = NodeJS.Process & { getuid?: () => number; getgid?: () => number };
    const proc = process as ProcessWithIds;
    const originalIds = { getuid: proc.getuid, getgid: proc.getgid };

    // Sets the UID and GID process.getuid()/getgid() report, or removes both as on Windows (null).
    const stubUser = (id: number | null) => {
        if (id === null) {
            delete proc.getuid;
            delete proc.getgid;
        } else {
            proc.getuid = () => id;
            proc.getgid = () => id;
        }
    };

    const restoreUser = () => {
        if (originalIds.getuid && originalIds.getgid) {
            proc.getuid = originalIds.getuid;
            proc.getgid = originalIds.getgid;
        } else {
            stubUser(null);
        }
    };

    // Runs `run` with process.exit stubbed and returns what was printed before exiting.
    const runUntilExit = (run: () => unknown) => {
        const exit = vi.spyOn(process, "exit").mockImplementation(() => {
            throw new Error("process.exit");
        });
        expect(run).toThrow("process.exit");
        expect(exit).toHaveBeenCalledWith(1);
        expect(console.error).toHaveBeenCalledTimes(1);
        return String(vi.mocked(console.error).mock.calls[0][0]);
    };

    // helper to set mocked Platform
    const setMockPlatform = (osPlatform: string, homedir: string, pathJoin: string) => {
        mockFn.osPlatformMock.mockImplementation(() => osPlatform);
        mockFn.osHomedirMock.mockImplementation(() => homedir);
        mockFn.pathJoinMock.mockImplementation(() => pathJoin);
    };

    describe("#getPlatformAppDataDir()", () => {
        type TestCaseGetPlatformAppDataDir = [description: string, fnValue: Parameters<typeof getPlatformAppDataDir>, expectedValue: string | null, osHomedirMockValue: string | null];

        const testCases: TestCaseGetPlatformAppDataDir[] = [
            [ "w/ unsupported OS it should return 'null'", [ "aix", undefined ], null, null ],

            [ "w/ win32 and no APPDATA set it should return 'null'", [ "win32", undefined ], null, null ],

            [ "w/ win32 and set APPDATA it should return set 'APPDATA'", [ "win32", "AppData" ], "AppData", null ],

            [ "w/ linux it should return '~/.local/share'", [ "linux", undefined ], "/home/mock/.local/share", "/home/mock" ],

            [ "w/ linux and wrongly set APPDATA it should ignore APPDATA and return '~/.local/share'", [ "linux", "FakeAppData" ], "/home/mock/.local/share", "/home/mock" ],

            [ "w/ darwin it should return '~/Library/Application Support'", [ "darwin", undefined ], "/Users/mock/Library/Application Support", "/Users/mock" ]
        ];

        beforeEach(() => {
            // make sure OS does not set its own process.env.APPDATA, so that we can use our own supplied value
            delete process.env.APPDATA;
        });

        testCases.forEach((testCase) => {
            const [ testDescription, fnValues, expected, osHomedirMockValue ] = testCase;
            return it(testDescription, () => {
                mockFn.osHomedirMock.mockReturnValue(osHomedirMockValue);
                const actual = getPlatformAppDataDir(...fnValues);
                expect(actual).toEqual(expected);
            });
        });
    });

    describe("#getTriliumDataDir", async () => {
        beforeEach(() => {
            // make sure these are not set
            delete process.env.TRILIUM_DATA_DIR;
            delete process.env.APPDATA;

            resetAllMocks();
        });

        /**
         * case A – process.env.TRILIUM_DATA_DIR is set
         * case B – process.env.TRILIUM_DATA_DIR is not set and Trilium folder is existing in platform
         * case C – process.env.TRILIUM_DATA_DIR is not set and Trilium folder is not existing in platform's home dir
         * case D – fallback to creating Trilium folder in home dir
         */

        describe("case A", () => {
            it("when folder exists – it should return the path, handling EEXIST gracefully", async () => {
                const mockTriliumDataPath = "/home/mock/trilium-data-ENV-A1";
                process.env.TRILIUM_DATA_DIR = mockTriliumDataPath;

                // mkdirSync throws EEXIST when folder already exists (EAFP pattern)
                const eexistError = new Error("EEXIST: file already exists") as NodeJS.ErrnoException;
                eexistError.code = "EEXIST";
                mockFn.mkdirSyncMock.mockImplementation(() => { throw eexistError; });

                // statSync confirms it's a directory
                mockFn.statSyncMock.mockImplementation(() => ({ isDirectory: () => true }));

                const result = getTriliumDataDir("trilium-data");

                // createDirIfNotExisting tries mkdirSync first (EAFP), then statSync to verify it's a directory
                expect(mockFn.mkdirSyncMock).toHaveBeenCalledTimes(1);
                expect(mockFn.statSyncMock).toHaveBeenCalledTimes(1);
                expect(result).toEqual(process.env.TRILIUM_DATA_DIR);
            });

            it("when folder does not exist – it should create the folder and return the path", async () => {
                const mockTriliumDataPath = "/home/mock/trilium-data-ENV-A2";
                process.env.TRILIUM_DATA_DIR = mockTriliumDataPath;

                // mkdirSync succeeds when folder doesn't exist
                mockFn.mkdirSyncMock.mockImplementation(() => undefined);

                const result = getTriliumDataDir("trilium-data");

                // createDirIfNotExisting calls mkdirSync which succeeds
                expect(mockFn.mkdirSyncMock).toHaveBeenCalledTimes(1);
                expect(result).toEqual(process.env.TRILIUM_DATA_DIR);
            });
        });

        describe("case B", () => {
            it("it should check if folder exists and return it", async () => {
                const homedir = "/home/mock";
                const dataDirName = "trilium-data";
                const mockTriliumDataPath = `${homedir}/${dataDirName}`;

                mockFn.pathJoinMock.mockImplementation(() => mockTriliumDataPath);

                // set fs.existsSync to true, i.e. the folder does exist
                mockFn.existsSyncMock.mockImplementation(() => true);

                const result = getTriliumDataDir(dataDirName);

                expect(mockFn.existsSyncMock).toHaveBeenCalledTimes(1);
                expect(result).toEqual(mockTriliumDataPath);
            });
        });

        describe("case C", () => {
            it("w/ Platform 'Linux', an existing App Data Folder (~/.local/share) but non-existing Trilium dir (~/.local/share/trilium-data) – it should attempt to create the dir", async () => {
                const homedir = "/home/mock";
                const dataDirName = "trilium-data";
                const mockPlatformDataPath = `${homedir}/.local/share/${dataDirName}`;

                // mock set: os.platform, os.homedir and pathJoin return values
                setMockPlatform("linux", homedir, mockPlatformDataPath);

                // use Generator to precisely control order of fs.existSync return values
                const existsSyncMockGen = (function* () {
                    // 1) fs.existSync -> case B -> checking if folder exists in home dir
                    yield false;
                    // 2) fs.existSync -> case C -> checking if default OS PlatformAppDataDir exists
                    yield true;
                })();

                mockFn.existsSyncMock.mockImplementation(() => existsSyncMockGen.next().value);
                // mkdirSync succeeds (folder doesn't exist)
                mockFn.mkdirSyncMock.mockImplementation(() => undefined);

                const result = getTriliumDataDir(dataDirName);

                expect(mockFn.existsSyncMock).toHaveBeenCalledTimes(2);
                expect(mockFn.mkdirSyncMock).toHaveBeenCalledTimes(1);
                expect(result).toEqual(mockPlatformDataPath);
            });

            it("w/ Platform Linux, an existing App Data Folder (~/.local/share) AND an existing Trilium Data dir – it should return path to the dir", async () => {
                const homedir = "/home/mock";
                const dataDirName = "trilium-data";
                const mockPlatformDataPath = `${homedir}/.local/share/${dataDirName}`;

                // mock set: os.platform, os.homedir and pathJoin return values
                setMockPlatform("linux", homedir, mockPlatformDataPath);

                // use Generator to precisely control order of fs.existSync return values
                const existsSyncMockGen = (function* () {
                    // 1) fs.existSync -> case B -> checking if folder exists in home dir
                    yield false;
                    // 2) fs.existSync -> case C -> checking if default OS PlatformAppDataDir exists
                    yield true;
                })();

                mockFn.existsSyncMock.mockImplementation(() => existsSyncMockGen.next().value);

                // mkdirSync throws EEXIST (folder already exists), statSync confirms it's a directory
                const eexistError = new Error("EEXIST: file already exists") as NodeJS.ErrnoException;
                eexistError.code = "EEXIST";
                mockFn.mkdirSyncMock.mockImplementation(() => { throw eexistError; });
                mockFn.statSyncMock.mockImplementation(() => ({ isDirectory: () => true }));

                const result = getTriliumDataDir(dataDirName);

                expect(result).toEqual(mockPlatformDataPath);
                expect(mockFn.existsSyncMock).toHaveBeenCalledTimes(2);
                expect(mockFn.mkdirSyncMock).toHaveBeenCalledTimes(1);
                expect(mockFn.statSyncMock).toHaveBeenCalledTimes(1);
            });

            it("w/ Platform 'win32' and set process.env.APPDATA behaviour", async () => {
                const homedir = "C:\\Users\\mock";
                const dataDirName = "trilium-data";
                const appDataDir = `${homedir}\\AppData\\Roaming`;
                const mockPlatformDataPath = `${appDataDir}\\${dataDirName}`;
                process.env.APPDATA = `${appDataDir}`;

                // mock set: os.platform, os.homedir and pathJoin return values
                setMockPlatform("win32", homedir, mockPlatformDataPath);

                // use Generator to precisely control order of fs.existSync return values
                const existsSyncMockGen = (function* () {
                    // 1) fs.existSync -> case B -> checking if folder exists in home dir
                    yield false;
                    // 2) fs.existSync -> case C -> checking if default OS PlatformAppDataDir exists
                    yield true;
                })();

                mockFn.existsSyncMock.mockImplementation(() => existsSyncMockGen.next().value);
                // mkdirSync succeeds (folder doesn't exist)
                mockFn.mkdirSyncMock.mockImplementation(() => undefined);

                const result = getTriliumDataDir(dataDirName);

                expect(result).toEqual(mockPlatformDataPath);
                expect(mockFn.existsSyncMock).toHaveBeenCalledTimes(2);
                expect(mockFn.mkdirSyncMock).toHaveBeenCalledTimes(1);
            });
        });

        describe("case D", () => {
            it("w/ unknown PlatformAppDataDir it should attempt to create the folder in the homefolder", async () => {
                const homedir = "/home/mock";
                const dataDirName = "trilium-data";
                const mockPlatformDataPath = `${homedir}/${dataDirName}`;

                setMockPlatform("aix", homedir, mockPlatformDataPath);

                // fs.existSync -> case B -> checking if folder exists in home folder
                mockFn.existsSyncMock.mockImplementation(() => false);
                // mkdirSync succeeds (folder doesn't exist)
                mockFn.mkdirSyncMock.mockImplementation(() => undefined);

                const result = getTriliumDataDir(dataDirName);

                expect(result).toEqual(mockPlatformDataPath);
                expect(mockFn.existsSyncMock).toHaveBeenCalledTimes(1);
                expect(mockFn.mkdirSyncMock).toHaveBeenCalledTimes(1);
            });
        });
    });

    describe("#getDataDirs()", () => {
        const envKeys: Omit<keyof ReturnType<typeof getDataDirs>, "TRILIUM_DATA_DIR">[] = [ "DOCUMENT_PATH", "BACKUP_DIR", "LOG_DIR", "ANONYMIZED_DB_DIR", "CONFIG_INI_PATH", "TMP_DIR", "OCR_CACHE_DIR", "RESOURCES_DIR" ];

        const setMockedEnv = (prefix: string | null) => {
            envKeys.forEach((key) => {
                if (prefix) {
                    process.env[`TRILIUM_${key}`] = `${prefix}_${key}`;
                } else {
                    delete process.env[`TRILIUM_${key}`];
                }
            });
        };

        it("w/ process.env values present, it should return an object using values from process.env", () => {
            // set mocked values
            const mockValuePrefix = "MOCK";
            setMockedEnv(mockValuePrefix);

            // get result
            const result = getDataDirs(`${mockValuePrefix}_TRILIUM_DATA_DIR`);

            for (const key in result) {
                expect(result[key as keyof typeof result]).toEqual(`${mockValuePrefix}_${key}`);
            }
        });

        it("w/ NO process.env values present, it should return an object using supplied TRILIUM_DATA_DIR as base", () => {
            // make sure values are undefined
            setMockedEnv(null);

            // mock pathJoin implementation to just return mockDataDir
            const mockDataDir = "/home/test/MOCK_TRILIUM_DATA_DIR";
            mockFn.pathJoinMock.mockImplementation(() => mockDataDir);

            const result = getDataDirs(mockDataDir);

            for (const key in result) {
                expect(result[key as keyof typeof result].startsWith(mockDataDir)).toBeTruthy();
            }

            mockFn.pathJoinMock.mockReset();
        });

        it("should ignore attempts to change a property on the returned object", () => {
            // make sure values are undefined
            setMockedEnv(null);

            const mockDataDirBase = "/home/test/MOCK_TRILIUM_DATA_DIR";
            const result = getDataDirs(mockDataDirBase);

            // as per MDN: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Object/freeze#description
            // Any attempt to change a frozen object will, either silently be ignored or
            // throw a TypeError exception (most commonly, but not exclusively, when in strict mode).
            // so be safe and check for both, even though it looks weird

            const getChangeAttemptResult = () => {
                try {
                    //@ts-expect-error - attempt to change value of readonly property
                    result.BACKUP_DIR = "attempt to change";
                    return result.BACKUP_DIR;
                } catch (error) {
                    return error;
                }
            };

            const changeAttemptResult = getChangeAttemptResult();

            if (typeof changeAttemptResult === "string") {
                // if it didn't throw above: assert that it did not change the value of it or any other keys of the object
                for (const key in result) {
                    expect(result[key as keyof typeof result].startsWith(mockDataDirBase)).toBeTruthy();
                }
            } else {
                expect(changeAttemptResult).toBeInstanceOf(TypeError);
            }
        });

        describe("w/ existing entries", () => {
            const W_OK = 2;
            const blockWrites = (...paths: string[]) => {
                mockFn.accessSyncMock.mockImplementation((path: string, mode: number) => {
                    if (paths.includes(path) && (mode & W_OK)) {
                        throw new Error("EACCES");
                    }
                });
            };

            beforeEach(() => {
                resetAllMocks();
                setMockedEnv(null);
                mockFn.pathJoinMock.mockImplementation((...parts: string[]) => parts.join("/"));
                // Every entry exists, but no container marker does.
                mockFn.existsSyncMock.mockImplementation((path: string) => ![ "/.dockerenv", "/run/.containerenv" ].includes(path));
                mockFn.statSyncMock.mockImplementation((path: string) => ({
                    uid: 1000,
                    gid: 1000,
                    mode: path === "/data/log" ? 0o40700 : 0o100644,
                    isFile: () => path !== "/data/log"
                }));
                vi.spyOn(console, "error").mockImplementation(() => {});
                stubUser(1234);
            });

            afterEach(() => {
                restoreUser();
                vi.restoreAllMocks();
                resetAllMocks();
            });

            it("that the user can use – returns the paths", () => {
                expect(getDataDirs("/data").DOCUMENT_PATH).toBe("/data/document.db");
                expect(mockFn.accessSyncMock).toHaveBeenCalledWith("/data/document.db", expect.any(Number));
                expect(console.error).not.toHaveBeenCalled();
            });

            it("that the user cannot write – lists them with the chown that fixes them and exits", () => {
                blockWrites("/data/document.db", "/data/log", "/data/config.ini");

                const message = runUntilExit(() => getDataDirs("/data"));
                expect(message).toContain("Trilium cannot start because it cannot use some of the files in its data directory, /data.");
                expect(message).toContain([
                    "Trilium runs as UID:GID 1234:1234, but:",
                    "  - document.db is owned by UID:GID 1000:1000 with permissions 644",
                    "  - log is owned by UID:GID 1000:1000 with permissions 700",
                    ""
                ].join("\n"));
                expect(message).toContain("  sudo chown -R 1234:1234 /data");
                expect(message).toContain("In Docker, the paths above are inside the container.");
                // config.ini is only read, so a denied write must not flag it.
                expect(message).not.toContain("config.ini");
            });

            it("on Windows – says which files are read-only, without UIDs or a chown", () => {
                stubUser(null);
                blockWrites("/data/document.db");
                mockFn.statSyncMock.mockImplementation(() => ({ uid: 0, gid: 0, mode: 0o100444, isFile: () => true }));

                const message = runUntilExit(() => getDataDirs("/data"));
                expect(message).toContain("The user running Trilium cannot use them:\n  - document.db is read-only\n");
                expect(message).toContain("give the user running Trilium full control of the data directory");
                expect(message).not.toContain("UID:GID");
                expect(message).not.toContain("sudo");
            });

            it("on Windows – says a writable file or a directory cannot be accessed", () => {
                stubUser(null);
                blockWrites("/data/document.db", "/data/log");

                const message = runUntilExit(() => getDataDirs("/data"));
                expect(message).toContain("  - document.db cannot be accessed\n  - log cannot be accessed\n");
            });

            it("names entries outside the data directory by their full path", () => {
                mockFn.pathJoinMock.mockImplementation((...parts: string[]) => parts.join("\\"));
                process.env.TRILIUM_DOCUMENT_PATH = "/elsewhere/document.db";
                process.env.TRILIUM_LOG_DIR = "/data2/log";
                blockWrites("/elsewhere/document.db", "/data2/log", "/data\\backup");

                try {
                    const message = runUntilExit(() => getDataDirs("/data"));
                    expect(message).toContain([
                        "  - /elsewhere/document.db is owned by UID:GID 1000:1000 with permissions 644",
                        "  - /data2/log is owned by UID:GID 1000:1000 with permissions 644",
                        "  - backup is owned by UID:GID 1000:1000 with permissions 644",
                        ""
                    ].join("\n"));
                } finally {
                    setMockedEnv(null);
                }
            });
        });
    });

    describe("#parseMountInfo()", () => {
        it("reads mount points and filesystem types, decoding escapes and skipping lines it cannot read", () => {
            expect(parseMountInfo([
                "22 1 0:21 / / rw,relatime - overlay overlay rw",
                "23 22 8:1 /vol /home/node/trilium\\040data rw shared:1 master:2 - ext4 /dev/sda1 rw",
                "24 22 0:22 / /tmp rw - tmpfs tmpfs rw",
                "25 22 0:23 / /no-separator rw",
                "26 22",
                ""
            ].join("\n"))).toEqual([
                { point: "/", fsType: "overlay" },
                { point: "/home/node/trilium data", fsType: "ext4" },
                { point: "/tmp", fsType: "tmpfs" }
            ]);
        });
    });

    describe("#getDataDirs() in a container", () => {
        const dataDir = "/home/node/trilium-data";
        const oldDir = "/home/node/.local/share/trilium-data";
        const stubFiles = (...existing: string[]) => {
            mockFn.existsSyncMock.mockImplementation((path: string) => existing.includes(path));
        };
        // Each mount is a mount point on ext4, or [ mount point, filesystem type ]; "/" is the overlay.
        const stubMounts = (...mounts: (string | [ string, string ])[]) => {
            const lines = [ [ "/", "overlay" ], ...mounts.map((mount) => typeof mount === "string" ? [ mount, "ext4" ] : mount) ]
                .map(([ point, fsType ], index) => `${index + 20} 1 0:${index} / ${point} rw - ${fsType} src rw`);
            mockFn.readFileSyncMock.mockReturnValue(lines.join("\n"));
        };
        // Without /proc/self/mountinfo: device 1 is the root filesystem, and a path listed here is on another.
        const stubDevices = (...onVolume: string[]) => {
            mockFn.statSyncMock.mockImplementation((path: string) => ({ dev: onVolume.includes(path) ? 2 : 1 }));
        };
        const warnings = () => vi.mocked(console.warn).mock.calls.map(([ message ]) => String(message));
        const exitMessage = (run: () => unknown) => {
            vi.mocked(console.error).mockClear();
            return runUntilExit(run);
        };

        beforeEach(() => {
            resetAllMocks();
            delete process.env.KUBERNETES_SERVICE_HOST;
            delete process.env.TRILIUM_DOCUMENT_PATH;
            mockFn.osPlatformMock.mockReturnValue("linux");
            mockFn.osHomedirMock.mockReturnValue("/home/node");
            mockFn.pathJoinMock.mockImplementation((...parts: string[]) => parts.join("/"));
            stubDevices();
            vi.spyOn(console, "error").mockImplementation(() => {});
            vi.spyOn(console, "warn").mockImplementation(() => {});
        });

        afterEach(() => {
            delete process.env.KUBERNETES_SERVICE_HOST;
            delete process.env.TRILIUM_DOCUMENT_PATH;
            vi.restoreAllMocks();
            resetAllMocks();
        });

        it("w/ the document only on the old path – names both paths, the fix and the notes at risk, and exits", () => {
            stubMounts(oldDir);
            stubFiles("/.dockerenv", `${oldDir}/document.db`);

            const message = exitMessage(() => getDataDirs(dataDir));
            expect(message).toContain("!!! TRILIUM DID NOT START: YOUR NOTES ARE IN ANOTHER FOLDER");
            expect(message).toContain(`Trilium keeps your notes in this folder, but there are none in it:\n  ${dataDir}\n`
                + `There are notes in this folder instead:\n  ${oldDir}\n`
                + "Trilium stopped so that it does not start you over with no notes.");
            expect(message).toContain(`  - Mount your volume at the folder Trilium uses:\n      -v /path/on/host:${dataDir}\n`
                + `  - Or tell Trilium to use the folder your notes are in:\n      -e TRILIUM_DATA_DIR=${oldDir}`);
            expect(message).toContain("Why this happened: Trilium v0.105 and older also used this folder.");
            expect(message).toContain(`  docker stop <old container>\n  docker cp <old container>:${dataDir} ./trilium-data-recent`);
            expect(message).toContain(`move every file out of\n  ${oldDir}\nMove them all together: document.db-wal`);
            expect(message).not.toContain("move document.db");
        });

        it("w/ the document on a volume at any other path – exits without the old path's history", () => {
            stubMounts("/data");
            stubFiles("/.dockerenv", "/data/document.db");
            const atData = exitMessage(() => getDataDirs(dataDir));
            expect(atData).toContain(`there are none in it:\n  ${dataDir}\nThere are notes in this folder instead:\n  /data\n`);
            expect(atData).toContain("      -e TRILIUM_DATA_DIR=/data");
            expect(atData).not.toContain("v0.105");

            // A volume holding a data directory, while TRILIUM_DOCUMENT_PATH points elsewhere.
            process.env.TRILIUM_DOCUMENT_PATH = "/notes/document.db";
            stubMounts("/srv");
            stubFiles("/.dockerenv", "/srv/trilium-data/document.db");
            const withDocumentPath = exitMessage(() => getDataDirs(dataDir));
            expect(withDocumentPath).toContain("there are none in it:\n  /notes\nThere are notes in this folder instead:\n  /srv/trilium-data\n");
            expect(withDocumentPath).toContain("      -v /path/on/host:/notes");
            expect(withDocumentPath).toContain("      -e TRILIUM_DOCUMENT_PATH=/srv/trilium-data/document.db");
        });

        it("prefers a document on another mount to one on the same mount", () => {
            // A volume at /home/node holds ~/trilium-data, and another volume at the old path holds notes.
            stubMounts("/home/node", oldDir);
            stubFiles("/.dockerenv", `${dataDir}/document.db`, `${oldDir}/document.db`);

            const message = exitMessage(() => getDataDirs("/home/node/second-instance"));
            expect(message).toContain(`there are none in it:\n  /home/node/second-instance\nThere are notes in this folder instead:\n  ${oldDir}\n`);
        });

        it("in Kubernetes, which creates no marker file – exits the same way", () => {
            stubMounts(oldDir);
            stubFiles(`${oldDir}/document.db`);
            process.env.KUBERNETES_SERVICE_HOST = "10.0.0.1";

            expect(exitMessage(() => getDataDirs(dataDir))).toContain("TRILIUM DID NOT START");
        });

        it("w/ the document off every volume – warns, naming what to mount", () => {
            // Both documents, the volume on the old path.
            stubMounts(oldDir);
            stubFiles("/.dockerenv", oldDir, `${oldDir}/document.db`, `${dataDir}/document.db`);
            expect(getDataDirs(dataDir).DOCUMENT_PATH).toBe(`${dataDir}/document.db`);
            // A fresh install with the volume on the old path.
            stubFiles("/.dockerenv", oldDir);
            getDataDirs(dataDir);
            // A fresh install with no volume at all.
            stubMounts();
            stubFiles("/.dockerenv");
            getDataDirs(dataDir);

            expect(warnings()).toHaveLength(3);
            const [ bothDocuments, oldPath, noVolume ] = warnings();
            for (const message of warnings()) {
                expect(message).toContain("!!! WARNING: YOUR NOTES WILL BE DELETED WHEN THIS CONTAINER IS REPLACED");
                expect(message).toContain(`Your notes are in this folder:\n  ${dataDir}\nIt is inside the container, not on a volume.`);
                expect(message).toContain("  1. Stop the container. Do not remove it.\n       docker stop <this container>\n"
                    + `  2. Copy your notes out of it:\n       docker cp <this container>:${dataDir} ./trilium-data-recent`);
            }
            expect(bothDocuments).toContain(`Your volume has a different, older set of notes, which Trilium is not using:\n  ${oldDir}\n`);
            expect(bothDocuments).toContain(`Trilium opens the older notes:\n       -v /path/on/host:${dataDir}\n`
                + "     The copy from step 2 is a separate set: the notes you wrote since. Keep it.");
            expect(oldPath).toContain(`You mounted a volume here, but Trilium does not use it:\n  ${oldDir}\n`);
            expect(noVolume).toContain("No volume is mounted there.\n\nTo keep your notes:");
            expect(noVolume).toContain(`mount it at the folder Trilium uses:\n       -v /path/on/host:${dataDir}`);
            expect(console.error).not.toHaveBeenCalled();
        });

        it("w/ the document on tmpfs – warns that it is lost when the container stops, and to back it up before that", () => {
            stubMounts([ dataDir, "tmpfs" ]);
            stubFiles("/.dockerenv", `${dataDir}/document.db`);
            getDataDirs(dataDir);
            // A tmpfs mounted over a volume at the same point hides it.
            stubMounts(dataDir, [ dataDir, "tmpfs" ]);
            getDataDirs(dataDir);
            // A tmpfs above the data directory.
            stubMounts([ "/home/node", "tmpfs" ]);
            getDataDirs(dataDir);

            expect(warnings()[2]).toContain("It is on a tmpfs mount at /home/node, which keeps files in memory only.");
            const [ message ] = warnings();
            expect(message).toContain("!!! WARNING: YOUR NOTES WILL BE DELETED WHEN THIS CONTAINER STOPS");
            expect(message).toContain(`Your notes are in this folder:\n  ${dataDir}\nIt is a tmpfs mount, which keeps files in memory only.`);
            expect(message).toContain([
                "  1. In Trilium, open Options > Backup and click \"Backup now\".",
                "  2. Copy the backup out of the container (docker cp cannot read a tmpfs mount):",
                `       docker exec <this container> tar -C ${dataDir}/backup -cf - . > trilium-backup.tar`,
                "  3. Unpack trilium-backup.tar. It holds a .db or a .tnbackup file.",
                "  4. Replace the tmpfs mount with an empty volume:",
                `       -v /path/on/host:${dataDir}`,
                "  5. Start Trilium. On the setup screen, choose \"Restore from backup\" and pick that file."
            ].join("\n"));
            expect(message).not.toContain("docker stop");
            expect(message).not.toContain("No volume is mounted");
        });

        it("w/ document.db mounted as a file – warns that the WAL and the rest of its directory are not on the volume", () => {
            stubMounts(`${dataDir}/document.db`);
            stubFiles("/.dockerenv", `${dataDir}/document.db`);
            getDataDirs(dataDir);

            expect(warnings()).toHaveLength(1);
            const [ message ] = warnings();
            expect(message).toContain("!!! WARNING: SOME OF YOUR CHANGES ARE NOT SAVED ON YOUR VOLUME");
            expect(message).toContain(`Only this file is mounted from your volume:\n  ${dataDir}/document.db\n`);
            expect(message).toContain(`mount the whole folder instead of the file, with document.db in it:\n  -v /path/on/host:${dataDir}`);
        });

        it("w/ TRILIUM_DOCUMENT_PATH – judges and copies the directory that holds the document", () => {
            process.env.TRILIUM_DOCUMENT_PATH = "/notes/document.db";
            stubFiles("/.dockerenv", "/notes/document.db");
            // The data directory is on a volume, the document is not.
            stubMounts(dataDir);
            getDataDirs(dataDir);
            // The document is on a volume, the data directory is not.
            stubMounts("/notes");
            getDataDirs(dataDir);

            expect(warnings()).toHaveLength(1);
            const [ message ] = warnings();
            expect(message).toContain("Your notes are in this folder:\n  /notes\nIt is inside the container, not on a volume.");
            expect(message).toContain("       docker cp <this container>:/notes ./trilium-data-recent");
            expect(message).toContain("       -v /path/on/host:/notes");
        });

        it("starts quietly when the document is on a volume, or another document is on the same mount", () => {
            // The documented mount, with the old path also mounted and holding a document.
            stubMounts(dataDir, oldDir);
            stubFiles("/.dockerenv", oldDir, `${oldDir}/document.db`, `${dataDir}/document.db`);
            getDataDirs(dataDir);
            // A volume at /home/node, which holds both data directories, on a fresh data directory.
            stubMounts("/home/node");
            stubFiles("/.dockerenv", `${oldDir}/document.db`);
            getDataDirs(dataDir);
            // TRILIUM_DATA_DIR=/data with a volume there, as Kubernetes charts set it, and a read-only root.
            stubMounts("/data", [ "/tmp", "tmpfs" ], "/etc/hosts");
            stubFiles("/.dockerenv", "/home/node/trilium-data");
            getDataDirs("/data");
            // A second instance in toolbox, whose home directory is one bind mount.
            stubMounts("/home/node");
            stubFiles("/run/.containerenv", `${oldDir}/document.db`);
            getDataDirs("/home/node/second-instance");
            // A volume from the root's own filesystem, as Docker's vfs storage driver mounts it.
            stubMounts(dataDir);
            stubFiles("/.dockerenv");
            getDataDirs(dataDir);
            // A data directory that is a symlink onto a volume.
            mockFn.realpathSyncMock.mockImplementation((path: string) => path.replace(dataDir, "/data/trilium"));
            stubMounts("/data");
            getDataDirs(dataDir);

            expect(console.warn).not.toHaveBeenCalled();
            expect(console.error).not.toHaveBeenCalled();
        });

        it("starts quietly when the mounts cannot be told, on a fresh install, or outside a container", () => {
            // No /proc/self/mountinfo, and the data directory on another device.
            stubFiles("/.dockerenv", `${oldDir}/document.db`, `${dataDir}/document.db`);
            stubDevices(dataDir);
            getDataDirs(dataDir);
            // Neither /proc/self/mountinfo nor the root can be inspected.
            mockFn.statSyncMock.mockImplementation((path: string) => {
                if (path === "/") {
                    throw new Error("EACCES");
                }
                return { dev: 1 };
            });
            getDataDirs(dataDir);
            // Nothing can be inspected.
            mockFn.statSyncMock.mockImplementation(() => {
                throw new Error("EACCES");
            });
            getDataDirs(dataDir);
            // A mount table without the root, and paths that cannot be resolved.
            mockFn.readFileSyncMock.mockReturnValue("");
            mockFn.realpathSyncMock.mockImplementation(() => {
                throw new Error("ENOENT");
            });
            getDataDirs(dataDir);
            // A platform without an app data directory, which leaves only ~/trilium-data to check.
            mockFn.osPlatformMock.mockReturnValue("aix");
            stubMounts(dataDir);
            getDataDirs(dataDir);
            // Outside a container, with nothing on a volume and a document elsewhere.
            mockFn.osPlatformMock.mockReturnValue("linux");
            stubMounts();
            stubFiles(`${oldDir}/document.db`);
            getDataDirs("/srv/second-instance");

            expect(console.warn).not.toHaveBeenCalled();
            expect(console.error).not.toHaveBeenCalled();
        });
    });

    describe("createDirIfNotExisting error handling (via getTriliumDataDir case A)", () => {
        beforeEach(() => {
            resetAllMocks();
            process.env.TRILIUM_DATA_DIR = "/home/mock/trilium-data-ERR";
            vi.spyOn(console, "error").mockImplementation(() => {});
            stubUser(1000);
        });

        afterEach(() => {
            delete process.env.TRILIUM_DATA_DIR;
            restoreUser();
            vi.restoreAllMocks();
        });

        const mkdirThrows = (code: string) => {
            const err = new Error(code) as NodeJS.ErrnoException;
            err.code = code;
            mockFn.mkdirSyncMock.mockImplementation(() => { throw err; });
            return err;
        };

        const ownedByRoot = () => ({ uid: 0, gid: 0, mode: 0o40755, isFile: () => false });

        it("EACCES creating the data directory – suggests creating it for the user and exits", () => {
            mkdirThrows("EACCES");
            mockFn.statSyncMock.mockImplementation(ownedByRoot);

            const message = runUntilExit(() => getTriliumDataDir("trilium-data"));
            expect(message).toContain("Trilium cannot start because it cannot create /home/mock/trilium-data-ERR.");
            expect(message).toContain("Trilium runs as UID:GID 1000:1000, which cannot write to /home/mock: it is owned by UID:GID 0:0 with permissions 755.");
            expect(message).toContain("  sudo mkdir -p /home/mock/trilium-data-ERR && sudo chown 1000:1000 /home/mock/trilium-data-ERR");
            expect(message).toContain("Or set TRILIUM_DATA_DIR to a directory that user owns.");
            expect(message).toContain("In Docker, the paths above are inside the container.");
            expect(message).not.toContain("chown -R");
        });

        it("EACCES creating a directory inside the data directory – suggests a chown of the data directory and exits", () => {
            delete process.env.TRILIUM_TMP_DIR;
            mockFn.pathJoinMock.mockImplementation((...parts: string[]) => parts.join("/"));
            mkdirThrows("EACCES");
            mockFn.statSyncMock.mockImplementation(ownedByRoot);

            const message = runUntilExit(() => getDataDirs("/data"));
            expect(message).toContain("Trilium cannot start because it cannot create /data/tmp.");
            expect(message).toContain("Trilium runs as UID:GID 1000:1000, which cannot write to its data directory, /data: it is owned by UID:GID 0:0 with permissions 755.");
            expect(message).toContain("  sudo chown -R 1000:1000 /data");
            expect(message).not.toContain("mkdir");
        });

        it("EACCES when the data directory itself cannot be entered – suggests a chown of it and exits", () => {
            stubUser(1234);
            delete process.env.TRILIUM_TMP_DIR;
            mockFn.pathJoinMock.mockImplementation((...parts: string[]) => parts.join("/"));
            mkdirThrows("EACCES");
            mockFn.accessSyncMock.mockImplementation((path: string) => {
                if (path === "/data") {
                    throw new Error("EACCES");
                }
            });
            mockFn.statSyncMock.mockImplementation(() => ({ uid: 1000, gid: 1000, mode: 0o40700, isFile: () => false }));

            const message = runUntilExit(() => getDataDirs("/data"));
            expect(message).toContain("Trilium cannot start because it cannot create /data/tmp.");
            expect(message).toContain("Trilium runs as UID:GID 1234:1234, which cannot use its data directory, /data: it is owned by UID:GID 1000:1000 with permissions 700.");
            expect(message).toContain("  sudo chown -R 1234:1234 /data");
            expect(message).not.toContain("chmod");
        });

        it("EACCES – names the ancestor that cannot be entered and exits", () => {
            stubUser(1234);
            mkdirThrows("EACCES");
            mockFn.accessSyncMock.mockImplementation((path: string) => {
                if (path === "/home/mock") {
                    throw new Error("EACCES");
                }
            });
            mockFn.statSyncMock.mockImplementation(() => ({ uid: 1000, gid: 1000, mode: 0o40700, isFile: () => false }));

            const message = runUntilExit(() => getTriliumDataDir("trilium-data"));
            expect(message).toContain("Trilium cannot start because it cannot reach /home/mock/trilium-data-ERR.");
            expect(message).toContain("Trilium runs as UID:GID 1234:1234, which cannot enter /home/mock: it is owned by UID:GID 1000:1000 with permissions 700.");
            expect(message).toContain("  sudo chmod o+x /home/mock");
            expect(mockFn.statSyncMock).toHaveBeenCalledWith("/home/mock");
        });

        it("EACCES creating a directory configured outside the data directory – suggests creating it, without TRILIUM_DATA_DIR", () => {
            process.env.TRILIUM_TMP_DIR = "/elsewhere/tmp";
            mkdirThrows("EACCES");
            mockFn.statSyncMock.mockImplementation(ownedByRoot);

            try {
                const message = runUntilExit(() => getDataDirs("/data"));
                expect(message).toContain("Trilium cannot start because it cannot create /elsewhere/tmp.");
                expect(message).toContain("which cannot write to /elsewhere: it is owned by UID:GID 0:0 with permissions 755.");
                expect(message).toContain("  sudo mkdir -p /elsewhere/tmp && sudo chown 1000:1000 /elsewhere/tmp");
                expect(message).not.toContain("TRILIUM_DATA_DIR");
            } finally {
                delete process.env.TRILIUM_TMP_DIR;
            }
        });

        it("EACCES on Windows – gives each fix without UIDs or sudo", () => {
            stubUser(null);
            mkdirThrows("EACCES");
            mockFn.statSyncMock.mockImplementation(ownedByRoot);
            const nextMessage = (run: () => unknown) => {
                vi.mocked(console.error).mockClear();
                const message = runUntilExit(run);
                expect(message).not.toContain("UID:GID");
                expect(message).not.toContain("sudo");
                return message;
            };

            const dataDirMessage = nextMessage(() => getTriliumDataDir("trilium-data"));
            expect(dataDirMessage).toContain("The user running Trilium cannot write to /home/mock: it cannot be accessed.");
            expect(dataDirMessage).toContain("To fix this, create the directory and give the user running Trilium full control of it.");

            delete process.env.TRILIUM_TMP_DIR;
            mockFn.pathJoinMock.mockImplementation((...parts: string[]) => parts.join("/"));
            expect(nextMessage(() => getDataDirs("/data")))
                .toContain("To fix this, give the user running Trilium full control of the data directory.");

            mockFn.accessSyncMock.mockImplementation((path: string) => {
                if (path === "/home/mock") {
                    throw new Error("EACCES");
                }
            });
            const ancestorMessage = nextMessage(() => getTriliumDataDir("trilium-data"));
            expect(ancestorMessage).toContain("The user running Trilium cannot enter /home/mock: it cannot be accessed.");
            expect(ancestorMessage).toContain("To fix this, let the user running Trilium enter /home/mock.");
        });

        it("EACCES – reports a parent that cannot be inspected and exits", () => {
            mkdirThrows("EACCES");
            mockFn.statSyncMock.mockImplementation(() => { throw new Error("no access"); });

            expect(runUntilExit(() => getTriliumDataDir("trilium-data")))
                .toContain("which cannot write to /home/mock: it cannot be inspected.");
        });

        it("EACCES under Electron – throws the explanation for the main-process error dialog", () => {
            const err = mkdirThrows("EACCES");
            mockFn.statSyncMock.mockImplementation(ownedByRoot);
            const exit = vi.spyOn(process, "exit");
            Object.defineProperty(process.versions, "electron", { value: "1.0.0", configurable: true });

            try {
                let thrown: unknown;
                try {
                    getTriliumDataDir("trilium-data");
                } catch (e) {
                    thrown = e;
                }
                expect(thrown).toBeInstanceOf(Error);
                const message = (thrown as Error).message;
                expect(message).toContain("Trilium cannot start because it cannot create /home/mock/trilium-data-ERR.");
                expect(message).not.toContain("In Docker");
                expect((thrown as Error).cause).toBe(err);
                expect(exit).not.toHaveBeenCalled();
            } finally {
                delete (process.versions as Record<string, string | undefined>).electron;
            }
        });

        it("EEXIST but target is not a directory – rethrows", () => {
            const err = mkdirThrows("EEXIST");
            mockFn.statSyncMock.mockImplementation(() => ({ isDirectory: () => false }));

            expect(() => getTriliumDataDir("trilium-data")).toThrow(err);
        });

        it("EEXIST but stat throws – rethrows the original error", () => {
            const err = mkdirThrows("EEXIST");
            mockFn.statSyncMock.mockImplementation(() => { throw new Error("cannot stat"); });

            expect(() => getTriliumDataDir("trilium-data")).toThrow(err);
        });

        it("other error codes – rethrows directly", () => {
            const err = mkdirThrows("ENOSPC");

            expect(() => getTriliumDataDir("trilium-data")).toThrow(err);
        });

        it("non-Error throw value – rethrows as-is", () => {
            mockFn.mkdirSyncMock.mockImplementation(() => { throw "weird"; });

            expect(() => getTriliumDataDir("trilium-data")).toThrow("weird");
        });
    });
});
