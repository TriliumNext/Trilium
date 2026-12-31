import type { TaskStateDef, TriliumNotification } from "@triliumnext/commons";
import type {
    ReminderMarkInfo, ReminderMarkRequest, ReminderMarkUndoRequest, ReminderPromptInfo
} from "@triliumnext/commons/src/lib/reminders/api.js";
import { DEFAULT_TASK_STATES } from "@triliumnext/commons/src/lib/task_states.js";
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    pickItemForAction: vi.fn(async (
        _actionButton: HTMLElement | undefined, _options: ItemPickerOptions
    ) => null as PickerItem | null),
    openNoteTab: vi.fn(async () => undefined),
    showError: vi.fn(),
    showPersistent: vi.fn((_options: ToastOptionsWithRequiredId) => {}),
    getTaskStateDefinitions: vi.fn()
}));

// Adds the values, so that a text tells its dates and counts, once each value that the English
// text names is there.
vi.mock("./i18n.js", async () => {
    const { default: { reminders, tasks_view } } =
        await import("../translations/en/translation.json");
    const english: Record<string, unknown> = { ...tasks_view, ...reminders };
    return {
        t: (key: string, options: Record<string, unknown> = {}) => {
            const [ group, name ] = key.split(".");
            if (group === "reminders" || group === "tasks_view") {
                const text = english[name] ?? english[`${name}_other`];
                if (typeof text !== "string") {
                    throw new Error(`There is no text ${key}.`);
                }
                for (const [ , value ] of text.matchAll(/\{\{(\w+)\}\}/gu)) {
                    if (options[value] === undefined) {
                        throw new Error(`The text ${key} gets no ${value}.`);
                    }
                }
            }
            return [ name.replace("next-occurrence", "Next"), ...Object.values(options) ]
                .join(" | ").replaceAll(/\s/gu, " ");
        }
    };
});
vi.mock("./notification_presses.js", () => ({
    pickItemForAction: mocks.pickItemForAction, openNoteTab: mocks.openNoteTab
}));
vi.mock("./toast.js", () => ({
    default: { showError: mocks.showError, showPersistent: mocks.showPersistent }
}));
vi.mock("./task_states.js", () => ({
    getTaskStateDefinitions: mocks.getTaskStateDefinitions
}));

import { buildNote } from "../test/easy-froca.js";
import { useTimeZone } from "../test/time_zone.js";
import { readTaskLabels } from "../widgets/collections/tasks/TaskState.js";
import type { ItemPickerOptions, PickerItem } from "../widgets/dialogs/item_picker.js";
import froca from "./froca.js";
import notificationStore from "./notifications.js";
import options from "./options.js";
import { answerReminderCard, markReminderCard, type TaskCard } from "./reminder_actions.js";
import server from "./server.js";
import type { ToastOptionsWithRequiredId } from "./toast.js";
import ws from "./ws.js";

const ZONE = "Europe/Bucharest";
const CARD: TaskCard = {
    id: "trilium:reminders:a1B2c3D4e5F6g7H8i9J0",
    raisedAt: "2026-12-03 07:00:00.000Z",
    noteId: "task",
    occurrence: "2026-12-03T09:00"
};
const PROMPT_URL = `reminders/notification/${encodeURIComponent(CARD.id)}`
    + `?raisedAt=${encodeURIComponent(CARD.raisedAt)}`;
const DAILY = "RRULE:FREQ=DAILY";
/** A task that is due on a day, without a time. */
const DAY_TASK = {
    "id": "task", "title": "Pay the rent", "#due": "", "#dueDate": "2026-12-03"
};
const TASK = { ...DAY_TASK, "#dueTime": "09:00" };
const UNDO: ReminderMarkUndoRequest = { noteId: "task", labels: [], restore: [], added: [ "x1" ] };

let get: MockInstance<typeof server.get>;
let post: MockInstance<typeof server.postWithSilentErrors>;

beforeEach(() => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 3, 7, 20), toFake: [ "Date" ] });
    options.load({ reminderTimeZone: ZONE, formattingLocale: "en" });
    mocks.getTaskStateDefinitions.mockResolvedValue(DEFAULT_TASK_STATES);
    get = vi.spyOn(server, "get");
    offerMark();
    post = vi.spyOn(server, "postWithSilentErrors").mockResolvedValue({ undo: UNDO });
    vi.spyOn(froca, "reloadNotes").mockResolvedValue(undefined);
});

