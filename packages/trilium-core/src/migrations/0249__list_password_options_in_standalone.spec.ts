import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { beforeEach, describe, expect, it } from "vitest";

import becca from "../becca/becca.js";
import becca_loader from "../becca/becca_loader.js";
import BAttribute from "../becca/entities/battribute.js";
import * as cls from "../services/context.js";
import { getSql } from "../services/sql/index.js";
import migration from "./0249__list_password_options_in_standalone.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DEFINITION_ATTRIBUTE_ID = "_optionsPassword_lnotInStandalone";

describe("Migration 0249: the password settings page is listed in the standalone build", () => {
    beforeEach(async () => {
        // Resolved here rather than at describe-collection time, after initializeCore() has run.
        getSql().rebuildFromBuffer(readFileSync(join(__dirname, "../test/fixtures/document.db")));
        await inContext(() => becca_loader.load());
    });

    it("removes the definition's label and leaves every label the user added", async () => {
        await inContext(() => {
            const page = becca.getNoteOrThrow("_optionsPassword");
            new BAttribute({
                attributeId: DEFINITION_ATTRIBUTE_ID,
                noteId: page.noteId,
                type: "label",
                name: "notInStandalone",
                value: "",
                isInheritable: false
            }).save();
            // A value-less label, a value and an inheritable flag are all the user's own.
            page.addLabel("notInStandalone");
            page.addLabel("notInStandalone", "theirs");
            page.addLabel("notInStandalone", "inherited", true);
        });

        await inContext(() => migration());
        await inContext(() => becca_loader.load());

        await inContext(() => {
            const labels = becca.getNoteOrThrow("_optionsPassword")
                .getOwnedLabels("notInStandalone");
            expect(labels.some((label) => label.attributeId === DEFINITION_ATTRIBUTE_ID))
                .toBe(false);
            expect(labels.map((label) => `${label.value}:${label.isInheritable}`).sort())
                .toEqual([ ":false", "inherited:true", "theirs:false" ]);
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
