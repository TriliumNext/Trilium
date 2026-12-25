import type { Calendar as FullCalendar, CalendarOptions } from "fullcalendar";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";

import { renderInto } from "../../../test/render";
import Calendar from "./calendar";

const { made } = vi.hoisted(() => ({
    made: [] as { element: HTMLElement; options: unknown; calls: unknown[][] }[]
}));
vi.mock("fullcalendar", () => ({
    Calendar: class {
        calls: unknown[][] = [];
        constructor(public element: HTMLElement, public options: unknown) { made.push(this); }
        render() { this.calls.push([ "render" ]); }
        resetOptions(options: unknown) { this.calls.push([ "resetOptions", options ]); }
        destroy() { this.calls.push([ "destroy" ]); }
    }
}));

afterEach(() => { made.length = 0; });

it("keeps one calendar for as long as it is drawn, and hands it the changed options", () => {
    const calendarRef = { current: null as FullCalendar | null };
    const vnode = (options: CalendarOptions) =>
        <Calendar calendarRef={calendarRef} {...options} />;
    const container = renderInto(vnode({ firstDay: 1 }));
    expect(made).toHaveLength(1);
    const [ calendar ] = made;
    expect(calendarRef.current).toBe(calendar);
    expect(calendar.element).toBe(container.querySelector(".calendar-container"));
    expect(calendar.options).toEqual({ firstDay: 1 });
    expect(calendar.calls[0]).toEqual([ "render" ]);

    act(() => render(vnode({ firstDay: 0 }), container));
    expect(made).toHaveLength(1);
    expect(calendar.calls.at(-1)).toEqual([ "resetOptions", { firstDay: 0 } ]);

    act(() => render(null, container));
    expect(calendar.calls.at(-1)).toEqual([ "destroy" ]);
});
