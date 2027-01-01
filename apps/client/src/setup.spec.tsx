import { LOCAL_NETWORK_BLOCKED_ERROR } from "@triliumnext/commons/src/lib/shared_constants.js";
import { render } from "preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// t() returns the key so assertions are deterministic and not tied to English text.
vi.mock("./services/i18n", () => ({
    t: (key: string) => key,
    initLocale: vi.fn(),
    getCurrentLanguage: () => "en"
}));

// The language screen reads its own `t` off the react-i18next context, which no provider supplies
// here. Mocked to the same key-echo, so it renders rather than throwing on a null context.
vi.mock("react-i18next", () => ({
    useTranslation: () => ({
        t: (key: string) => key,
        i18n: { language: "en", changeLanguage: vi.fn(async () => {}) }
    })
}));

const serverMock = vi.hoisted(() => ({
    // Default implementation serves the module-load-time requests transitively imported
    // modules fire (e.g. keyboard_actions fetches its shortcut list on import) — the
    // per-test routing installed in beforeEach overrides it.
    get: vi.fn(async (url: string): Promise<unknown> => {
        if (url === "keyboard-actions") {
            return [];
        }
        return {};
    }),
    post: vi.fn(async (_url: string, _data?: unknown): Promise<unknown> => ({}))
}));
vi.mock("./services/server", () => ({ default: serverMock }));

const syncNativeWindowWithTheme = vi.hoisted(() => vi.fn());
vi.mock("./services/native_window", () => ({ syncNativeWindowWithTheme }));

import { afterLanguage, getNetworkAddresses, initialState, openedAtRestore, renderState, SyncFailed, SyncFromServer, SyncInProgress } from "./setup";

type Stats = { outstandingPullCount: number; totalPullCount: number | null; initialized: boolean; lastSyncError?: string | null };

let container: HTMLDivElement;
function renderInto(vnode: preact.ComponentChild) {
    container = document.createElement("div");
    document.body.appendChild(container);
    render(vnode, container);
    return container;
}

// Preact flushes effects via requestAnimationFrame (~16ms under fake timers), so
// "flushing" means advancing past that; a poll tick is the hook's 1s interval on top.
const flushEffects = () => vi.advanceTimersByTimeAsync(50);
const nextPoll = () => vi.advanceTimersByTimeAsync(1000);

/** Answers the sync form enough for it to let Finish be pressed. */
function fillSyncForm(root: HTMLElement) {
    const host = root.querySelector<HTMLInputElement>("input:not([type=password])");
    const password = root.querySelector<HTMLInputElement>("input[type=password]");

    for (const [ field, value ] of [ [ host, "https://srv" ], [ password, "pw" ] ] as const) {
        if (!field) continue;
        field.value = value;
        field.dispatchEvent(new Event("input", { bubbles: true }));
    }
}

/** Routes the mocked server.get; `stats` can be swapped between polls. */
let stats: Stats;
function mockRoutes(extra: Record<string, unknown> = {}) {
    serverMock.get.mockImplementation(async (url: string) => {
        if (url === "sync/stats") {
            return stats;
        }
        return extra[url];
    });
}

beforeEach(() => {
    vi.useFakeTimers();
    stats = { outstandingPullCount: 0, totalPullCount: null, initialized: false, lastSyncError: null };
    mockRoutes();
    serverMock.post.mockResolvedValue({});
});

afterEach(() => {
    render(null, container);
    container.remove();
    vi.useRealTimers();
    vi.clearAllMocks();
    delete window.Capacitor;
});

describe("the unlock screen, as the wizard renders it", () => {
    it("puts a real page inside the slide, not an empty one", async () => {
        // Worth asserting rather than assuming: the wizard's pages are absolutely positioned against
        // a container with a fixed height, so a page that renders nothing and a container that has
        // collapsed to nothing look exactly alike — a blank screen with no error to go on.
        const c = renderInto(renderState("unlock", vi.fn()));
        await flushEffects();

        expect(c.querySelector(".page.setup-unlock")).not.toBeNull();
        expect(c.querySelector("input[type=password]")).not.toBeNull();
        // Transparent to layout, so the page it wraps fills the frame rather than sitting in a box
        // of the width setup.css gives every other form.
        expect(c.querySelector("form.setup-unlock-form")).not.toBeNull();
    });
});