afterEach(() => {
    notificationStore.notifications.value = [];
    vi.useRealTimers();
    vi.restoreAllMocks();
    for (const mock of Object.values(mocks)) {
        mock.mockReset();
    }
});

describe("markReminderCard", () => {
    useTimeZone(ZONE);

    describe("the picker", () => {
        it("offers the active states below the button, with that of the task marked", async () => {
            buildNote({ ...TASK, "#taskState": "doing" });
            const anchor = document.createElement("button");
            await markReminderCard(CARD, { anchor });

            const [ button, picker ] = mocks.pickItemForAction.mock.calls[0];
            expect(button).toBe(anchor);
            expect(picker).toMatchObject({
                title: "mark_as_title", isSearchable: false,
                description: "mark_as_description | Pay the rent | Thu, Dec 3, 9:00 AM"
            });
            expect(picker.notice).toBeUndefined();
            expect(items().map(({ key, caption, icon, isCurrent }) =>
                [ key, caption, icon, isCurrent ])).toEqual(DEFAULT_TASK_STATES.map((state) =>
                [ state.name, state.title, state.icon, state.name === "doing" ]));
            const colors = items().map(({ iconClassName }) => iconClassName);
            expect(colors).toEqual(DEFAULT_TASK_STATES.map(({ color }) =>
                (color ? expect.stringContaining("use-note-color") : undefined)));
            // A task that does not repeat is told nothing but that its own state dismisses.
            expect(details()).toEqual({ doing: "mark_dismisses | 1" });
            expect(post).not.toHaveBeenCalled();
            expect(mocks.showPersistent).not.toHaveBeenCalled();
        });

        it("offers a hidden or unknown state of the task too, and searches in over ten states",
            async () => {
                const hidden = makeStates(9, { isHidden: true });
                for (const [ states, taskState, isSearchable ] of [
                    [ makeStates(9), "state1", false ], [ makeStates(10), "state1", true ],
                    [ hidden, "state3", false ], [ hidden, "gone", false ]
                ] as const) {
                    mocks.getTaskStateDefinitions.mockResolvedValue(states);
                    buildNote({ ...TASK, "#taskState": taskState });
                    await markReminderCard(CARD);
                    expect(lastPicker().isSearchable, taskState).toBe(isSearchable);
                    expect(items().filter(({ isCurrent }) => isCurrent).map(({ key }) => key))
                        .toEqual([ taskState ]);
                }
                expect(items().map(({ caption }) => caption)).toEqual([ "None", "gone" ]);
            });

        it("says what a state does to a repeating task, and when the date notifies again",
            async () => {
                buildNote({ ...TASK, "#taskRecurrence": `${DAILY};COUNT=2` });
                await markReminderCard(CARD);
                expect(details()).toEqual({
                    none: "mark_dismisses | 1",
                    done: "mark_completes | Thu, Dec 3\nNext | Fri, Dec 4, 9:00 AM",
                    cancelled: "mark_skips | Thu, Dec 3\nNext | Fri, Dec 4, 9:00 AM"
                });

                // The last repetition ends the series, and a skip uses up none.
                offerMark({ nextAt: "2026-12-03 09:30:00.000Z" });
                buildNote({ ...TASK, "#taskRecurrence": `${DAILY};COUNT=1` });
                await markReminderCard(CARD);
                const remindsAgain = "mark_reminds_again | Thu, Dec 3, 11:30 AM";
                expect(details()).toEqual({
                    none: `mark_dismisses | 1\n${remindsAgain}`,
                    doing: remindsAgain,
                    done: "mark_ends",
                    cancelled: "mark_skips | Thu, Dec 3\nNext | Fri, Dec 4, 9:00 AM",
                    maybe: remindsAgain
                });
            });

        it("completes the date of the card, and not the one that the task still has", async () => {
            buildNote({ ...TASK, "#dueDate": "2026-12-01", "#taskRecurrence": DAILY });
            await markReminderCard(CARD);
            expect(details().done).toBe("mark_completes | Thu, Dec 3\nNext | Fri, Dec 4, 9:00 AM");
            expect(lastPicker().description).toContain("Thu, Dec 3, 9:00 AM");

            // The next date counts from the day of the prompt, and not from the one of the device.
            vi.setSystemTime(Date.UTC(2026, 11, 7, 7, 20));
            offerMark({ day: "2026-12-05" });
            await markReminderCard(CARD);
            expect(details().done).toBe("mark_completes | Thu, Dec 3\nNext | Sun, Dec 6, 9:00 AM");

            // A year shows when it is not the one of that day.
            buildNote({ ...DAY_TASK, "#taskRecurrence": "RRULE:FREQ=YEARLY" });
            await markReminderCard({ ...CARD, occurrence: "2026-12-03" });
            expect(details().done).toBe("mark_completes | Thu, Dec 3\nNext | Fri, Dec 3, 2027");
            expect(lastPicker().description)
                .toBe("mark_as_description | Pay the rent | Thu, Dec 3");
        });

        it("counts the cards of the date once for every state, and names each other date with the "
            + "states that answer its card", async () => {
            offerMark({ otherCards: [
                { id: "b", raisedAt: "2026-12-03 06:50:00.000Z", occurrence: CARD.occurrence },
                { id: "c", raisedAt: "2026-12-03 07:00:00.000Z", occurrence: "2026-12-04T09:00" },
                { id: "d", raisedAt: "2026-12-03 07:00:00.000Z", occurrence: "2026-12-02T09:00" },
                { id: "e", raisedAt: "2026-12-03 07:05:00.000Z", occurrence: "2026-12-02T09:00" }
            ] });
            buildNote({ ...TASK, "#taskRecurrence": `${DAILY};COUNT=1` });
            await markReminderCard(CARD);

            expect(lastPicker().notice).toBe("mark_covers | 2");
            const earlier = "mark_also_dismisses | 2 | Wed, Dec 2";
            expect(details()).toEqual({
                none: "mark_dismisses | 2",
                done: `mark_ends\n${earlier}\nmark_also_dismisses | 1 | Fri, Dec 4`,
                cancelled: `mark_skips | Thu, Dec 3\nNext | Fri, Dec 4, 9:00 AM\n${earlier}`
            });
        });

        it("closes the task at the last date of its rule, from an earlier one", async () => {
            const labels = { ...TASK, "#dueDate": "2026-12-02",
                "#taskRecurrence": `${DAILY};UNTIL=20261203T090000` };
            buildNote(labels);
            pick("done");
            await markReminderCard(CARD);
            expect(details()).toEqual({
                none: "mark_dismisses | 1", done: "mark_ends", cancelled: "mark_ends"
            });
            const [ request ] = requests();
            expect(request.day).toBe("2026-12-03");
            expect(request.changes.map(({ name, value }) => [ name, value ])).toEqual([
                [ "dueDate", "2026-12-03" ],
                [ "taskSeries", `2026-12-02T09:00 ${DAILY};UNTIL=20261203T090000 `
                    + `2026-12-03T09:00 ${DAILY};UNTIL=20261203T090000` ],
                [ "taskCompletedDate", "2026-12-03T09:20:00+02:00" ], [ "taskState", "done" ]
            ]);
            expect(mocks.showPersistent).not.toHaveBeenCalled();
        });

        it("names the zone where the clock of the device differs at a time that it shows",
            async () => {
                buildNote({ ...TASK, "#taskRecurrence": DAILY });
                const notice = async (zone: string, card = CARD) => {
                    options.load({ reminderTimeZone: zone, formattingLocale: "en" });
                    await markReminderCard(card);
                    return lastPicker().notice;
                };
                expect(await notice("Asia/Tokyo")).toBe("mark_zone | Asia/Tokyo");
                expect(lastPicker().description)
                    .toBe("mark_as_description | Pay the rent | Thu, Dec 3, 9:00 AM");
                // The same clock under another name.
                expect(await notice("Europe/Athens")).toBeUndefined();
                expect(await notice("")).toBeUndefined();

                // Without a notice, the time of the card has the zone beside it.
                buildNote(TASK);
                expect(await notice("Asia/Tokyo")).toBeUndefined();
                expect(lastPicker().description).toBe(
                    "mark_as_description | Pay the rent | Thu, Dec 3, 9:00 AM (Asia/Tokyo)");

                // A date without a time has no clock, unlike the time of its next notification.
                buildNote({ ...DAY_TASK, "#taskRecurrence": DAILY });
                const day = { ...CARD, occurrence: "2026-12-03" };
                expect(await notice("Asia/Tokyo", day)).toBeUndefined();
                offerMark({ nextAt: "2026-12-03 09:30:00.000Z" });
                expect(await notice("Asia/Tokyo", day)).toBe("mark_zone | Asia/Tokyo");
                expect(details().doing).toBe("mark_reminds_again | Thu, Dec 3, 6:30 PM");

                // Phoenix keeps its clock when Denver goes back, so only the next date differs.
                process.env.TZ = "America/Phoenix";
                buildNote({ ...TASK, "#dueDate": "2026-03-07", "#taskRecurrence": DAILY });
                offerMark({ day: "2026-03-07" });
                expect(await notice("America/Denver", { ...CARD, occurrence: "2026-03-07T09:00" }))
                    .toBe("mark_zone | America/Denver");
                process.env.TZ = ZONE;
            });
    });

    describe("a card that takes no state", () => {
        it("gets a message that opens the task, and no picker", async () => {
            buildNote(TASK);
            get.mockResolvedValue({ snooze: "10m", asksForReschedule: false, isEntryDate: false });
            await markReminderCard(CARD);

            expect(mocks.pickItemForAction).not.toHaveBeenCalled();
            expect(post).not.toHaveBeenCalled();
            const message = lastToast();
            expect(message).toMatchObject({ title: "Pay the rent", message: "mark_gone" });
            const [ button ] = message.buttons ?? [];
            expect(button.text).toBe("open_task");
            const dismissToast = vi.fn();
            button.onClick({ dismissToast });
            expect(dismissToast).toHaveBeenCalledOnce();
            expect(mocks.openNoteTab).toHaveBeenCalledExactlyOnceWith("task");
        });

        it("is one that a newer card replaced, or whose task is gone", async () => {
            buildNote(TASK);
            notificationStore.notifications.value = [ shown(CARD.raisedAt) ];
            await markReminderCard(CARD);
            expect(mocks.pickItemForAction).toHaveBeenCalledOnce();

            // The newer one comes while the prompt loads.
            mocks.pickItemForAction.mockClear();
            get.mockImplementation(async () => {
                notificationStore.notifications.value = [ shown("2026-12-04 07:00:00.000Z") ];
                return promptWith({});
            });
            await markReminderCard(CARD);
            expect(lastToast().message).toBe("mark_gone");

            // A window that lacks the card, or has an older one, is behind the prompt.
            get.mockResolvedValue(promptWith({}));
            const another = { ...shown("2026-12-04 07:00:00.000Z"), id: "another" };
            for (const list of [ [], [ shown("2026-12-02 07:00:00.000Z") ], [ another ] ]) {
                notificationStore.notifications.value = list;
                await markReminderCard(CARD);
            }
            expect(mocks.showPersistent).toHaveBeenCalledOnce();
            expect(mocks.pickItemForAction).toHaveBeenCalledTimes(3);

            mocks.pickItemForAction.mockClear();
            vi.spyOn(froca, "getNote").mockResolvedValue(null);
            await markReminderCard({ ...CARD, noteId: "deletedTask" });
            expect(lastToast()).toMatchObject({ message: "mark_gone", title: undefined });
            expect(lastToast().buttons).toBeUndefined();
            // The task is read without an error for a missing one.
            expect(vi.mocked(froca.getNote).mock.calls)
                .toEqual([ [ "deletedTask", true ], [ "deletedTask", true ] ]);
            expect(mocks.pickItemForAction).not.toHaveBeenCalled();
        });
    });

    describe("the prompt", () => {
        it("is asked for the generation of the press, and the labels are read once froca has "
            + "caught up", async () => {
            buildNote(TASK);
            let catchUp = () => {};
            vi.spyOn(ws, "waitForMaxKnownEntityChangeId").mockReturnValue(
                new Promise((resolve) => {
                    catchUp = () => resolve();
                }));
            const press = markReminderCard(CARD);
            await vi.waitFor(() => expect(ws.waitForMaxKnownEntityChangeId).toHaveBeenCalled());
            expect(get).toHaveBeenCalledExactlyOnceWith(PROMPT_URL, undefined, undefined,
                { silentBadRequest: true, silentNotFound: true, silentConflict: true });
            await flush();
            expect(mocks.pickItemForAction).not.toHaveBeenCalled();

            buildNote({ ...TASK, "title": "Pay the bill", "#taskState": "maybe" });
            catchUp();
            await press;
            expect(lastPicker().description).toContain("Pay the bill");
            expect(items().find(({ isCurrent }) => isCurrent)?.key).toBe("maybe");
        });

        it("waits two seconds at most for froca, and takes no other press meanwhile", async () => {
            vi.useFakeTimers({ now: Date.UTC(2026, 11, 3, 7, 20) });
            buildNote(TASK);
            vi.spyOn(ws, "waitForMaxKnownEntityChangeId").mockReturnValue(new Promise(() => {}));
            const presses = [ markReminderCard(CARD), markReminderCard(CARD) ];
            await vi.advanceTimersByTimeAsync(1999);
            expect(mocks.pickItemForAction).not.toHaveBeenCalled();
            await vi.advanceTimersByTimeAsync(1);
            await Promise.all(presses);
            expect(mocks.pickItemForAction).toHaveBeenCalledOnce();
            expect(get).toHaveBeenCalledOnce();
        });

        it("asks again for a press while a picker is open, and not while the answer is sent",
            async () => {
                buildNote(TASK);
                // A dialog under the toast of the same card, or one that never opens.
                mocks.pickItemForAction.mockReturnValueOnce(new Promise(() => {}));
                void markReminderCard(CARD);
                await vi.waitFor(() => expect(mocks.pickItemForAction).toHaveBeenCalledOnce());

                let answer = () => {};
                post.mockReturnValueOnce(new Promise((resolve) => {
                    answer = () => resolve({ undo: UNDO });
                }));
                pick("done");
                const press = markReminderCard(CARD);
                await vi.waitFor(() => expect(post).toHaveBeenCalledOnce());
                await markReminderCard(CARD);
                expect(get).toHaveBeenCalledTimes(2);
                answer();
                await press;
                await markReminderCard(CARD);
                expect(get).toHaveBeenCalledTimes(3);
            });

        it("opens for the last press, and not after an answer to its card", async () => {
            const other = {
                ...CARD, id: "trilium:reminders:b1B2c3D4e5F6g7H8i9J0", noteId: "other"
            };
            buildNote(TASK);
            buildNote({ ...TASK, id: "other", title: "Call the bank" });
            const press = async (second: () => Promise<void>, isFirstSlow = true) => {
                mocks.pickItemForAction.mockClear();
                const answers: (() => void)[] = [];
                get.mockImplementation(() => new Promise((resolve) => {
                    answers.push(() => resolve(promptWith({})));
                }));
                const first = markReminderCard(CARD);
                await vi.waitFor(() => expect(answers).toHaveLength(1));
                const later = second();
                await vi.waitFor(() => expect(mocks.pickItemForAction.mock.calls.length
                    + answers.length).toBe(2));
                const ends = [
                    { answer: answers[0], end: first }, { answer: answers[1], end: later }
                ];
                for (const { answer, end } of isFirstSlow ? ends.toReversed() : ends) {
                    answer?.();
                    await end;
                }
                return mocks.pickItemForAction.mock.calls.map(([ , { title, description } ]) =>
                    description?.split(" | ")[1] ?? title);
            };
            expect(await press(() => markReminderCard(other))).toEqual([ "Call the bank" ]);
            expect(await press(() => markReminderCard(other), false)).toEqual([ "Call the bank" ]);
            expect(await press(() => answerReminderCard(other, "snooze")))
                .toEqual([ "snooze_title" ]);
            expect(await press(() => answerReminderCard(CARD, "dismiss"))).toEqual([]);
            expect(mocks.showPersistent).not.toHaveBeenCalled();
            expect(await press(() => answerReminderCard(other, "dismiss")))
                .toEqual([ "Pay the rent" ]);
        });

        it("that is refused shows the message of the code, once", async () => {
            buildNote(TASK);
            get.mockRejectedValue(JSON.stringify({ code: "read-only" }));
            await markReminderCard(CARD);
            expect(mocks.showError).toHaveBeenCalledExactlyOnceWith("read_only");
            expect(mocks.pickItemForAction).not.toHaveBeenCalled();
            // A failed press does not block the next one.
            await markReminderCard(CARD);
            expect(mocks.showError).toHaveBeenCalledTimes(2);
        });
    });

    describe("a pick", () => {
        it("sends the plan that its item showed, completed at the time of the pick", async () => {
            const otherCards = [
                { id: "b", raisedAt: "2026-12-03 06:50:00.000Z", occurrence: CARD.occurrence },
                { id: "c", raisedAt: "2026-12-03 07:00:00.000Z", occurrence: "2026-12-04T09:00" }
            ];
            offerMark({ otherCards, nextAt: "2026-12-03 09:30:00.000Z" });
            const task = buildNote(TASK);
            const labels = readTaskLabels(task);
            pick("done", () => vi.setSystemTime(Date.UTC(2026, 11, 3, 7, 45)));
            await markReminderCard(CARD);
            pick("doing");
            await markReminderCard(CARD);
            offerMark();
            pick("doing");
            await markReminderCard(CARD);

            const base = {
                id: CARD.id, raisedAt: CARD.raisedAt, labels,
                from: { id: "_taskStateNone", name: "none", isCompleted: false },
                otherCards: [ { id: "b", raisedAt: "2026-12-03 06:50:00.000Z" },
                    { id: "c", raisedAt: "2026-12-03 07:00:00.000Z" } ]
            };
            const doing = {
                to: { id: "_taskStateDoing", name: "doing", isCompleted: false },
                changes: [ { name: "taskCompletedDate", value: null },
                    { name: "taskState", value: "doing" } ]
            };
            expect(requests()).toEqual([
                {
                    ...base, to: { id: "_taskStateDone", name: "done", isCompleted: true },
                    changes: [ { name: "taskCompletedDate", value: "2026-12-03T09:45:00+02:00" },
                        { name: "taskState", value: "done" } ]
                },
                { ...base, ...doing, nextAt: "2026-12-03 09:30:00.000Z" },
                { ...base, ...doing, otherCards: [], nextAt: null }
            ]);
            expect(mocks.showPersistent).not.toHaveBeenCalled();
            expect(mocks.showError).not.toHaveBeenCalled();
        });

        it("of the state that the task has sends its labels, and no change", async () => {
            const task = buildNote({ ...TASK, "#taskState": "doing", "#taskRecurrence": DAILY });
            pick("doing");
            await markReminderCard(CARD);
            expect(requests()).toEqual([ expect.objectContaining({
                changes: [], nextAt: null, labels: readTaskLabels(task)
            }) ]);
            expect(requests()[0]).not.toHaveProperty("day");
        });

        it("that moves the task sends the day, and shows the next date with an Undo", async () => {
            // The state and the date of completion of the list stay masked.
            buildNote({
                "title": "List", "#taskCompletedDate(inheritable)": "2026-11-01",
                "children": [ { ...TASK, "#taskRecurrence": DAILY } ]
            });
            const onUndone = vi.fn();
            pick("done");
            await markReminderCard(CARD, { onUndone });

            const [ request ] = requests();
            expect(request.day).toBe("2026-12-03");
            expect(request).not.toHaveProperty("nextAt");
            expect(request.changes.map(({ name }) => name)).toEqual([
                "dueDate", "taskSeries", "taskCompletedDate", "taskState" ]);
            expect(request.changes[0].value).toBe("2026-12-04");
            expect(request.changes[2].value).toBe("");

            const message = lastToast();
            expect(message).toMatchObject({
                title: "Pay the rent", message: "mark_moved | Fri, Dec 4, 9:00 AM", timeout: 10_000
            });
            await undo(message);
            expect(post).toHaveBeenLastCalledWith("reminders/mark/undo", UNDO);
            expect(onUndone).toHaveBeenCalledOnce();
            expect(mocks.showPersistent).toHaveBeenCalledOnce();
            expect(mocks.showError).not.toHaveBeenCalled();
        });

        it("names the zone after the next time, on a device with another clock", async () => {
            options.load({ reminderTimeZone: "Asia/Tokyo", formattingLocale: "en" });
            buildNote({ ...TASK, "#taskRecurrence": DAILY });
            pick("done");
            await markReminderCard(CARD);
            expect(lastToast().message).toBe("mark_moved | Fri, Dec 4, 9:00 AM (Asia/Tokyo)");

            buildNote({ ...DAY_TASK, "#taskRecurrence": DAILY });
            pick("done");
            await markReminderCard({ ...CARD, occurrence: "2026-12-03" });
            expect(lastToast().message).toBe("mark_moved | Fri, Dec 4");

            buildNote({ ...DAY_TASK, "#taskRecurrence": "RRULE:FREQ=YEARLY" });
            pick("done");
            await markReminderCard({ ...CARD, occurrence: "2026-12-03" });
            expect(lastToast().message).toBe("mark_moved | Fri, Dec 3, 2027");
        });

        it("that is out of date asks again with the new choices", async () => {
            buildNote({ ...TASK, "#taskRecurrence": DAILY });
            refuse("stale");
            // A window without live updates has only what it loads.
            vi.mocked(froca.reloadNotes).mockImplementation(async () => {
                buildNote({ ...TASK, "#taskRecurrence": `${DAILY};INTERVAL=2` });
            });
            pick("done");
            pick("done");
            const anchor = document.createElement("button");
            const onUndone = vi.fn();
            await markReminderCard(CARD, { anchor, onUndone });
            expect(mocks.pickItemForAction.mock.calls.map(([ button ]) => button))
                .toEqual([ anchor, anchor ]);
            await undo(lastToast());
            expect(onUndone).toHaveBeenCalledOnce();

            const notices = mocks.pickItemForAction.mock.calls.map(([ , { notice } ]) => notice);
            expect(notices).toEqual([ undefined, "mark_choose_again" ]);
            expect(details().done).toBe("mark_completes | Thu, Dec 3\nNext | Sat, Dec 5, 9:00 AM");
            expect(get.mock.calls.map(([ url ]) => url)).toEqual([ PROMPT_URL, PROMPT_URL ]);
            expect(requests().map(({ changes }) => changes[0].value))
                .toEqual([ "2026-12-04", "2026-12-05" ]);
            expect(froca.reloadNotes).toHaveBeenCalledExactlyOnceWith([ "task" ]);
            expect(mocks.showError).not.toHaveBeenCalled();

            // Closing the second picker sends nothing.
            post.mockClear();
            refuse("stale");
            pick("done");
            await markReminderCard(CARD);
            expect(post).toHaveBeenCalledOnce();
        });

        it("that is out of date asks again as often as the choices change", async () => {
            const setState = (state: string) =>
                () => void buildNote({ ...TASK, "#taskState": state });
            buildNote(TASK);
            refuse("stale");
            refuse("stale");
            pick("done", setState("maybe"));
            pick("done", setState("doing"));
            pick("done");
            await markReminderCard(CARD);
            expect(requests().map(({ from }) => from.name)).toEqual([ "none", "maybe", "doing" ]);
            expect(mocks.pickItemForAction.mock.calls.map(([ , { notice } ]) => notice))
                .toEqual([ undefined, "mark_choose_again", "mark_choose_again" ]);
            expect(mocks.showPersistent).not.toHaveBeenCalled();
            expect(mocks.showError).not.toHaveBeenCalled();
        });

        it("that is out of date shows a message where this window sees no change", async () => {
            buildNote(TASK);
            refuse("stale");
            pick("done");
            await markReminderCard(CARD);
            expect(mocks.pickItemForAction).toHaveBeenCalledOnce();
            expect(lastToast()).toMatchObject({ title: "Pay the rent", message: "answer_failed" });

            // The connection is lost before the task loads again.
            refuse("stale");
            vi.mocked(froca.reloadNotes).mockRejectedValueOnce("rejected by browser");
            pick("done", () => get.mockRejectedValue("rejected by browser"));
            await markReminderCard(CARD);
            expect(mocks.showError).toHaveBeenCalledExactlyOnceWith("answer_failed");
        });

        it("that is out of date with its card, or after another press, shows a message, and no "
            + "picker", async () => {
            buildNote(TASK);
            refuse("stale");
            pick("done", () => get.mockResolvedValue({
                snooze: "10m", asksForReschedule: false, isEntryDate: false
            }));
            await markReminderCard(CARD);
            expect(mocks.pickItemForAction).toHaveBeenCalledOnce();
            expect(lastToast().message).toBe("mark_gone");

            mocks.showPersistent.mockClear();
            offerMark();
            refuse("stale");
            pick("done", () => void answerReminderCard(CARD, "snooze"));
            await markReminderCard(CARD);
            expect(lastPicker().title).toBe("snooze_title");
            // The card still takes a state.
            expect(lastToast()).toMatchObject({ title: "Pay the rent", message: "answer_failed" });
        });

        it("that is refused for another reason shows the message of the code", async () => {
            buildNote(TASK);
            refuse("read-only");
            pick("done");
            await markReminderCard(CARD);
            expect(mocks.showError).toHaveBeenCalledExactlyOnceWith("read_only");
            expect(get).toHaveBeenCalledOnce();
        });

        it("without an answer reads the prompt again, and says what holds", async () => {
            buildNote(TASK);
            const loseAnswer = async (readAgain: () => void) => {
                mocks.showError.mockClear();
                mocks.showPersistent.mockClear();
                offerMark();
                post.mockRejectedValueOnce("rejected by browser");
                pick("done", readAgain);
                await markReminderCard(CARD);
                return [ ...mocks.showError.mock.calls.flat(),
                    ...mocks.showPersistent.mock.calls.map(([ { message } ]) => message) ];
            };
            // The card still waits, so nothing was written.
            expect(await loseAnswer(() => {})).toEqual([ "answer_failed" ]);
            expect(get).toHaveBeenLastCalledWith(PROMPT_URL, undefined, undefined, {
                silentBadRequest: true, silentNotFound: true, silentConflict: true,
                silentAllErrors: true
            });
            expect(await loseAnswer(() => get.mockResolvedValue({
                snooze: "10m", asksForReschedule: false, isEntryDate: false
            }))).toEqual([ "mark_gone" ]);
            expect(await loseAnswer(() => get.mockRejectedValue("rejected by browser")))
                .toEqual([ "mark_unsure" ]);
            expect(mocks.pickItemForAction).toHaveBeenCalledTimes(3);
        });

        it("passes on any other failure", async () => {
            buildNote(TASK);
            mocks.pickItemForAction.mockRejectedValueOnce(new Error("The picker failed"));
            await expect(markReminderCard(CARD)).rejects.toThrow("The picker failed");
        });
    });

    describe("an Undo", () => {
        it("says why the task was not restored, and reads the list again", async () => {
            buildNote({ ...TASK, "#taskRecurrence": DAILY });
            const onUndone = vi.fn();
            pick("done");
            await markReminderCard(CARD, { onUndone });
            const move = lastToast();

            const refusals: [ unknown, string ][] = [
                [ JSON.stringify({ code: "stale" }), "mark_not_restored" ],
                [ "rejected by browser", "mark_unsure" ]
            ];
            for (const [ reason, message ] of refusals) {
                post.mockRejectedValueOnce(reason);
                await undo(move);
                expect(lastToast()).toMatchObject({ title: "Pay the rent", message });
                expect(lastToast().buttons?.map(({ text }) => text)).toEqual([ "open_task" ]);
            }
            expect(mocks.showError).not.toHaveBeenCalled();
            mocks.showPersistent.mockClear();
            refuse("read-only");
            await undo(move);
            expect(mocks.showError).toHaveBeenCalledExactlyOnceWith("read_only");
            expect(mocks.showPersistent).not.toHaveBeenCalled();
            expect(onUndone).toHaveBeenCalledTimes(3);
        });
    });
});

