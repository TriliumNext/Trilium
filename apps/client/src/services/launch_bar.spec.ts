import { afterEach, describe, expect, it } from "vitest";

import { getLaunchBarNoteId, getLaunchersRoot, isAvailableLaunchersRoot, isVisibleLaunchersRoot } from "./launch_bar";

afterEach(() => { delete window.glob.launchBarUserId; });

describe("launch bar of the signed-in user", () => {
    it("is the one of the system notes until the user has their own", () => {
        expect(getLaunchBarNoteId("_lbBookmarks")).toBe("_lbBookmarks");
        window.glob.launchBarUserId = "alice1";
        expect(getLaunchBarNoteId("_lbBookmarks")).toBe("lbBookmarks_alice1");
    });

    it("finds the sections of the launch bar that a launcher is in, whoever is signed in", () => {
        window.glob.launchBarUserId = "alice1";
        expect(getLaunchersRoot("_lbVisibleLaunchers", "Available")).toEqual({
            noteId: "_lbAvailableLaunchers", branchId: "_lbRoot__lbAvailableLaunchers"
        });
        expect(getLaunchersRoot("lbMobileAvailableLaunchers_bob1", "Visible")).toEqual({
            noteId: "lbMobileVisibleLaunchers_bob1", branchId: "lbMobileRoot_bob1_lbMobileVisibleLaunchers_bob1"
        });

        expect([ "_lbVisibleLaunchers", "lbMobileVisibleLaunchers_bob1" ].every(isVisibleLaunchersRoot)).toBe(true);
        expect([ "_lbAvailableLaunchers", "lbVisibleLaunchers_bob1", undefined ].some(isAvailableLaunchersRoot)).toBe(true);
        expect([ "_lbAvailableLaunchers", "lbRoot_bob1", undefined ].some(isVisibleLaunchersRoot)).toBe(false);
        expect(isAvailableLaunchersRoot(undefined)).toBe(false);
    });
});