describe("the menu, and what each way out of it commits to", () => {
    /** Renders the menu as the wizard does, so the wiring between the two is covered as well. */
    function renderMenu(setState = vi.fn()) {
        renderInto(renderState("firstOptions", setState));
        return setState;
    }

    function card(title: string) {
        return [ ...container.querySelectorAll<HTMLElement>(".setup-option-card") ]
            .find((element) => element.querySelector("h3")?.textContent === title);
    }

    beforeEach(() => {
        window.glob.hasExistingData = undefined;
        vi.stubGlobal("confirm", vi.fn(() => true));
    });

    afterEach(() => {
        window.glob.hasExistingData = undefined;
        vi.unstubAllGlobals();
    });

    it("offers the way back only while there is something to go back to", async () => {
        renderMenu();
        await flushEffects();
        expect(card("setup.keep-existing")).toBeUndefined();

        render(null, container);
        window.glob.hasExistingData = true;
        renderMenu();
        await flushEffects();
        expect(card("setup.keep-existing")).toBeDefined();
    });

    it("leaves the knowledge base alone and reopens it when that way back is taken", async () => {
        window.glob.hasExistingData = true;
        renderMenu();
        await flushEffects();

        card("setup.keep-existing")?.click();
        await flushEffects();

        expect(serverMock.post).toHaveBeenCalledWith("setup/existing/keep");
        expect(serverMock.post).not.toHaveBeenCalledWith("setup/existing/delete");
    });

    it("walks a first run straight to the screen it picked, with nothing to erase", async () => {
        const setState = renderMenu();
        await flushEffects();

        card("setup.new-document")?.click();
        expect(setState).toHaveBeenCalledWith("createNewDocumentOptions");

        card("setup.restore-from-backup")?.click();
        expect(setState).toHaveBeenCalledWith("restoreFromBackup");

        card("setup.sync-from-server")?.click();
        expect(setState).toHaveBeenCalledWith("syncFromServer");

        expect(serverMock.post).not.toHaveBeenCalledWith("setup/existing/delete");
    });

    describe("connecting a desktop app, the one path that erases from here", () => {
        // Every other path erases at the moment it creates a database, server-side. This one waits
        // for another device to push one, and decides it has arrived by seeing a schema appear —
        // which the knowledge base already here would satisfy on its own. So arriving on the screen
        // is what commits, and the erasure happens on the way in.
        it("asks with the browser's own dialog before erasing, then waits for the push", async () => {
            window.glob.hasExistingData = true;
            const setState = renderMenu();
            await flushEffects();

            card("setup.sync-from-desktop")?.click();
            await flushEffects();

            expect(window.confirm).toHaveBeenCalledWith("setup.existing-data-erase-confirm");
            expect(serverMock.post).toHaveBeenCalledWith("setup/existing/delete");
            expect(setState).toHaveBeenCalledWith("syncFromDesktop");
        });

        it("erases nothing and goes nowhere when that dialog is answered no", async () => {
            window.glob.hasExistingData = true;
            vi.stubGlobal("confirm", vi.fn(() => false));
            const setState = renderMenu();
            await flushEffects();

            card("setup.sync-from-desktop")?.click();
            await flushEffects();

            expect(serverMock.post).not.toHaveBeenCalledWith("setup/existing/delete");
            expect(setState).not.toHaveBeenCalled();
        });

        it("asks nothing on a first run, which has nothing to clear out of the way", async () => {
            const setState = renderMenu();
            await flushEffects();

            card("setup.sync-from-desktop")?.click();
            await flushEffects();

            expect(window.confirm).not.toHaveBeenCalled();
            expect(serverMock.post).not.toHaveBeenCalledWith("setup/existing/delete");
            expect(setState).toHaveBeenCalledWith("syncFromDesktop");
        });

        it("stays put and says why when the erasure fails, rather than waiting on a push it cannot take", async () => {
            window.glob.hasExistingData = true;
            serverMock.post.mockImplementation(async (url: string) => {
                if (url === "setup/existing/delete") {
                    throw new Error("the database is in use");
                }
                return {};
            });
            const setState = renderMenu();
            await flushEffects();

            card("setup.sync-from-desktop")?.click();
            await flushEffects();

            expect(container.querySelector(".page-error")?.textContent).toContain("the database is in use");

            // A request that the browser drops rejects with a word, not with an `Error`.
            serverMock.post.mockRejectedValue("rejected by browser");
            card("setup.sync-from-desktop")?.click();
            await flushEffects();
            expect(container.querySelector(".page-error")?.textContent)
                .toContain("rejected by browser");
            expect(setState).not.toHaveBeenCalled();
        });
    });
});

describe("the language step, as the wizard renders it", () => {
    it("leads to the offer of a copy, or past it where there is nothing to copy", async () => {
        // The step it leads to is worked out rather than named, and was a hardcoded state before
        // the language moved in front of the offer — so the wiring is worth asserting, not just
        // the function behind it.
        const setState = vi.fn();
        window.glob.hasExistingData = true;
        renderInto(renderState("selectLanguage", setState));
        await flushEffects();

        container.querySelector<HTMLElement>("footer button")?.click();
        expect(setState).toHaveBeenCalledWith("existingData");

        render(null, container);
        window.glob.hasExistingData = undefined;
        const firstRun = vi.fn();
        renderInto(renderState("selectLanguage", firstRun));
        await flushEffects();

        container.querySelector<HTMLElement>("footer button")?.click();
        expect(firstRun).toHaveBeenCalledWith("firstOptions");
    });
});

describe("creating the knowledge base", () => {
    it("asks for the demo content or not, and finishes when the server is done", async () => {
        renderInto(renderState("createNewDocumentWithDemo", vi.fn()));
        await flushEffects();
        expect(serverMock.post).toHaveBeenCalledWith("setup/new-document", { locale: "en" });

        render(null, container);
        serverMock.post.mockClear();
        renderInto(renderState("createNewDocumentEmpty", vi.fn()));
        await flushEffects();
        expect(serverMock.post).toHaveBeenCalledWith("setup/new-document?skipDemoDb", { locale: "en" });
    });

    it("says what stopped it instead of spinning, and offers a way back", async () => {
        // This screen has nothing to poll and no other way of ending, so a request that comes back
        // with an error would otherwise leave it turning for as long as anyone watched it.
        const setState = vi.fn();
        serverMock.post.mockRejectedValue('{"message":"DB not open."}');
        renderInto(renderState("createNewDocumentEmpty", setState));
        await flushEffects();

        expect(container.querySelector(".page-error")?.textContent).toContain("DB not open.");
        expect(container.textContent).toContain("setup.create-new-document-failed");

        container.querySelector<HTMLElement>(".back-button")?.click();
        expect(setState).toHaveBeenCalledWith("createNewDocumentOptions");
    });

    it("reads whatever the failure had to say, in each of the shapes one arrives in", async () => {
        // A rejected request is not an Error: the client's own layer rejects with the response body
        // as a string, which is JSON for a server error and a bare word when the browser dropped it.
        for (const [ rejection, expected ] of [
            [ new Error("an Error"), "an Error" ],
            [ '{"message":"a JSON body"}', "a JSON body" ],
            [ "rejected by browser", "rejected by browser" ],
            [ 42, "42" ]
        ] as const) {
            serverMock.post.mockRejectedValue(rejection);
            renderInto(renderState("createNewDocumentEmpty", vi.fn()));
            await flushEffects();

            expect(container.querySelector(".page-error")?.textContent).toContain(expected);
            render(null, container);
            container.remove();
        }
    });

    it("stops claiming there is anything to go back to once the server has erased it", async () => {
        // This path erases server-side as its first step, so a failure may well have left nothing
        // behind the wizard — and the page it fails on came from a start that still believed there
        // was. Asked again rather than assumed, since only the server knows.
        window.glob.hasExistingData = true;
        mockRoutes({ "setup/status": { hasExistingData: false } });
        serverMock.post.mockRejectedValue(new Error("the disk is full"));

        renderInto(renderState("createNewDocumentEmpty", vi.fn()));
        await flushEffects();

        expect(window.glob.hasExistingData).toBe(false);
    });
});

