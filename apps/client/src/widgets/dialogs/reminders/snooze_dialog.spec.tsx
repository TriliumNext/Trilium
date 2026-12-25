import { parseLocalDate } from "@triliumnext/commons/src/lib/reminders/local_time.js";
import { Modal as BootstrapModal } from "bootstrap";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import Component from "../../../components/component";
import options from "../../../services/options";
import { renderInto } from "../../../test/render";
import type { PickedDuration } from "../../react/DurationPicker";
import { registerOpenPopup } from "../../react/open_popups";
import { ParentComponent } from "../../react/react_utils";
import SnoozeReminderDialog, {
    type SnoozeDialogOptions, toPickedDuration, toSnoozeDuration
} from "./snooze_dialog";

vi.mock("../../../services/i18n", () => ({
    t: (key: string) => key
}));

const initialDevice = window.glob.device;
const initialZone = options.get("reminderTimeZone");

beforeEach(() => {
    document.body.classList.add("motion-disabled");
    // The specs dispatch `hidden.bs.modal` themselves: Bootstrap ends its transitions on timers.
    vi.spyOn(BootstrapModal.prototype, "show").mockImplementation(() => {});
    vi.spyOn(BootstrapModal.prototype, "hide").mockImplementation(() => {});
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.classList.remove("motion-disabled");
    window.glob.device = initialDevice;
    options.set("reminderTimeZone", initialZone);
});

describe("toPickedDuration", () => {
    it("shows a duration in the largest unit that it fills exactly", () => {
        const cases: [ string, PickedDuration ][] = [
            [ "45m", { amount: 45, unit: "minutes" } ],
            [ "60m", { amount: 1, unit: "hours" } ],
            [ "2h", { amount: 2, unit: "hours" } ],
            [ "23h", { amount: 23, unit: "hours" } ],
            [ "24h", { amount: 1, unit: "days" } ],
            [ "1d", { amount: 1, unit: "days" } ],
            [ "31d", { amount: 31, unit: "days" } ]
        ];
        for (const [ text, picked ] of cases) {
            expect(toPickedDuration(text), text).toEqual(picked);
        }
    });

    it("shows another duration as the nearest amount of the first unit whose range is long "
        + "enough", () => {
        const cases: [ string, PickedDuration ][] = [
            [ "61m", { amount: 1, unit: "hours" } ],
            [ "90m", { amount: 2, unit: "hours" } ],
            [ "23h 30m", { amount: 24, unit: "hours" } ],
            [ "1d 2h", { amount: 1, unit: "days" } ],
            [ "1d 12h", { amount: 2, unit: "days" } ],
            [ "32d", { amount: 1, unit: "months" } ],
            [ "50d", { amount: 2, unit: "months" } ],
            [ "366d", { amount: 12, unit: "months" } ]
        ];
        for (const [ text, picked ] of cases) {
            expect(toPickedDuration(text), text).toEqual(picked);
        }
    });

    it("starts from 10 minutes for a duration that does not read", () => {
        for (const text of [ "", "soon", "0m", "367d" ]) {
            expect(toPickedDuration(text), text).toEqual({ amount: 10, unit: "minutes" });
        }
    });
});

describe("toSnoozeDuration", () => {
    it("writes minutes, hours and days as a reminder does", () => {
        const today = day("2027-03-16");
        expect(toSnoozeDuration({ amount: 60, unit: "minutes" }, today)).toBe("60m");
        expect(toSnoozeDuration({ amount: 5, unit: "hours" }, today)).toBe("5h");
        expect(toSnoozeDuration({ amount: 31, unit: "days" }, today)).toBe("31d");
    });

    it("sends months as the days to the same day of the month, or the last of a shorter one",
        () => {
            expect(toSnoozeDuration({ amount: 1, unit: "months" }, day("2027-03-16"))).toBe("31d");
            expect(toSnoozeDuration({ amount: 1, unit: "months" }, day("2027-01-31"))).toBe("28d");
            expect(toSnoozeDuration({ amount: 1, unit: "months" }, day("2028-01-31"))).toBe("29d");
            expect(toSnoozeDuration({ amount: 12, unit: "months" }, day("2027-03-16")))
                .toBe("366d");
        });
});

