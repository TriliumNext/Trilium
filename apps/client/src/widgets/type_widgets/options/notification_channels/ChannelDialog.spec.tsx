import type { NotificationChannelView } from "@triliumnext/commons";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const backend = vi.hoisted(() => {
    const state = {
        calls: [] as { route: string; body?: unknown }[],
        routes: {} as Record<string, unknown>
    };
    /** Looks a request up in `routes` by its method and URL. A function there can throw. */
    const send = (method: string, url: string, body?: unknown) => {
        const route = `${method} ${url}`;
        state.calls.push({ route, body });
        const answer = route in LOAD_ROUTES ? LOAD_ROUTES[route] : state.routes[route];
        return typeof answer === "function" ? answer() : answer;
    };
    /** The requests that `keyboard_actions.ts` and `options.ts` send as they load. */
    const LOAD_ROUTES: Record<string, unknown> = { "GET keyboard-actions": [], "GET options": {} };
    return { state, send };
});
const mocks = vi.hoisted(() => ({
    runBundle: vi.fn(async (_bundle: unknown): Promise<unknown> => undefined),
    showMessage: vi.fn()
}));

vi.mock("../../../../services/i18n", () => ({
    t: (key: string, options?: object) => (options ? `${key} ${JSON.stringify(options)}` : key)
}));
vi.mock("../../../../services/server", () => ({
    default: {
        get: async (url: string) => backend.send("GET", url),
        getWithSilentErrors: async (url: string) => backend.send("GET", url),
        post: async (url: string, body?: unknown) => backend.send("POST", url, body),
        postWithSilentErrors: async (url: string, body?: unknown) =>
            backend.send("POST", url, body),
        patch: async (url: string, body?: unknown) => backend.send("PATCH", url, body),
        remove: async (url: string, _componentId?: string, body?: unknown) =>
            backend.send("DELETE", url, body)
    }
}));
vi.mock("../../../../services/bundle", () => ({
    executeBundleWithoutErrorHandling: mocks.runBundle
}));
vi.mock("../../../../services/toast", () => ({
    default: { showError: vi.fn(), showMessage: mocks.showMessage }
}));
// Renders on `document.body` for `portal`, as the real one does.
vi.mock("../../../react/Modal", async () => {
    const { createPortal } = await import("preact");
    return {
        default: ({ className, show, portal, footer, onSubmit, children }: {
            className?: string;
            show?: boolean;
            portal?: boolean;
            footer?: preact.ComponentChildren;
            onSubmit?: () => void;
            children?: preact.ComponentChildren;
        }) => {
            if (!show) {
                return null;
            }
            const dialog = (
                <div className={`modal ${className ?? ""}`}>
                    <form onSubmit={(e) => { e.preventDefault(); onSubmit?.(); }}>
                        <div className="modal-body">{children}</div>
                        <div className="modal-footer">{footer}</div>
                    </form>
                </div>
            );
            return portal ? createPortal(dialog, document.body) : dialog;
        }
    };
});

import froca from "../../../../services/froca";
import { buildNote } from "../../../../test/easy-froca";
import { makeChannel, makeReview, makeWebhook } from "../../../../test/notification_channels";
import { renderInto } from "../../../../test/render";
import ChannelDialog, { type ConfigWidgetProps, getSettingsChange } from "./ChannelDialog";

const FOUND = { state: "found", activationId: undefined } as const;

beforeEach(() => {
    backend.state.calls = [];
    backend.state.routes = {};
});

afterEach(() => {
    vi.clearAllMocks();
});

