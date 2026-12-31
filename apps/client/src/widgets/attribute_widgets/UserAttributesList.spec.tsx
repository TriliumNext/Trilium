import { ComponentChildren, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { EventData } from "../../components/app_context";
import Component from "../../components/component";
import type FNote from "../../entities/fnote";
import attributes from "../../services/attributes";
import options from "../../services/options";
import { buildNote } from "../../test/easy-froca";
import { ParentComponent } from "../react/react_utils";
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

    it("draws each kind of label in its own form", () => {
        options.set("formattingLocale", "en-US");
        const note = buildNote({
            title: "Item",
            "#label:price": "promoted,alias=Cost,single,number,precision=2",
            "#price": "3.14159",
            "#label:count": "promoted,single,number",
            "#count": "3.14159",
            "#label:size": "promoted,single,number,precision=2",
            "#size": "large",
            "#label:met": "promoted,single,datetime",
            "#met": "2026-12-14T15:30:00",
            "#label:done": "promoted,single,boolean",
            "#done": "true",
            "#label:late": "promoted,single,boolean",
            "#late": "false",
            "#label:shade": "promoted,single,color",
            "#shade": "#000000",
            "#label:empty": "promoted,single,text",
            "#empty": ""
        });
        draw({ note });

        expect(texts()).toEqual([
            "Cost: 3.14", "count: 3.14159", "size: large", "met: 12/14/26, 3:30 PM",
            " done", " late", "shade"
        ]);
        expect(iconClassOf(".boolean")).toContain("bx-check-square");
        expect(iconClassOf(".boolean:nth-child(6)")).toContain("bx-square");
        const color = container.querySelector<HTMLElement>(".type-label.color");
        expect(color?.style.backgroundColor).toBe("#000000");
        expect(color?.style.color).not.toBe("");
    });

    it("links an address with its scheme once, and never to a script", () => {
        const note = buildNote({
            title: "Item",
            "#label:site": "promoted,single,url",
            "#site": "https://example.com/",
            "#label:bad": "promoted,single,url",
            "#bad": "javascript:alert(1)",
            "#label:mail": "promoted,single,email",
            "#mail": "ada@example.com",
            "#label:mail2": "promoted,single,email",
            "#mail2": "mailto:bob@example.com",
            "#label:call": "promoted,single,phone",
            "#call": "123",
            "#label:call2": "promoted,single,phone",
            "#call2": "tel:456"
        });
        draw({ note });

        const links = [ ...container.querySelectorAll("a") ];
        const hrefOf = (text: string) =>
            links.find((link) => link.textContent === text)?.getAttribute("href") ?? undefined;
        expect(hrefOf("site")).toBe("https://example.com/");
        expect(links.map((link) => link.textContent)).toContain("bad");
        expect(hrefOf("bad") ?? "").not.toContain("javascript:");
        expect(hrefOf("ada@example.com")).toBe("mailto:ada@example.com");
        expect(hrefOf("mailto:bob@example.com")).toBe("mailto:bob@example.com");
        expect(hrefOf("123")).toBe("tel:123");
        expect(hrefOf("tel:456")).toBe("tel:456");

        // The item around the link opens the note, which a press on the link must not do.
        const onItemClick = vi.fn();
        container.addEventListener("click", onItemClick);
        for (const link of links) {
            link.addEventListener("click", (event) => event.preventDefault());
            link.click();
        }
        expect(onItemClick).not.toHaveBeenCalled();
        container.querySelector<HTMLElement>(".user-attribute")?.click();
        expect(onItemClick).toHaveBeenCalledOnce();
    });

    it("links the target of a relation", async () => {
        const target = buildNote({ title: "Ada" });
        const note = buildNote({
            title: "Item",
            "#relation:owner": "promoted,single",
            "~owner": target.noteId,
            "#relation:reviewer": "promoted,single",
            "~reviewer": ""
        });
        draw({ note });

        await vi.waitFor(() => {
            expect(container.querySelector(".type-relation a")?.textContent).toBe("Ada");
        });
        expect([ ...container.querySelectorAll(".type-relation strong") ]
            .map((label) => label.textContent)).toEqual([ "owner:" ]);
    });

    it("reads the attributes again only when one of the note has changed", () => {
        const component = new Component();
        const labels: Record<string, string[]> = { owner: [ "Ada" ] };
        const note = noteWith(labels);
        draw({ note, component });
        labels.owner = [ "Grace" ];
        const affecting = vi.spyOn(attributes, "isAffecting").mockReturnValue(false);
        const loadResults = { getAttributeRows: () => [ { attributeId: "a1" } ] };
        const reload = () => act(() => {
            component.handleEvent(
                "entitiesReloaded", { loadResults } as unknown as EventData<"entitiesReloaded">);
        });

        reload();
        expect(values()).toEqual([ "Ada" ]);
        expect(affecting).toHaveBeenCalledWith({ attributeId: "a1" }, note);

        affecting.mockReturnValue(true);
        reload();
        expect(values()).toEqual([ "Grace" ]);
        affecting.mockRestore();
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

    function draw({
        note = NOTE, ignoredAttributes, shownAttributes, badges, component = null
    }: {
        note?: FNote, ignoredAttributes?: string[], shownAttributes?: string[],
        badges?: ComponentChildren, component?: Component | null
    } = {}) {
        act(() => {
            render(
                <ParentComponent.Provider value={component}>
                    <UserAttributesDisplay
                        note={note}
                        ignoredAttributes={ignoredAttributes}
                        shownAttributes={shownAttributes}
                        badges={badges}
                    />
                </ParentComponent.Provider>,
                container);
        });
    }

    function texts() {
        return [ ...container.querySelectorAll(".user-attribute") ]
            .map((element) => element.textContent?.replace(/\s/g, " "));
    }

    function iconClassOf(selector: string) {
        return container.querySelector(`${selector} .bx`)?.className;
    }

    /** What each attribute reads as, less the name that leads it. */
    function values() {
        return [ ...container.querySelectorAll(".user-attribute") ]
            .map((element) => element.textContent?.split(": ").at(-1));
    }
});