describe("SyncInProgress", () => {
    it("switches to the failure screen when the server reports a failed sync", async () => {
        const setState = vi.fn();
        stats = { ...stats, lastSyncError: "401 Logged in session not found" };
        renderInto(<SyncInProgress device="server" setState={setState} />);
        await flushEffects();
        expect(setState).toHaveBeenCalledWith("syncFailed");
    });

    it("ignores sync errors in the sync-from-desktop flow (the other device syncs, not us)", async () => {
        const setState = vi.fn();
        stats = { ...stats, lastSyncError: "boom" };
        renderInto(<SyncInProgress device="desktop" setState={setState} />);
        await flushEffects();
        expect(setState).not.toHaveBeenCalled();
    });

    it("draws this device as what it is, and asks a phone to stay on the page", async () => {
        const draw = async (globals: object) => {
            for (const [ name, value ] of Object.entries(globals)) vi.stubGlobal(name, value);
            const c = renderInto(<SyncInProgress device="server" setState={vi.fn()} />);
            await flushEffects();
            const devices = [ ...c.querySelectorAll(".sync-illustration .tn-icon") ];
            const drawn = {
                icon: devices[0]?.className.match(/bx-[\w-]+/)?.[0],
                hasBanner: !!c.querySelector(".sync-banner")
            };
            render(null, c);
            c.remove();
            vi.unstubAllGlobals();
            return drawn;
        };

        expect(await draw({})).toEqual({ icon: "bx-globe", hasBanner: false });
        expect(await draw({ electronApi: {} })).toEqual({ icon: "bx-desktop", hasBanner: false });
        expect(await draw({ Capacitor: { isNativePlatform: () => true } }))
            .toEqual({ icon: "bx-mobile-alt", hasBanner: true });
    });

    it("stays on the progress screen while the sync is healthy", async () => {
        const setState = vi.fn();
        renderInto(<SyncInProgress device="server" setState={setState} />);
        await flushEffects();
        expect(setState).not.toHaveBeenCalled();
    });

    it("finishes by reloading in a browser and leaves the window to the main process on Electron", async () => {
        const reload = vi.spyOn(window.location, "reload").mockImplementation(() => {});
        const hrefBefore = window.location.href;
        stats = { ...stats, initialized: true };

        const browser = renderInto(<SyncInProgress device="desktop" setState={vi.fn()} />);
        await flushEffects();
        expect(reload).toHaveBeenCalledTimes(1);
        render(null, browser);

        reload.mockClear();
        Object.assign(window, { electronApi: {} });
        try {
            renderInto(<SyncInProgress device="desktop" setState={vi.fn()} />);
            await flushEffects();
            expect(reload).not.toHaveBeenCalled();
            expect(window.location.href).toBe(hrefBefore);
        } finally {
            Reflect.deleteProperty(window, "electronApi");
        }
    });

    it("follows the pull through its steps, and stays between 0% and 100%", async () => {
        const c = renderInto(<SyncInProgress device="server" setState={vi.fn()} />);
        const progressAt = async (outstandingPullCount: number, totalPullCount: number | null) => {
            stats = { ...stats, outstandingPullCount, totalPullCount };
            await nextPoll();
            const sections = [ ...c.querySelectorAll(".sync-steps .tn-card-section") ];
            return [
                sections.findIndex((section) => section.classList.contains("active")),
                sections.filter((section) => section.classList.contains("completed")).length,
                c.querySelector(".sync-progress span")?.textContent
            ];
        };
        await flushEffects();
        expect(await progressAt(0, null)).toEqual([ 0, 0, "0%" ]);
        expect(await progressAt(75, 100)).toEqual([ 1, 1, "25%" ]);
        // The remote gains changes during the sync.
        expect(await progressAt(120, 100)).toEqual([ 1, 1, "0%" ]);
        expect(await progressAt(0, 100)).toEqual([ 2, 2, "100%" ]);
    });

    it("keeps the screen on while it is shown, and again after a return to the page", async () => {
        const locks: { release: ReturnType<typeof vi.fn> }[] = [];
        const request = vi.fn(async () => {
            const lock = { release: vi.fn() };
            locks.push(lock);
            return lock;
        });
        Object.defineProperty(navigator, "wakeLock", { value: { request }, configurable: true });
        const changeVisibility = (state: string) => {
            Object.defineProperty(
                document, "visibilityState", { value: state, configurable: true });
            document.dispatchEvent(new Event("visibilitychange"));
        };
        try {
            const c = renderInto(<SyncInProgress device="server" setState={vi.fn()} />);
            await flushEffects();
            expect(request).toHaveBeenCalledExactlyOnceWith("screen");

            // The browser drops the lock of a hidden page.
            changeVisibility("hidden");
            expect(request).toHaveBeenCalledOnce();
            changeVisibility("visible");
            await flushEffects();
            expect(request).toHaveBeenCalledTimes(2);

            render(null, c);
            await flushEffects();
            expect(locks[1].release).toHaveBeenCalledOnce();
            changeVisibility("visible");
            expect(request).toHaveBeenCalledTimes(2);

            // A lock granted only after the page is gone is given back.
            let grant: (lock: { release(): void }) => void = () => {};
            request.mockReturnValueOnce(new Promise((resolve) => {
                grant = resolve as typeof grant;
            }));
            const late = renderInto(<SyncInProgress device="server" setState={vi.fn()} />);
            await flushEffects();
            render(null, late);
            await flushEffects();
            const lock = { release: vi.fn() };
            grant(lock);
            await flushEffects();
            expect(lock.release).toHaveBeenCalledOnce();
        } finally {
            Reflect.deleteProperty(navigator, "wakeLock");
            Reflect.deleteProperty(document, "visibilityState");
        }
    });

    it("is wired for both flows in renderState", async () => {
        for (const state of ["syncFromServerInProgress", "syncFromDesktopInProgress"] as const) {
            const c = renderInto(renderState(state, vi.fn()));
            await flushEffects();
            expect(c.querySelector(".page.sync-in-progress")).not.toBeNull();
            render(null, c);
            c.remove();
        }
    });
});

