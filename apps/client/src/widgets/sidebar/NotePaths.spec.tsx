import { describe, expect, it, vi } from "vitest";

import Component from "../../components/component";
import type { NotePathRecord } from "../../entities/fnote";
import froca from "../../services/froca";
import { buildNote } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import { ParentComponent } from "../react/react_utils";
import { NotePathsWidget } from "./NotePaths";

describe("NotePathsWidget", () => {
    it("shows the root note as its icon, titled with the root note's name", async () => {
        buildNote({
            id: "root",
            title: "My Knowledge Base",
            children: [ { id: "calendar", title: "Calendar", children: [ { id: "leaf", title: "Leaf" } ] } ]
        });
        const rootIcon = froca.getNoteFromCache("root")?.getIcon();

        const container = renderInto(
            <NotePathsWidget
                cloneButton={false}
                currentNotePath="root/calendar/leaf"
                sortedNotePaths={[ {
                    notePath: [ "root", "calendar", "leaf" ],
                    isArchived: false,
                    isInHoistedSubTree: true,
                    isHidden: false
                } ]}
            />
        );
        const path = container.querySelector(".note-path-list li");
        await vi.waitFor(() => expect(path?.textContent).toContain("Leaf"));

        const rootLink = path?.querySelector("a.tn-link");
        expect(rootLink?.getAttribute("href")).toBe("#root");
        expect(rootLink?.getAttribute("aria-label")).toBe("My Knowledge Base");
        expect(rootLink?.getAttribute("title")).toBe("My Knowledge Base");
        expect(rootLink?.textContent).toBe("");
        expect(rootLink?.querySelector(".note-link-icon")?.className).toContain(rootIcon);
        expect(path?.textContent).not.toContain("My Knowledge Base");
        expect(path?.textContent).toContain("› Calendar › Leaf");
    });

    it("tells apart the current, outside, archived and search paths, and offers to clone", () => {
        buildNote({ id: "root", title: "Root", children: [ { id: "placed", title: "Placed" } ] });
        const place = { isArchived: false, isInHoistedSubTree: true, isHidden: false };
        const parent = new Component();
        const triggerCommand = vi.spyOn(parent, "triggerCommand").mockReturnValue(undefined);
        const show = (paths: NotePathRecord[]) => renderInto(
            <ParentComponent.Provider value={parent}>
                <NotePathsWidget currentNotePath="root/placed" sortedNotePaths={paths} />
            </ParentComponent.Provider>
        );

        const container = show([
            { ...place, notePath: [ "root", "placed" ] },
            { ...place, notePath: [ "root", "a", "placed" ], isInHoistedSubTree: false },
            { ...place, notePath: [ "root", "b", "placed" ], isArchived: true },
            { ...place, notePath: [ "root", "c", "placed" ], isSearch: true }
        ]);
        const rows = [ ...container.querySelectorAll(".note-path-list li") ];
        expect(rows.map((row) => row.className)).toEqual([
            "path-current path-in-hoisted-subtree",
            "",
            "path-in-hoisted-subtree path-archived",
            "path-in-hoisted-subtree path-search"
        ]);
        expect(rows.map((row) => row.querySelector(":scope > i")?.className))
            .toEqual([ undefined, "bx bx-trending-up", "bx bx-archive", "bx bx-search" ]);
        expect(container.querySelector(".note-path-intro")).toBeNull();
        container.querySelector<HTMLElement>(".note-paths-widget > .tn-link")?.click();
        expect(triggerCommand).toHaveBeenCalledExactlyOnceWith("cloneNoteIdsTo");

        const unplaced = show([]);
        expect(unplaced.querySelector(".note-path-intro")).not.toBeNull();
        expect(unplaced.querySelector(".note-path-list li")).toBeNull();
    });
});