describe("the review of a script channel", () => {
    it("shows what runs as text, where it runs, and that backend scripts are off", async () => {
        const text = "Note s1 \"<img src=x onerror=alert(1)>\"\n#notificationChannel\n[U+202E]";
        backend.state.routes = {
            "GET notification-channels/s1/review": makeReview({
                text, forwardingRunsBackendScripts: false
            })
        };
        const dialog = await openDialog(makeChannel({ channelId: "s1", ...FOUND }));

        expect(dialog.querySelector(".script-review-text code")?.textContent)
            .toBe(text);
        expect(dialog.querySelector("img")).toBeNull();
        expect(dialog.textContent).toContain("notification_channels.runs_on_backend");
        expect(dialog.textContent).toContain("notification_channels.backend_scripting_off");
        expect(submitButton(dialog)?.textContent).toContain("notification_channels.enable");
    });

    it("shows only the attributes that changed, when the review names them", async () => {
        backend.state.routes = {
            "GET notification-channels/s1/review": makeReview({
                changes: [ {
                    change: "changed", type: "label", name: "iconClass",
                    previousValue: "bx bx-star", value: "bx bx-bell"
                } ]
            })
        };
        const dialog = await openDialog(makeChannel({ channelId: "s1", state: "changed" }));

        expect(dialog.querySelector(".script-review-text")).toBeNull();
        const changes = [ ...dialog.querySelectorAll(".notification-channel-changes li") ];
        expect(changes).toHaveLength(1);
        expect(changes[0].textContent).toContain("notification_channels.attribute_changed");
        expect(changes[0].querySelector("code")?.textContent)
            .toBe("#iconClass=\"bx bx-star\" → \"bx bx-bell\"");
    });

    it("says so when the review names no changed attribute", async () => {
        backend.state.routes = {
            "GET notification-channels/s1/review": makeReview({ changes: [] })
        };
        const dialog = await openDialog(makeChannel({ channelId: "s1", state: "changed" }));

        expect(dialog.querySelector(".notification-channel-changes")).toBeNull();
        expect(dialog.querySelector(".notification-channel-review .no-items")?.textContent)
            .toBe("notification_channels.review_no_changes");
    });

    it("runs the settings widget only on request, and enables with its labels", async () => {
        buildNote({ id: "s1", title: "Pager", "#topic": "old", "#notificationChannel": "" });
        const widgetRoute = "GET notification-channels/s1/config-widget?revision=r7";
        backend.state.routes = {
            "GET notification-channels/s1/review": makeReview({
                revision: "r7", hasConfigWidget: true
            }),
            [widgetRoute]: { bundle: { script: "", html: "", noteId: "w1", allNoteIds: [ "w1" ] } },
            "POST notification-channels/s1/enable": { channel: makeChannel(), isRecorded: true }
        };
        mocks.runBundle.mockResolvedValue(TopicWidget);
        const dialog = await openDialog(makeChannel({ channelId: "s1", ...FOUND }));
        expect(bodies(widgetRoute)).toHaveLength(0);
        expect(mocks.runBundle).not.toHaveBeenCalled();

        await act(async () => button(dialog, "run-channel-widget")?.click());
        await settle();
        expect(bodies(widgetRoute)).toHaveLength(1);
        // The widget starts from the note's own labels, without the built-in ones.
        const widget = dialog.querySelector<HTMLButtonElement>(".topic-widget");
        expect(widget?.textContent).toBe(JSON.stringify({ topic: "old" }));
        await act(async () => widget?.click());

        await enter(dialog.querySelector<HTMLInputElement>("input[type=number]"), "10");
        await choose(protectedNotes(dialog), "public");
        await submit(dialog);
        expect(bodies("POST notification-channels/s1/enable")).toEqual([ {
            revision: "r7", graceTime: 600, protectedNotes: "public",
            labels: { topic: "alerts" }
        } ]);
    });

    it("loads the review again when what the channel runs changed meanwhile", async () => {
        backend.state.routes = {
            "GET notification-channels/s1/review": makeReview(),
            "POST notification-channels/s1/enable": refusal("stale-revision")
        };
        const dialog = await openDialog(makeChannel({ channelId: "s1", ...FOUND }));
        await submit(dialog);

        expect(bodies("POST notification-channels/s1/enable")).toEqual([
            { revision: "r1", graceTime: 300, protectedNotes: "none" }
        ]);
        expect(bodies("GET notification-channels/s1/review")).toHaveLength(2);
        expect(dialog.textContent).toContain("notification_channels.review_changed");
    });

    it("sends nothing before its review loads, and one enabling at a time", async () => {
        const review = gate(makeReview());
        const enabling = gate({ channel: makeChannel(), isRecorded: true });
        backend.state.routes = {
            "GET notification-channels/s1/review": () => review.promise,
            "POST notification-channels/s1/enable": () => enabling.promise
        };
        const dialog = await openDialog(makeChannel({ channelId: "s1", ...FOUND }));
        expect(dialog.querySelector(".bx-loader")).not.toBeNull();
        expect(submitButton(dialog)?.disabled).toBe(true);
        await submit(dialog);
        expect(bodies("POST notification-channels/s1/enable")).toHaveLength(0);
        expect(cautions(dialog)).toEqual([]);

        await act(async () => review.release());
        await settle();
        expect(dialog.querySelector(".bx-loader")).toBeNull();
        await submit(dialog);
        expect(submitButton(dialog)?.disabled).toBe(true);
        await submit(dialog);
        expect(bodies("POST notification-channels/s1/enable")).toHaveLength(1);

        await act(async () => enabling.release());
        await settle();
        expect(document.querySelector(".modal.notification-channel-dialog")).toBeNull();
    });

    it("says why the review cannot load, or that the channel cannot run", async () => {
        backend.state.routes = {
            "GET notification-channels/s1/review": refusal("not-found")
        };
        const failed = await openDialog(makeChannel({ channelId: "s1", ...FOUND }));
        expect(cautions(failed)).toEqual([ "notification_channels.refusals.not-found" ]);
        expect(failed.querySelector(".bx-loader")).toBeNull();
        expect(failed.querySelector(".notification-channel-review")).toBeNull();
        expect(submitButton(failed)?.disabled).toBe(true);
        document.body.innerHTML = "";

        backend.state.routes = {
            "GET notification-channels/s1/review": makeReview({ isRunnable: false })
        };
        const blocked = await openDialog(makeChannel({ channelId: "s1", ...FOUND }));
        expect(cautions(blocked)).toEqual([ "notification_channels.not_runnable" ]);
        expect(blocked.querySelector(".notification-channel-review")).not.toBeNull();
        expect(submitButton(blocked)?.disabled).toBe(true);
    });

    it("says where it runs, and whether the forwarding instance runs backend scripts",
        async () => {
            for (const [ isRunning, state ] of [ [ true, "on" ], [ null, "unknown" ] ] as const) {
                backend.state.routes = {
                    "GET notification-channels/s1/review": makeReview({
                        forwardingRunsBackendScripts: isRunning
                    })
                };
                const dialog = await openDialog(makeChannel({ channelId: "s1", ...FOUND }));
                expect(dialog.querySelector(".notification-channel-runs-on")?.textContent)
                    .toBe("notification_channels.runs_on_backend");
                expect(dialog.querySelector("p.notification-channel-backend-scripting")
                    ?.textContent).toBe(`notification_channels.backend_scripting_${state}`);
                document.body.innerHTML = "";
            }

            // The `runsOn` of the review wins over the one of the channel, which is backend.
            backend.state.routes = {
                "GET notification-channels/s1/review": makeReview({
                    runsOn: "frontend", forwardingRunsBackendScripts: false
                })
            };
            const frontend = await openDialog(makeChannel({ channelId: "s1", ...FOUND }));
            expect(frontend.querySelector(".notification-channel-runs-on")?.textContent)
                .toBe("notification_channels.runs_on_frontend");
            expect(frontend.querySelector(".notification-channel-backend-scripting")).toBeNull();
        });

    it("explains a refused enabling, and closes with its cancel button", async () => {
        backend.state.routes = {
            "GET notification-channels/s1/review": makeReview(),
            "POST notification-channels/s1/enable": refusal("not-runnable")
        };
        const onChanged = vi.fn();
        const dialog = await openDialog(makeChannel({ channelId: "s1", ...FOUND }), onChanged);
        await submit(dialog);
        expect(cautions(dialog)).toEqual([ "notification_channels.refusals.not-runnable" ]);
        expect(bodies("GET notification-channels/s1/review")).toHaveLength(1);
        expect(onChanged).not.toHaveBeenCalled();
        expect(dialog.isConnected).toBe(true);

        await act(async () => dialog.querySelector<HTMLButtonElement>(
            ".modal-footer button:not([name])")?.click());
        await settle();
        expect(document.querySelector(".modal.notification-channel-dialog")).toBeNull();
        expect(bodies("POST notification-channels/s1/enable")).toHaveLength(1);
    });

    it("shows why the settings widget cannot run, and runs it again on request", async () => {
        const widgetRoute = "GET notification-channels/s2/config-widget?revision=r1";
        const answer = { bundle: { script: "", html: "", noteId: "w1", allNoteIds: [ "w1" ] } };
        backend.state.routes = {
            "GET notification-channels/s2/review": makeReview({ hasConfigWidget: true }),
            [widgetRoute]: answersInTurn(refusal("not-found"), answer, answer, answer)
        };
        mocks.runBundle
            .mockResolvedValueOnce({ topic: "alerts" })
            .mockRejectedValueOnce(new Error("The widget failed", {
                cause: new SyntaxError("Unexpected token")
            }))
            .mockResolvedValueOnce(TopicWidget);
        const getNote = vi.spyOn(froca, "getNote").mockResolvedValueOnce(null);
        const dialog = await openDialog(makeChannel({ channelId: "s2", ...FOUND }));
        const run = async () => {
            await act(async () => button(dialog, "run-channel-widget")?.click());
            await settle();
            return dialog.querySelector(".notification-channel-widget-error")?.textContent;
        };

        expect(await run()).toBe("notification_channels.refusals.not-found");
        expect(await run()).toBe("notification_channels.widget_invalid");
        expect(await run()).toBe("Unexpected token");
        expect(button(dialog, "run-channel-widget")?.disabled).toBe(false);
        expect(await run()).toBeUndefined();
        expect(bodies(widgetRoute)).toHaveLength(4);
        // froca has no note of the channel, so the widget starts from no labels.
        expect(getNote).toHaveBeenCalledWith("s2");
        expect(dialog.querySelector(".topic-widget")?.textContent).toBe("{}");
    });

    it("shows what a settings widget throws while it renders, as text", async () => {
        buildNote({ id: "s3", title: "Pager", "#notificationChannel": "" });
        backend.state.routes = {
            "GET notification-channels/s3/review": makeReview({ hasConfigWidget: true }),
            "GET notification-channels/s3/config-widget?revision=r1": {
                bundle: { script: "", html: "", noteId: "w1", allNoteIds: [ "w1" ] }
            }
        };
        mocks.runBundle.mockResolvedValueOnce(BrokenWidget);
        const dialog = await openDialog(makeChannel({ channelId: "s3", ...FOUND }));
        await act(async () => button(dialog, "run-channel-widget")?.click());
        await settle();

        const widget = dialog.querySelector(".notification-channel-widget");
        expect(widget?.querySelector(".notification-channel-widget-error")?.textContent)
            .toBe("<img src=x onerror=alert(1)>");
        expect(widget?.querySelector("img")).toBeNull();
        expect(button(dialog, "run-channel-widget")).toBeNull();
    });
});