/** Puts the plugin of the Android app in place, which answers the permission prompt with `state`. */
function stubLocalNetwork(state: string) {
    const plugin = {
        requestPermissions: vi.fn(async () => ({ localNetwork: state })),
        openSettings: vi.fn(async () => {})
    };
    window.Capacitor = {
        isNativePlatform: () => true, isPluginAvailable: () => true, Plugins: { LocalNetwork: plugin }
    };
    return plugin;
}

describe("SyncFailed", () => {
    it("shows the recorded error and a hint, and renderState wires the syncFailed case", async () => {
        stats = { ...stats, lastSyncError: "Request to PUT https://[redacted]/api/sync/update failed" };
        const c = renderInto(renderState("syncFailed", vi.fn()));
        await flushEffects();

        const pre = c.querySelector(".admonition-body pre");
        expect(pre?.textContent).toBe("Request to PUT https://[redacted]/api/sync/update failed");
        expect(c.querySelector(".admonition-body p")?.textContent).toBe("setup.sync-failed-hint");
    });

    it("retries via sync/now and hands back to the progress screen once the attempt starts", async () => {
        const setState = vi.fn();
        stats = { ...stats, lastSyncError: "boom" };
        const c = renderInto(<SyncFailed setState={setState} />);
        await flushEffects();

        const retry = [...c.querySelectorAll("button")].find((b) => b.textContent?.includes("setup.button-retry"));
        expect(retry).toBeDefined();
        retry?.click();
        expect(serverMock.post).toHaveBeenCalledWith("sync/now");

        // The server clears the error as the new attempt starts; the next poll notices.
        stats = { ...stats, lastSyncError: null };
        await nextPoll();
        expect(setState).toHaveBeenCalledWith("syncFromServerInProgress");
    });

    it("asks for the local network before it retries a sync that Android blocked", async () => {
        const plugin = stubLocalNetwork("granted");
        stats = { ...stats, lastSyncError: LOCAL_NETWORK_BLOCKED_ERROR };
        const c = renderInto(<SyncFailed setState={vi.fn()} />);
        await flushEffects();
        expect(c.querySelector("pre")).toBeNull();
        expect(c.querySelector(".admonition")?.textContent).toContain("setup.local-network-blocked");
        expect(plugin.requestPermissions).not.toHaveBeenCalled();

        c.querySelector<HTMLElement>("footer button")?.click();
        expect(plugin.requestPermissions).toHaveBeenCalledTimes(1);
        expect(serverMock.post).not.toHaveBeenCalledWith("sync/now");
        await flushEffects();
        expect(serverMock.post).toHaveBeenCalledWith("sync/now");
    });

    it("finishes setup directly when the retry converges before the next transition", async () => {
        const reload = vi.spyOn(window.location, "reload").mockImplementation(() => {});
        const setState = vi.fn();
        stats = { ...stats, lastSyncError: "boom" };
        renderInto(<SyncFailed setState={setState} />);
        await flushEffects();

        stats = { ...stats, lastSyncError: null, initialized: true };
        await nextPoll();
        expect(reload).toHaveBeenCalled();
        expect(setState).not.toHaveBeenCalledWith("syncFromServerInProgress");
    });

    it("goes back to the server form", async () => {
        const setState = vi.fn();
        stats = { ...stats, lastSyncError: "boom" };
        const c = renderInto(<SyncFailed setState={setState} />);
        await flushEffects();

        const back = [...c.querySelectorAll("button")].find((b) => b.textContent?.includes("setup.button-back"));
        back?.click();
        expect(setState).toHaveBeenCalledWith("syncFromServer");
    });
});