/** The prompt of a card that takes a state. */
function promptWith(mark: Partial<ReminderMarkInfo>): ReminderPromptInfo {
    return {
        class: "due", snooze: "10m", asksForReschedule: false, isEntryDate: false,
        mark: { day: "2026-12-03", otherCards: [], ...mark }
    };
}

function offerMark(mark: Partial<ReminderMarkInfo> = {}) {
    get.mockResolvedValue(promptWith(mark));
}

/** Refuses the next request with a code. */
function refuse(code: string) {
    post.mockRejectedValueOnce(JSON.stringify({ code }));
}

/** Picks the state `name` in the next picker, after `onOpen()`. */
function pick(name: string, onOpen = () => {}) {
    mocks.pickItemForAction.mockImplementationOnce(async (_actionButton, { items: offered }) => {
        onOpen();
        return (offered as PickerItem[]).find(({ key }) => key === name) ?? null;
    });
}

function lastPicker(): ItemPickerOptions {
    const picker = mocks.pickItemForAction.mock.lastCall?.[1];
    if (!picker) {
        throw new Error("No picker was opened.");
    }
    return picker;
}

function items() {
    return lastPicker().items as PickerItem[];
}

/** The second lines of the last picker by the names of their states. */
function details() {
    return Object.fromEntries(items().flatMap(({ key, detail }) =>
        (detail === undefined ? [] : [ [ key, detail ] ])));
}