describe("the settings of an enabled channel", () => {
    it("are saved as a settings record that names what it read", async () => {
        backend.state.routes = {
            "GET notification-channels/s1/review": makeReview(),
            "PATCH notification-channels/s1/settings": undefined
        };
        const onChanged = vi.fn();
        const channel = makeChannel({ channelId: "s1", settingsRecordIds: [ "x1" ] });
        const dialog = await openDialog(channel, onChanged);
        expect(submitButton(dialog)?.textContent).toContain("common.save");

        await choose(protectedNotes(dialog), "public");
        await submit(dialog);
        expect(bodies("PATCH notification-channels/s1/settings")).toEqual([ {
            protectedNotes: "public", expected: { activationId: "a1", recordIds: [ "x1" ] }
        } ]);
        expect(bodies("POST notification-channels/s1/enable")).toHaveLength(0);
        expect(onChanged).toHaveBeenCalledOnce();
    });

    it("say that another device changed them, and load the list again", async () => {
        backend.state.routes = {
            "GET notification-channels/s1/review": makeReview(),
            "PATCH notification-channels/s1/settings": refusal("stale-revision")
        };
        const onChanged = vi.fn();
        const dialog = await openDialog(makeChannel({ channelId: "s1" }), onChanged);

        await choose(protectedNotes(dialog), "public");
        await submit(dialog);
        expect(dialog.textContent).toContain("notification_channels.settings_changed_elsewhere");
        expect(onChanged).toHaveBeenCalledOnce();
    });

    it("are not sent when none changed, and the dialog closes", async () => {
        backend.state.routes = { "GET notification-channels/s1/review": makeReview() };
        const onChanged = vi.fn();
        const dialog = await openDialog(makeChannel({ channelId: "s1" }), onChanged);
        await submit(dialog);

        expect(bodies("PATCH notification-channels/s1/settings")).toHaveLength(0);
        expect(bodies("POST notification-channels/s1/enable")).toHaveLength(0);
        expect(onChanged).toHaveBeenCalledOnce();
        expect(document.querySelector(".modal.notification-channel-dialog")).toBeNull();
    });

    it("show the grace time in its largest whole unit, and save a new one in that unit",
        async () => {
            backend.state.routes = {
                "GET notification-channels/s1/review": makeReview(),
                "PATCH notification-channels/s1/settings": undefined
            };
            for (const [ graceTime, shown, typed, saved ] of [
                [ 7200, "2", "3", 10800 ], [ 45, "45", "50", 50 ], [ 0, "0", "2", 120 ]
            ] as const) {
                backend.state.calls = [];
                const dialog = await openDialog(makeChannel({
                    channelId: "s1", settings: { graceTime, protectedNotes: "none" }
                }));
                const field = dialog.querySelector<HTMLInputElement>("input[type=number]");
                expect(field?.value, `${graceTime} seconds`).toBe(shown);
                await enter(field, typed);
                await submit(dialog);
                expect(bodies("PATCH notification-channels/s1/settings")).toEqual([ {
                    graceTime: saved, expected: { activationId: "a1", recordIds: [] }
                } ]);
            }
        });
});