describe("SnoozeReminderDialog", () => {
    it("closes the open popups, and starts the field from the duration given", async () => {
        const { container, open } = renderDialog();
        // An open popup, such as the panel of the bell where Snooze was pressed.
        const closePopup = vi.fn();
        const unregister = registerOpenPopup(closePopup);
        await open({ duration: "2h" });
        unregister();
        expect(closePopup).toHaveBeenCalledOnce();
        expect(container.querySelector(".modal-title")?.textContent)
            .toBe("reminders.snooze_title");
        expect(amountBox(container)?.value).toBe("2");
        expect(container.querySelector(".duration-picker")).toBeNull();
        expect([ ...container.querySelectorAll(".modal-footer button") ].map(labelOf))
            .toEqual([ "modal.cancel", "reminders.snooze" ]);
    });

    it("focuses the amount once shown, selected, and opens the picker", async () => {
        const { container, open } = renderDialog();
        await open({ duration: "15m" });
        const select = vi.spyOn(HTMLInputElement.prototype, "select");
        await act(async () => {
            container.querySelector(".modal")?.dispatchEvent(new Event("shown.bs.modal"));
        });
        const box = amountBox(container);
        expect(document.activeElement).toBe(box);
        expect(select.mock.contexts).toEqual([ box ]);
        expect(container.querySelector(".duration-input-button")?.getAttribute("aria-expanded"))
            .toBe("true");
    });

    it("reports the duration of the field at Snooze", async () => {
        const { container, open } = renderDialog();
        const request = await open({ duration: "15m" });
        await act(async () => {
            const box = amountBox(container);
            if (box) {
                box.value = "40";
                box.dispatchEvent(new Event("input", { bubbles: true }));
            }
        });
        await submit(container);
        expect(request.callback).not.toHaveBeenCalled();
        await hide(container);
        expect(request.callback).toHaveBeenCalledExactlyOnceWith("40m");
    });

    it("reports nothing when it is canceled or closed", async () => {
        const { container, open } = renderDialog();
        const canceled = await open({ duration: "15m" });
        await act(async () => footerButton(container, "modal.cancel")?.click());
        await hide(container);
        const closed = await open({ duration: "15m" });
        await hide(container);
        expect(canceled.callback).toHaveBeenCalledExactlyOnceWith(null);
        expect(closed.callback).toHaveBeenCalledExactlyOnceWith(null);
    });

    it("reports nothing for a request that another one replaces", async () => {
        const { container, open } = renderDialog();
        const first = await open({ duration: "15m" });
        const second = await open({ duration: "3d" });
        expect(first.callback).toHaveBeenCalledExactlyOnceWith(null);
        expect(amountBox(container)?.value).toBe("3");
        await submit(container);
        await hide(container);
        expect(second.callback).toHaveBeenCalledExactlyOnceWith("3d");
    });

    it("counts months from today on the clock of the reminder zone", async () => {
        // 31 January in UTC and in Bucharest, and still 30 January in New York.
        vi.useFakeTimers({ now: Date.UTC(2027, 0, 31, 3, 0), toFake: [ "Date" ] });
        options.set("reminderTimeZone", "America/New_York");
        const { container, open } = renderDialog();
        const request = await open({ duration: "1d" });
        await act(async () => {
            const unit = container.querySelector<HTMLSelectElement>(".duration-input select");
            if (unit) {
                unit.value = "months";
                unit.dispatchEvent(new Event("change", { bubbles: true }));
            }
        });
        await submit(container);
        await hide(container);
        // From 30 January to 28 February. From 31 January, it would be 28 days.
        expect(request.callback).toHaveBeenCalledExactlyOnceWith("29d");
    });

    it("shows the duration picker itself on mobile", async () => {
        window.glob.device = "mobile";
        const { container, open } = renderDialog();
        const request = await open({ duration: "90m" });
        expect(container.querySelector(".duration-input")).toBeNull();
        const columns = [ ...container.querySelectorAll(".modal .duration-picker .picker-column") ];
        expect(columns.map((column) => column.getAttribute("aria-valuetext")))
            .toEqual([ "2", "duration_picker.hours" ]);

        await act(async () => columns[0]?.querySelector<HTMLElement>("[data-picker-offset='5']")
            ?.click());
        await submit(container);
        await hide(container);
        expect(request.callback).toHaveBeenCalledExactlyOnceWith("6h");
    });
});

/** Renders the dialog, with a function that opens it. */
function renderDialog() {
    const host = new Component();
    const container = renderInto(
        <ParentComponent.Provider value={host}>
            <SnoozeReminderDialog />
        </ParentComponent.Provider>
    );
    async function open(request: Omit<SnoozeDialogOptions, "callback">) {
        const opened: SnoozeDialogOptions = { ...request, callback: vi.fn() };
        await act(async () => {
            await host.handleEventInChildren("showSnoozeReminderDialog", opened);
        });
        return opened;
    }
    return { container, open };
}

/** Submits the form with Snooze, and waits until the dialog has drawn what the submit changed. */
async function submit(container: HTMLElement) {
    const form = container.querySelector("form");
    const snooze = footerButton(container, "reminders.snooze");
    if (!form || !snooze) throw new Error("The dialog has no form or no Snooze button.");
    await act(async () => {
        form.requestSubmit(snooze);
        await new Promise((resolve) => requestAnimationFrame(resolve));
        await new Promise((resolve) => setTimeout(resolve));
    });
}

/** Ends the hiding of the dialog, as Bootstrap does after its transition. */
async function hide(container: HTMLElement) {
    await act(async () => {
        container.querySelector(".modal")?.dispatchEvent(new Event("hidden.bs.modal"));
    });
}

function amountBox(container: HTMLElement) {
    return container.querySelector<HTMLInputElement>(".duration-input input");
}

function footerButton(container: HTMLElement, label: string) {
    return [ ...container.querySelectorAll<HTMLButtonElement>(".modal-footer button") ]
        .find((button) => labelOf(button) === label);
}

/** The text of a button, without the keys of its shortcut after it. */
function labelOf(button: Element) {
    return button.firstChild?.textContent;
}

function day(text: string) {
    const parsed = parseLocalDate(text);
    if (parsed === null) {
        throw new Error(`Not a date: ${text}`);
    }
    return parsed;
}
