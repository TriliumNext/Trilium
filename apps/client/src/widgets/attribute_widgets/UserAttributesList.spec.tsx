import { ComponentChildren, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type FNote from "../../entities/fnote";
import options from "../../services/options";
import UserAttributesDisplay from "./UserAttributesList";

// i18next is never initialised under test, so every label would read as undefined.
vi.mock("../../services/i18n", () => ({ t: (key: string) => key }));

/** A note carrying the given labels, each defined and promoted. */
function noteWith(labels: Record<string, string[]>) {
    return {
        noteId: "card1",
        getAttributeDefinitions: () => Object.keys(labels).map((name) => ({
            name: `label:${name}`,
            getDefinition: () => ({ isPromoted: true, labelType: "text" })
        })),
        getLabels: (name: string) => (labels[name] ?? []).map((value) => ({ value })),
        getRelations: () => []
    } as unknown as FNote;
}

const NOTE = noteWith({ dueDate: [ "2026-01-01" ], owner: [ "Ada" ], stage: [ "Doing" ] });

describe("UserAttributesDisplay", () => {
    let container: HTMLElement;

    beforeEach(() => {
        container = document.body.appendChild(document.createElement("div"));
    });

    afterEach(() => {
        render(null, container);
        container.remove();
    });

    it("draws every defined attribute, in the order the definitions stand in", () => {
        draw();

        expect(values()).toEqual([ "2026-01-01", "Ada", "Doing" ]);
    });

    it("draws only what it is told to, in the order it is given them", () => {
        draw({ shownAttributes: [ "stage", "dueDate" ] });

        expect(values()).toEqual([ "Doing", "2026-01-01" ]);
    });

    it("draws nothing where nothing is to be shown", () => {
        draw({ shownAttributes: [] });

        expect(container.querySelector(".user-attributes")).toBeNull();
    });

    it("draws a caller's badges before the attributes, and without them", () => {
        draw({ shownAttributes: [ "stage" ], badges: <span className="marker">!</span> });
        expect([ ...(container.querySelector(".user-attributes")?.children ?? []) ]
            .map(child => child.className)).toEqual([ "marker", "user-attribute type-label text" ]);

        // The row is what carries a badge, so it stands even where no attribute would raise it.
        draw({ shownAttributes: [], badges: <span className="marker">!</span> });
        expect(container.querySelector(".user-attributes .marker")).not.toBeNull();
    });

    /** The values of one attribute belong together wherever the attribute is placed. */
    it("keeps the values of one attribute together", () => {
        const note = noteWith({ tag: [ "red", "green" ], owner: [ "Ada" ] });

        draw({ note, shownAttributes: [ "owner", "tag" ] });

        expect(values()).toEqual([ "Ada", "red", "green" ]);
    });

    it("draws an attribute whose name contains a colon under the full colon-carrying name", () => {
        const note = noteWith({ "sometool:parameter": [ "value1" ] });

        draw({ note });

        expect(values()).toEqual([ "value1" ]);
    });

    it("leaves out what it is told to ignore, whichever way it is ordered", () => {
        draw({ ignoredAttributes: [ "stage" ], shownAttributes: [ "stage", "owner" ] });

        expect(values()).toEqual([ "Ada" ]);
    });

    /** The reader arranges the attributes while the items are on screen. */
    it("draws them afresh when what is to be shown changes", () => {
        draw({ shownAttributes: [ "owner" ] });
        expect(values()).toEqual([ "Ada" ]);

        draw({ shownAttributes: [ "stage", "owner" ] });

        expect(values()).toEqual([ "Doing", "Ada" ]);
    });

    /** A date-only value is a calendar day, which must not move with the viewer's UTC offset. */
    it("draws a date label as the stored calendar day in a negative UTC offset", () => {
        const note = {
            noteId: "card1",
            getAttributeDefinitions: () => [ {
                name: "label:dueDate",
                getDefinition: () => ({ isPromoted: true, labelType: "date" })
            } ],
            getLabels: () => [ { value: "2026-12-14" } ],
            getRelations: () => []
        } as unknown as FNote;
        const originalTimeZone = process.env.TZ;
        options.set("formattingLocale", "en-US");
        process.env.TZ = "America/New_York";
        try {
            draw({ note });

            expect(values()).toEqual([ "12/14/26" ]);
        } finally {
            if (originalTimeZone === undefined) {
                delete process.env.TZ;
            } else {
                process.env.TZ = originalTimeZone;
            }
        }
    });

    function draw({ note = NOTE, ignoredAttributes, shownAttributes, badges }: {
        note?: FNote, ignoredAttributes?: string[], shownAttributes?: string[],
        badges?: ComponentChildren
    } = {}) {
        act(() => {
            render(
                <UserAttributesDisplay
                    note={note}
                    ignoredAttributes={ignoredAttributes}
                    shownAttributes={shownAttributes}
                    badges={badges}
                />,
                container);
        });
    }

    /** What each attribute reads as, less the name that leads it. */
    function values() {
        return [ ...container.querySelectorAll(".user-attribute") ]
            .map((element) => element.textContent?.split(": ").at(-1));
    }
});