describe("a built-in channel", () => {
    it("is enabled at its revision without a review of code", async () => {
        backend.state.routes = {
            "GET notification-channels/w1/review": makeReview({ revision: "h1", text: "{}" }),
            "POST notification-channels/w1/enable": { channel: makeWebhook(), isRecorded: false }
        };
        const dialog = await openDialog(makeWebhook());

        expect(dialog.querySelector(".notification-channel-review")).toBeNull();
        expect(dialog.textContent).toContain("notification_channels.runs_on_built_in");
        await submit(dialog);
        expect(bodies("POST notification-channels/w1/enable")).toEqual([
            { revision: "h1", graceTime: 300, protectedNotes: "none" }
        ]);
        expect(mocks.showMessage).toHaveBeenCalledWith("notification_channels.enable_not_recorded");
    });
});

describe("getSettingsChange", () => {
    it("changes nothing of a channel without an activation", () => {
        expect(getSettingsChange(makeChannel({ activationId: undefined }), {
            graceTime: 600, protectedNotes: "public"
        })).toBeNull();
    });
});

/** A settings widget that sets the label `topic` when it is pressed. */
function TopicWidget({ settings, onChange }: ConfigWidgetProps) {
    return (
        <button
            type="button"
            className="topic-widget"
            onClick={() => onChange({ ...settings, topic: "alerts" })}
        >
            {JSON.stringify(settings)}
        </button>
    );
}