describe("SyncFromServer", () => {
    it("prefills the stored server address and proxy after a failed attempt", async () => {
        mockRoutes({ "setup/status": { syncServerHost: "https://old.example.com", syncProxy: "http://proxy:3128" } });
        const c = renderInto(<SyncFromServer setState={vi.fn()} />);
        await flushEffects();

        const inputs = [...c.querySelectorAll("input")];
        expect(inputs.some((i) => i.value === "https://old.example.com")).toBe(true);
        expect(inputs.some((i) => i.value === "http://proxy:3128")).toBe(true);
    });

    it("does not clobber a value the user already typed before the prefill resolves", async () => {
        let resolveStatus: (v: unknown) => void = () => {};
        serverMock.get.mockImplementation((url: string) => {
            if (url === "setup/status") {
                return new Promise((resolve) => {
                    resolveStatus = resolve;
                });
            }
            return Promise.resolve(stats);
        });
        const c = renderInto(<SyncFromServer setState={vi.fn()} />);

        const host = c.querySelector<HTMLInputElement>("input");
        expect(host).not.toBeNull();
        if (!host) return;
        host.value = "https://typed.example.com";
        host.dispatchEvent(new Event("input", { bubbles: true }));

        resolveStatus({ syncServerHost: "https://stored.example.com", syncProxy: "" });
        await flushEffects();

        expect(host.value).toBe("https://typed.example.com");
    });

    it("stops claiming there is anything to go back to when the failure came after the erase", async () => {
        // Reaching the server can fail on something the user corrects right here, and the knowledge
        // base is deliberately still there for those. Past the point the server answers, the last
        // step erases before it builds — so which of the two happened is asked, not assumed.
        window.glob.hasExistingData = true;
        mockRoutes({ "setup/status": { hasExistingData: false } });
        serverMock.post.mockResolvedValue({ result: "failure", error: "the disk is full" });
        const c = renderInto(<SyncFromServer setState={vi.fn()} />);
        await flushEffects();
        fillSyncForm(c);
        await flushEffects();

        c.querySelector<HTMLElement>("footer button")?.click();
        await flushEffects();

        expect(window.glob.hasExistingData).toBe(false);
        expect(c.querySelector(".page-error .admonition-title")?.textContent).toBe("setup.sync-from-server-failed");
        expect(c.querySelector(".page-error-message")?.textContent).toBe("the disk is full");
    });

    it("keeps it where the server refused the credentials, which erases nothing", async () => {
        window.glob.hasExistingData = true;
        mockRoutes({ "setup/status": { hasExistingData: true } });
        serverMock.post.mockResolvedValue({ result: "failure", error: "Incorrect password" });
        const c = renderInto(<SyncFromServer setState={vi.fn()} />);
        await flushEffects();
        fillSyncForm(c);
        await flushEffects();

        c.querySelector<HTMLElement>("footer button")?.click();
        await flushEffects();

        expect(window.glob.hasExistingData).toBe(true);
    });

    it("sends the optional one-time password with the first attempt", async () => {
        mockRoutes({ "setup/status": {} });
        serverMock.post.mockResolvedValue({ result: "success" });
        const c = renderInto(<SyncFromServer setState={vi.fn()} />);
        await flushEffects();
        fillSyncForm(c);

        const totp = c.querySelector<HTMLInputElement>("input[autocomplete=one-time-code]");
        expect(totp).not.toBeNull();
        expect(totp?.required).toBe(false);
        if (!totp) return;
        totp.value = " 123456 ";
        totp.dispatchEvent(new Event("input", { bubbles: true }));
        await flushEffects();

        c.querySelector<HTMLElement>("footer button")?.click();
        await flushEffects();

        expect(serverMock.post).toHaveBeenCalledWith("setup/sync-from-server", expect.objectContaining({
            password: "pw",
            totpToken: "123456"
        }));
    });

    it("points at the one-time password field when the server asks for it or refuses it", async () => {
        mockRoutes({ "setup/status": {} });
        const c = renderInto(<SyncFromServer setState={vi.fn()} />);
        await flushEffects();
        fillSyncForm(c);
        await flushEffects();

        const totp = c.querySelector<HTMLInputElement>("input[autocomplete=one-time-code]");
        const password = c.querySelector<HTMLInputElement>("input[type=password]");
        expect(totp).not.toBeNull();
        expect(password).not.toBeNull();
        if (!totp || !password) return;
        const errorOf = (input: HTMLInputElement) => input.closest(".form-group")?.querySelector(".text-danger")?.textContent;

        serverMock.post.mockResolvedValue({ result: "failure", error: "Request to GET https://srv/api/setup/sync-seed failed, error: 401 Unauthorized TOTP token is required" });
        c.querySelector<HTMLElement>("footer button")?.click();
        await flushEffects();
        expect(errorOf(totp)).toBe("setup.totp-required");
        expect(document.activeElement).toBe(totp);
        expect(c.querySelector(".page-error")).toBeNull();

        totp.value = "000000";
        totp.dispatchEvent(new Event("input", { bubbles: true }));
        serverMock.post.mockResolvedValue({ result: "failure", error: "Request to GET https://srv/api/setup/sync-seed failed, error: 401 Unauthorized Incorrect TOTP token" });
        c.querySelector<HTMLElement>("footer button")?.click();
        await flushEffects();
        expect(errorOf(totp)).toBe("setup.wrong-totp");
        expect(totp.value).toBe("");

        // A later refusal of the password replaces the error on the one-time password field.
        serverMock.post.mockResolvedValue({ result: "failure", error: "Request to GET https://srv/api/setup/sync-seed failed, error: 401 Unauthorized Incorrect password" });
        c.querySelector<HTMLElement>("footer button")?.click();
        await flushEffects();
        expect(errorOf(password)).toBe("setup.wrong-password");
        expect(errorOf(totp)).toBeUndefined();
    });

    it("explains that Android blocks the local network instead of showing the raw error", async () => {
        mockRoutes({ "setup/status": {} });
        serverMock.post.mockResolvedValue({ result: "failure", error: LOCAL_NETWORK_BLOCKED_ERROR });
        const plugin = stubLocalNetwork("denied");
        const setState = vi.fn();
        const c = renderInto(<SyncFromServer setState={setState} />);
        await flushEffects();
        fillSyncForm(c);
        await flushEffects();

        const finish = c.querySelector<HTMLElement>("footer button");
        finish?.click();
        await flushEffects();
        expect(plugin.requestPermissions).toHaveBeenCalledTimes(1);
        expect(c.querySelector(".page-error-message p")?.textContent).toBe("setup.local-network-blocked");
        c.querySelector<HTMLElement>(".page-error-message button")?.click();
        expect(plugin.openSettings).toHaveBeenCalledTimes(1);

        // Allowed this time, the setup goes on without another press.
        plugin.requestPermissions.mockResolvedValue({ localNetwork: "granted" });
        serverMock.post.mockResolvedValueOnce({ result: "failure", error: LOCAL_NETWORK_BLOCKED_ERROR })
            .mockResolvedValueOnce({ result: "success" });
        finish?.click();
        await flushEffects();
        expect(setState).toHaveBeenCalledWith("syncFromServerInProgress");
        expect(c.querySelector(".page-error")).toBeNull();
    });

    it("spins and disables the button while the server is contacted, until it can be tried again", async () => {
        mockRoutes({ "setup/status": {} });
        const setState = vi.fn();
        const c = renderInto(<SyncFromServer setState={setState} />);
        await flushEffects();
        fillSyncForm(c);
        await flushEffects();

        const finish = c.querySelector<HTMLButtonElement>("footer button");
        const isBusy = () => finish?.disabled === true && finish.querySelector(".bx-spin") !== null;
        const isIdle = () => finish?.disabled === false && finish.querySelector(".bx-spin") === null;
        const attempt = async () => {
            let resolve: (response: unknown) => void = () => {};
            let reject: (error: Error) => void = () => {};
            serverMock.post.mockReturnValueOnce(new Promise((res, rej) => {
                resolve = res;
                reject = rej;
            }));
            finish?.click();
            await flushEffects();
            expect(isBusy()).toBe(true);
            return { resolve, reject };
        };
        expect(isIdle()).toBe(true);

        (await attempt()).resolve({ result: "failure", error: "Incorrect password" });
        await flushEffects();
        expect(isIdle()).toBe(true);

        (await attempt()).resolve({ result: "failure", error: "timeout after 30000ms" });
        await flushEffects();
        expect(isIdle()).toBe(true);
        expect(c.querySelector(".page-error-message")?.textContent).toBe("timeout after 30000ms");

        // Another attempt takes the error of the last one away.
        const rejected = await attempt();
        expect(c.querySelector(".page-error")).toBeNull();
        rejected.reject(new Error("offline"));
        await flushEffects();
        expect(isIdle()).toBe(true);

        // The page is about to change, so the button stays off.
        (await attempt()).resolve({ result: "success" });
        await flushEffects();
        expect(setState).toHaveBeenCalledExactlyOnceWith("syncFromServerInProgress");
        expect(isBusy()).toBe(true);
    });

    it("cleans up the address, limits blobs on a phone, and moves on or says why not", async () => {
        const setState = vi.fn();
        const c = renderInto(renderState("syncFromServer", setState));
        await flushEffects();
        const finish = c.querySelector<HTMLButtonElement>("footer button");
        expect(finish?.disabled).toBe(true);
        fillSyncForm(c);
        const host = c.querySelector<HTMLInputElement>("input:not([type=password])");
        if (host) host.value = " https://srv// ";
        host?.dispatchEvent(new Event("input", { bubbles: true }));
        await flushEffects();
        expect(finish?.disabled).toBe(false);

        serverMock.post.mockRejectedValueOnce(new Error("offline"));
        finish?.click();
        await flushEffects();
        expect(c.querySelector(".page-error-message")?.textContent).toBe("offline");
        serverMock.post.mockRejectedValueOnce("rejected by browser");
        finish?.click();
        await flushEffects();
        expect(c.querySelector(".page-error-message")?.textContent).toBe("rejected by browser");
        expect(setState).not.toHaveBeenCalled();
        expect(serverMock.post).toHaveBeenLastCalledWith("setup/sync-from-server", {
            syncServerHost: "https://srv", syncProxy: "", password: "pw", totpToken: "",
            syncMaxBlobContentSize: 0
        });

        serverMock.post.mockResolvedValue({ result: "success" });
        vi.stubGlobal("Capacitor", { isNativePlatform: () => true });
        try {
            finish?.click();
            await flushEffects();
        } finally {
            vi.unstubAllGlobals();
        }
        const request = serverMock.post.mock.lastCall?.[1] as { syncMaxBlobContentSize: number };
        expect(request.syncMaxBlobContentSize).toBeGreaterThan(0);
        expect(setState).toHaveBeenCalledExactlyOnceWith("syncFromServerInProgress");

        c.querySelector<HTMLElement>(".back-button")?.click();
        expect(setState).toHaveBeenLastCalledWith("firstOptions");
    });

    it("explains the proxy of the system in the desktop app only", async () => {
        const explains = async () => {
            const c = renderInto(<SyncFromServer setState={vi.fn()} />);
            await flushEffects();
            const text = c.textContent ?? "";
            render(null, c);
            c.remove();
            expect(text).toContain("setup.proxy-server");
            return text.includes("setup.proxy-instruction");
        };

        expect(await explains()).toBe(false);
        vi.stubGlobal("electronApi", {});
        try {
            expect(await explains()).toBe(true);
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it("leaves the form empty on a fresh setup (no stored sync options)", async () => {
        mockRoutes({ "setup/status": { isInitialized: false, schemaExists: false } });
        const c = renderInto(<SyncFromServer setState={vi.fn()} />);
        await flushEffects();

        const host = c.querySelector<HTMLInputElement>("input");
        expect(host?.value).toBe("");
    });
});

describe("SyncFromDesktop", () => {
    const NETWORK = { addresses: [ "http://192.168.1.20:8080" ], reachableOnNetwork: true };

    afterEach(() => {
        Reflect.deleteProperty(window, "electronApi");
    });

    it("lists the addresses, and moves on once another device pushes its database", async () => {
        const setState = vi.fn();
        mockRoutes({ "network-addresses": NETWORK, "setup/status": { schemaExists: false } });
        const c = renderInto(renderState("syncFromDesktop", setState));
        await flushEffects();
        expect([ ...c.querySelectorAll(".ip-addresses .tn-card-section") ]
            .map((section) => section.textContent)).toEqual(NETWORK.addresses);

        await nextPoll();
        expect(serverMock.get).toHaveBeenCalledWith("setup/status");
        expect(setState).not.toHaveBeenCalled();
        mockRoutes({ "setup/status": { schemaExists: true } });
        await nextPoll();
        expect(setState).toHaveBeenCalledWith("syncFromDesktopInProgress");

        c.querySelector<HTMLElement>(".back-button")?.click();
        expect(setState).toHaveBeenLastCalledWith("firstOptions");

        render(null, c);
        serverMock.get.mockClear();
        await nextPoll();
        expect(serverMock.get).not.toHaveBeenCalled();
    });

    it("waits for nothing while unreachable, and offers the desktop app a way out", async () => {
        const setLanAccessEnabled = vi.fn(async () => false);
        const restartApp = vi.fn();
        Object.assign(window, {
            electronApi: { security: { setLanAccessEnabled }, window: { restartApp } }
        });
        mockRoutes({
            "network-addresses": { addresses: [], reachableOnNetwork: false },
            "setup/status": { schemaExists: true }
        });
        const setState = vi.fn();
        const c = renderInto(renderState("syncFromDesktop", setState));
        await flushEffects();
        expect(c.querySelector(".sync-from-desktop-unreachable")).not.toBeNull();
        expect(c.querySelector(".sync-from-desktop-waiting")).toBeNull();
        await nextPoll();
        expect(serverMock.get).not.toHaveBeenCalledWith("setup/status");
        expect(setState).not.toHaveBeenCalled();

        // The app restarts only once the user has confirmed.
        const allow = c.querySelector<HTMLElement>(".unreachable-actions button");
        allow?.click();
        await flushEffects();
        expect(setLanAccessEnabled).toHaveBeenCalledExactlyOnceWith(true);
        expect(restartApp).not.toHaveBeenCalled();
        setLanAccessEnabled.mockResolvedValue(true);
        allow?.click();
        await flushEffects();
        expect(restartApp).toHaveBeenCalledOnce();
    });
});

describe("the other screens of the wizard", () => {
    afterEach(() => {
        window.glob.hasExistingData = undefined;
        window.glob.setupTargetScreen = undefined;
        window.glob.isStandalone = false;
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it("asks for a new document with the demo or without it, and leads back", async () => {
        const setState = vi.fn();
        const c = renderInto(renderState("createNewDocumentOptions", setState));
        await flushEffects();
        for (const card of c.querySelectorAll<HTMLElement>(".setup-option-card")) card.click();
        c.querySelector<HTMLElement>(".back-button")?.click();
        expect(setState.mock.calls).toEqual([
            [ "createNewDocumentWithDemo" ], [ "createNewDocumentEmpty" ], [ "firstOptions" ]
        ]);
    });

    it("leaves the menu for the step before it", async () => {
        const backOf = async (hasExistingData: boolean) => {
            window.glob.hasExistingData = hasExistingData;
            const setState = vi.fn();
            const c = renderInto(renderState("firstOptions", setState));
            await flushEffects();
            c.querySelector<HTMLElement>(".back-button")?.click();
            render(null, c);
            c.remove();
            return setState.mock.calls;
        };
        expect(await backOf(false)).toEqual([ [ "selectLanguage" ] ]);
        expect(await backOf(true)).toEqual([ [ "existingData" ] ]);
    });

    it("offers no push from a desktop to standalone, which cannot be reached", async () => {
        window.glob.isStandalone = true;
        const setState = vi.fn();
        const c = renderInto(renderState("firstOptions", setState));
        await flushEffects();
        const disabled = c.querySelectorAll<HTMLElement>(".setup-option-card.disabled");
        expect([ ...disabled ].map((card) => card.querySelector("h3")?.textContent))
            .toEqual([ "setup.sync-from-desktop" ]);
        disabled[0].click();
        await flushEffects();
        expect(setState).not.toHaveBeenCalled();
    });

    it("leads back from the restore, unless the wizard was opened for it", async () => {
        const setState = vi.fn();
        const c = renderInto(renderState("restoreFromBackup", setState));
        await flushEffects();
        c.querySelector<HTMLElement>(".back-button")?.click();
        expect(setState).toHaveBeenCalledExactlyOnceWith("firstOptions");
        render(null, c);
        c.remove();

        window.glob.setupTargetScreen = "restore-backup";
        renderInto(renderState("restoreFromBackup", setState));
        await flushEffects();
        expect(container.querySelector(".page")).not.toBeNull();
        expect(container.querySelector(".back-button")).toBeNull();
    });

    it("goes on once unlocked, straight to the backup it was opened for", async () => {
        window.glob.hasExistingData = true;
        window.glob.setupTargetScreen = "backup-database";
        vi.stubGlobal("fetch", vi.fn(async () =>
            new Response(JSON.stringify({ authenticated: true, token: "secret" }))));
        const setState = vi.fn();
        const c = renderInto(renderState("unlock", setState));
        await flushEffects();
        const password = c.querySelector<HTMLInputElement>("input[type=password]");
        if (password) password.value = "pw";
        password?.dispatchEvent(new Event("input", { bubbles: true }));
        await flushEffects();
        c.querySelector("form")
            ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
        await vi.waitFor(() =>
            expect(setState).toHaveBeenCalledExactlyOnceWith("backupDatabase"));
    });

    it("returns to the database after its backup, even if the server cannot say so", async () => {
        const reload = vi.spyOn(window.location, "reload").mockImplementation(() => {});
        const error = vi.spyOn(console, "error").mockImplementation(() => {});
        serverMock.post.mockRejectedValue(new Error("offline"));
        const c = renderInto(renderState("backupDatabase", vi.fn()));
        await flushEffects();
        const finish = [ ...c.querySelectorAll("button") ]
            .find((button) => button.textContent?.includes("setup.backup-finish"));
        finish?.click();
        await flushEffects();
        expect(serverMock.post).toHaveBeenCalledWith("setup/existing/keep");
        expect(reload).toHaveBeenCalledOnce();
        expect(error).toHaveBeenCalledOnce();
    });

    it("goes to the menu after the offer of a copy", async () => {
        window.glob.hasExistingData = true;
        const setState = vi.fn();
        const c = renderInto(renderState("existingData", setState));
        await flushEffects();
        const skip = c.querySelector<HTMLInputElement>(".existing-data-destructive input");
        if (skip) skip.checked = true;
        skip?.dispatchEvent(new Event("change", { bubbles: true }));
        await flushEffects();
        c.querySelector<HTMLElement>("footer .btn-primary")?.click();
        await flushEffects();
        expect(setState).toHaveBeenCalledExactlyOnceWith("firstOptions");
    });
});

describe("the page of the wizard", () => {
    /** Loads the module as the app does, which draws the page. */
    async function openWizard() {
        vi.stubEnv("MODE", "production");
        vi.resetModules();
        const { ready } = await import("./setup");
        await ready;
        await flushEffects();
        container = document.querySelector<HTMLDivElement>(".setup-outer-wrapper") ?? container;
    }

    beforeEach(() => {
        container = document.createElement("div");
        mockRoutes({ "keyboard-actions": [] });
    });

    afterEach(() => {
        document.body.className = "";
        window.glob.syncInProgress = undefined;
        window.glob.device = undefined as unknown as typeof window.glob.device;
        window.glob.hasBackgroundEffects = false;
        Reflect.deleteProperty(window, "electronApi");
        vi.unstubAllEnvs();
    });

    it("opens at the language step in a browser", async () => {
        document.body.append(document.createElement("main"));
        await openWizard();
        // The page takes the place of what the server sent.
        expect([ ...document.body.children ]).toEqual([ container ]);
        expect(container.querySelector(".page.select-language")).not.toBeNull();
        expect([ ...document.body.classList ]).toEqual([ "setup", "desktop" ]);
        expect(syncNativeWindowWithTheme).not.toHaveBeenCalled();
        expect(serverMock.post).not.toHaveBeenCalled();
    });

    it("dresses the window on desktop, transparent only over a backdrop", async () => {
        window.glob.platform = "win32";
        Object.assign(window, { electronApi: {} });
        await openWizard();
        expect([ ...document.body.classList ])
            .toEqual([ "setup", "desktop", "electron", "platform-win32" ]);
        expect(syncNativeWindowWithTheme).toHaveBeenCalledOnce();

        render(null, container);
        window.glob.hasBackgroundEffects = true;
        await openWizard();
        expect(document.body.classList.contains("background-effects")).toBe(true);
    });

    it("resumes an interrupted sync on its own", async () => {
        window.glob.syncInProgress = true;
        serverMock.post.mockRejectedValue(new Error("already running"));
        await openWizard();
        expect(container.querySelector(".page.sync-in-progress")).not.toBeNull();
        expect(serverMock.post).toHaveBeenCalledExactlyOnceWith("sync/now");
    });
});

describe("getNetworkAddresses, deciding whose word to trust for this device's address", () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it("trusts the page's own address when a plain browser reached it over the network", async () => {
        vi.stubGlobal("location", { protocol: "http:", host: "192.168.1.20:8080", hostname: "192.168.1.20" });

        expect(await getNetworkAddresses()).toEqual({ addresses: [ "http://192.168.1.20:8080" ], reachableOnNetwork: true });
        expect(serverMock.get).not.toHaveBeenCalledWith("network-addresses");
    });

    it("distrusts its own loopback address and asks the server instead, as a webview on the same device would hit", async () => {
        vi.stubGlobal("location", { protocol: "http:", host: "127.0.0.1:8080", hostname: "127.0.0.1" });
        mockRoutes({ "network-addresses": { addresses: [ "http://192.168.1.20:8080" ], reachableOnNetwork: true } });

        expect(await getNetworkAddresses()).toEqual({ addresses: [ "http://192.168.1.20:8080" ], reachableOnNetwork: true });
        expect(serverMock.get).toHaveBeenCalledWith("network-addresses");
    });

    it("distrusts a bracketed IPv6 loopback address the same way", async () => {
        vi.stubGlobal("location", { protocol: "http:", host: "[::1]:8080", hostname: "[::1]" });
        mockRoutes({ "network-addresses": { addresses: [ "http://192.168.1.20:8080" ], reachableOnNetwork: true } });

        expect(await getNetworkAddresses()).toEqual({ addresses: [ "http://192.168.1.20:8080" ], reachableOnNetwork: true });
        expect(serverMock.get).toHaveBeenCalledWith("network-addresses");
    });

    it("still asks the server in Electron, whose location points at the internal protocol rather than a real listener", async () => {
        vi.stubGlobal("electronApi", {});
        vi.stubGlobal("location", { protocol: "trilium-app:", host: "", hostname: "" });
        mockRoutes({ "network-addresses": { addresses: [], reachableOnNetwork: false } });

        expect(await getNetworkAddresses()).toEqual({ addresses: [], reachableOnNetwork: false });
        expect(serverMock.get).toHaveBeenCalledWith("network-addresses");
    });
});

describe("where the wizard opens", () => {
    it("starts at the language step on a first run", () => {
        expect(initialState({})).toBe("selectLanguage");
    });

    it("starts there whatever a marker asked for, so the rest is read in the chosen language", () => {
        expect(initialState({ setupTargetScreen: "restore-backup" })).toBe("selectLanguage");
        expect(initialState({ hasExistingData: true })).toBe("selectLanguage");
        expect(initialState({ hasExistingData: true, setupTargetScreen: "restore-backup" }))
            .toBe("selectLanguage");
    });

    it("goes straight to the backup screen, which is the one that replaces nothing", () => {
        // Unlike a restore, a backup leaves the knowledge base exactly as it is, so the offer of a
        // copy would be offering the very thing the screen after it is about to make.
        expect(initialState({ hasExistingData: true, setupTargetScreen: "backup-database" }))
            .toBe("backupDatabase");

        // Except where there is nothing to back up, which is not a state the app can ask for.
        expect(initialState({ setupTargetScreen: "backup-database" })).toBe("selectLanguage");
    });

    it("asks for the password first where the wizard is standing over a knowledge base", () => {
        // Before everything, including the resumed sync below: what is behind the wizard is a real
        // knowledge base, and every screen past this one can replace it.
        expect(initialState({ setupAuthRequired: true, hasExistingData: true })).toBe("unlock");
        expect(initialState({ setupAuthRequired: true, hasExistingData: true, syncInProgress: true }))
            .toBe("unlock");
        expect(initialState({ setupAuthRequired: true, hasExistingData: true, setupTargetScreen: "restore-backup" }))
            .toBe("unlock");
    });

    it("resumes an interrupted sync before anything else, since that one cannot wait", () => {
        expect(initialState({ syncInProgress: true })).toBe("syncFromServerInProgress");
        expect(initialState({ syncInProgress: true, setupTargetScreen: "restore-backup" }))
            .toBe("syncFromServerInProgress");
        expect(initialState({ syncInProgress: true, hasExistingData: true, setupTargetScreen: "backup-database" }))
            .toBe("syncFromServerInProgress");
    });

    it("ignores a screen it does not know rather than guessing at one", () => {
        expect(initialState({ setupTargetScreen: "createNewDocumentEmpty" as never }))
            .toBe("selectLanguage");
        expect(afterLanguage({ setupTargetScreen: "createNewDocumentEmpty" as never }))
            .toBe("firstOptions");
    });
});

describe("where the language step leads", () => {
    it("offers a copy of the existing knowledge base, before the menu that replaces it", () => {
        // After the language rather than before, so a question about the user's own knowledge base
        // is put in the language they have just chosen.
        expect(afterLanguage({ hasExistingData: true })).toBe("existingData");
        expect(afterLanguage({ hasExistingData: true, setupTargetScreen: "restore-backup" }))
            .toBe("existingData");
    });

    it("goes straight to the menu on a first run, which has nothing to copy", () => {
        expect(afterLanguage({})).toBe("firstOptions");
    });

    it("goes where a marker asked once there is nothing left to lose", () => {
        // A restore reached this way skips the menu: it is the errand the app was sent here for.
        expect(afterLanguage({ setupTargetScreen: "restore-backup" })).toBe("restoreFromBackup");
    });

    it("knows when the restore is the whole of what the wizard was opened for", () => {
        // Which decides whether that screen offers a way back: there is one only where the user
        // walked into the restore through the wizard's own menu.
        expect(openedAtRestore({ setupTargetScreen: "restore-backup" })).toBe(true);
        expect(openedAtRestore({ hasExistingData: true, setupTargetScreen: "restore-backup" })).toBe(true);
        expect(openedAtRestore({})).toBe(false);
        expect(openedAtRestore({ setupTargetScreen: "backup-database" })).toBe(false);
    });
});
