import { REMINDER_CLASSES } from "@triliumnext/commons/src/lib/reminders/classes.js";
import { describe, expect, it, vi } from "vitest";

import catalogue from "../translations/en/translation.json";
import { REMINDER_CLASS_CAPTIONS } from "./reminder_classes.js";

const t = vi.hoisted(() => vi.fn((key: string, _values?: object) => key));
vi.mock("./i18n.js", () => ({ t }));

const VALUES = { time: "09:00", until: "10:00", duration: "1 hour" };

describe("REMINDER_CLASS_CAPTIONS", () => {
    it("has a text in the catalogue for each caption, with the values that the text takes", () => {
        for (const { name } of REMINDER_CLASSES) {
            for (const [ field, caption ] of Object.entries(REMINDER_CLASS_CAPTIONS[name])) {
                if (typeof caption !== "function") {
                    continue;
                }
                t.mockClear();
                const text = findText(caption(VALUES));
                expect(text, `${name}.${field}`).toEqual(expect.any(String));

                const taken = [ ...String(text).matchAll(/{{-?\s*(\w+)/g) ]
                    .map((match) => match[1]);
                const given = Object.keys(t.mock.calls[0][1] ?? {});
                expect(given, `${name}.${field}`).toEqual(expect.arrayContaining(taken));
            }
        }
    });
});

/** The entry of the English catalogue under a key, such as `calendar.reminders.title`. */
function findText(key: string): unknown {
    let entry: unknown = catalogue;
    for (const part of key.split(".")) {
        entry = (entry as Record<string, unknown> | undefined)?.[part];
    }
    return entry;
}