/** A settings widget that throws while it renders. */
function BrokenWidget(): never {
    throw new Error("<img src=x onerror=alert(1)>");
}

/** Opens the dialog and returns its element, which `portal` puts on `document.body`. */
async function openDialog(channel: NotificationChannelView, onChanged = vi.fn()) {
    let container: HTMLElement | undefined;
    await act(async () => {
        container = renderInto(
            <ChannelDialog channel={channel} onChanged={onChanged} onClosed={vi.fn()} />);
    });
    await settle();
    const dialog = document.querySelector<HTMLElement>(".modal.notification-channel-dialog");
    if (!container || !dialog || container.contains(dialog)) {
        throw new Error("The dialog was not rendered on the body");
    }
    return dialog;
}

async function settle() {
    for (let round = 0; round < 3; round++) {
        await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    }
}

function refusal(code: string) {
    return () => {
        throw JSON.stringify({ code });
    };
}

function bodies(route: string) {
    return backend.state.calls.filter((call) => call.route === route).map(({ body }) => body);
}

function button(container: HTMLElement, name: string) {
    return container.querySelector<HTMLButtonElement>(`button[name="${name}"]`);
}

function submitButton(container: HTMLElement) {
    return button(container, "submit-channel-dialog");
}

function protectedNotes(container: HTMLElement) {
    return container.querySelector<HTMLSelectElement>(
        "select[id^=\"notification-channel-protected-notes\"]");
}

async function enter(input: HTMLInputElement | null, value: string) {
    await act(async () => {
        if (input) {
            input.value = value;
            input.dispatchEvent(new Event("input", { bubbles: true }));
        }
    });
}

async function choose(select: HTMLSelectElement | null, value: string) {
    if (!select) {
        throw new Error("No select");
    }
    await act(async () => {
        select.value = value;
        select.dispatchEvent(new Event("change", { bubbles: true }));
    });
}

async function submit(container: HTMLElement) {
    await act(async () => container.querySelector("form")?.requestSubmit());
    await settle();
}

/** The texts of the cautions in the body of the dialog, in their order. */
function cautions(container: HTMLElement) {
    return [ ...container.querySelectorAll(".modal-body > .admonition.caution") ]
        .map(({ textContent }) => textContent);
}

/** A route that returns its answers in order. An answer that is a function is called. */
function answersInTurn(...answers: unknown[]) {
    return () => {
        const answer = answers.shift();
        return typeof answer === "function" ? answer() : answer;
    };
}

/** A promise that a test resolves with `release()`, for a request that is held back. */
function gate<T>(value: T) {
    let release = () => undefined as void;
    const promise = new Promise<T>((resolve) => {
        release = () => resolve(value);
    });
    return { promise, release: () => release() };
}