function requests() {
    return post.mock.calls.filter(([ url ]) => url === "reminders/mark")
        .map(([ , body ]) => body as ReminderMarkRequest);
}

function lastToast(): ToastOptionsWithRequiredId {
    const options = mocks.showPersistent.mock.lastCall?.[0];
    if (!options) {
        throw new Error("No toast was shown.");
    }
    return options;
}

/** Presses the _Undo_ of the message about a move. */
async function undo({ buttons }: ToastOptionsWithRequiredId) {
    buttons?.[0].onClick({ dismissToast: () => {} });
    await flush();
}

/** The card of the store, in the generation of `raisedAt`. */
function shown(raisedAt: string) {
    return { id: CARD.id, raisedAt } as TriliumNotification;
}

/** _None_ and more states, of which the first is `state1`. */
function makeStates(count: number, overrides: Partial<TaskStateDef> = {}): TaskStateDef[] {
    const [ none ] = DEFAULT_TASK_STATES;
    return [ none, ...Array.from({ length: count }, (_, index) => ({
        name: `state${index + 1}`, title: `State ${index + 1}`, markdownSymbol: "",
        isCompleted: false, icon: "bx bx-time", ...overrides
    })) ];
}

/** Waits for the requests that are pending. */
function flush() {
    return new Promise((resolve) => setTimeout(resolve, 0));
}
