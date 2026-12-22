import { describe, expect, it } from "vitest";

import {
    getNoteIdInSameLaunchBar, getPersonalLaunchBarNoteId, getSystemLaunchBarNoteId, isLaunchBarContainer,
    isPersonalLaunchBarNoteId, isPersonalShortcutContainer
} from "./launch_bar.js";

describe("launch bar note IDs", () => {
    it("maps between a system note and the user's own", () => {
        expect(getPersonalLaunchBarNoteId("_lbVisibleLaunchers", "a1b2")).toBe("lbVisibleLaunchers_a1b2");
        expect(getPersonalLaunchBarNoteId("_zenMode", "a1b2")).toBe("lbZenMode_a1b2");

        expect(getSystemLaunchBarNoteId("lbVisibleLaunchers_a1b2")).toBe("_lbVisibleLaunchers");
        expect(getNoteIdInSameLaunchBar("lbMobileCalendar_a_1", "_lbMobileRoot")).toBe("lbMobileRoot_a_1");
        expect(getNoteIdInSameLaunchBar("_lbMobileCalendar", "_lbMobileRoot")).toBe("_lbMobileRoot");
    });

    it("leaves the IDs of other notes alone", () => {
        for (const noteId of [ "root", "_lbRoot", "al_myLauncher", "tb_todo", "lbRoot", "lb_x", "lbQ2xYz81KpWm", "hidden_a1b2" ]) {
            expect(getSystemLaunchBarNoteId(noteId)).toBe(noteId);
            expect(isPersonalLaunchBarNoteId(noteId)).toBe(false);
        }
        expect(isPersonalLaunchBarNoteId("lbZenMode_a1b2")).toBe(true);
        expect(isPersonalLaunchBarNoteId("lbSpacer1_a1b2")).toBe(true);
    });

    it("tells the containers of either kind of launch bar from the launchers in them", () => {
        for (const noteId of [ "_lbRoot", "lbMobileRoot_a1", "_lbVisibleLaunchers", "lbMobileAvailableLaunchers_a1" ]) {
            expect(isLaunchBarContainer(noteId)).toBe(true);
        }
        for (const noteId of [ "_lbBookmarks", "lbBookmarks_a1", "lbCalendar_a1", "root" ]) {
            expect(isLaunchBarContainer(noteId)).toBe(false);
        }

        expect(isPersonalShortcutContainer("lbBookmarks_a1")).toBe(true);
        expect(isPersonalShortcutContainer("lbVisibleLaunchers_a1")).toBe(true);
        for (const noteId of [ "_lbBookmarks", "_lbVisibleLaunchers", "lbRoot_a1", "lbCalendar_a1", "root" ]) {
            expect(isPersonalShortcutContainer(noteId)).toBe(false);
        }
    });
});
