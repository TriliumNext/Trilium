import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { beforeEach, describe, expect, it } from "vitest";

import becca from "../becca/becca.js";
import becca_loader from "../becca/becca_loader.js";
import * as cls from "../services/context.js";
import { getSql } from "../services/sql/index.js";
import migration from "./0249__list_password_options_in_standalone.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

describe("Migration 0249: the password settings page is listed in the standalone build", () => {
    beforeEach(async () => {
        // Resolved here rather than at describe-collection time, after initializeCore() has run.
        getSql().rebuildFromBuffer(readFileSync(join(__dirname, "../test/fixtures/document.db")));
        await inContext(() => becca_loader.load());
    });

    it("removes the value-less label that hid the page, and leaves the user's own", async () => {
        await inContext(() => {
            const page = becca.getNoteOrThrow("_optionsPassword");
            page.addLabel("notInStandalone");
            // A value and an inheritable label are both the user's, not the definition's.
            page.addLabel("notInStandalone", "theirs");
            page.addLabel("notInStandalone", "inherited", true);
        });

        await inContext(() => migration());
        await inContext(() => becca_loader.load());

        await inContext(() => {
            const surviving = becca.getNoteOrThrow("_optionsPassword")
                .getOwnedLabels("notInStandalone")
                .map((label) => `${label.value}:${label.isInheritable}`)
                .sort();
            expect(surviving).toEqual([ "inherited:true", "theirs:false" ]);
        });
    });

    it("does nothing on a database that has no such page", async () => {
        // The row itself goes, so the reload the migration does comes back without the page.
        await inContext(() => {
            getSql().execute("DELETE FROM attributes WHERE noteId = '_optionsPassword'");
            getSql().execute("DELETE FROM branches WHERE noteId = '_optionsPassword'");
            getSql().execute("DELETE FROM notes WHERE noteId = '_optionsPassword'");
        });

        await inContext(() => migration());

        await inContext(() => {
            expect(becca.getNote("_optionsPassword")).toBeFalsy();
        });
    });
});

/** Runs `fn` inside a CLS context, which entity writes and becca loads both require. */
function inContext<T>(fn: () => T): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        cls.getContext().init(() => {
            try {
                resolve(fn());
            } catch (e) {
                reject(e);
            }
        });
    });
}
