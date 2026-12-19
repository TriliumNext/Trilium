import { describe, expect, it } from "vitest";

import { groupTags, normalizeTag } from "./NoteTags";

describe("NoteTags", () => {
    it("groups tags by what comes before their last slash, ungrouped ones first", () => {
        expect(groupTags([ "work/project", "idea", "work/meeting", "a/b/c" ])).toEqual([
            { group: null, names: [ "idea" ] },
            { group: "work", names: [ "project", "meeting" ] },
            { group: "a/b", names: [ "c" ] }
        ]);
        expect(groupTags([])).toEqual([]);
    });

    it("tidies a typed tag", () => {
        expect(normalizeTag("  #work / project ")).toBe("work/project");
        expect(normalizeTag("/idea/")).toBe("idea");
        expect(normalizeTag("  ")).toBe("");
    });
});
