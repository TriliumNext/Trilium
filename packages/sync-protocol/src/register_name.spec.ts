import { describe, expect, it } from "vitest";

import { formatEntityName, formatRegisterName, parseRegisterName, type RegisterName, TREE_REGISTER } from "./register_name.js";

const NOTE = { home: "abc123", type: "note", id: "abc123" };

describe("register names", () => {
    const names: [string, RegisterName][] = [
        [ "note:abc123/title", { entity: NOTE, field: "title" } ],
        [ "note:abc123/attribute:xyz789/value", { entity: { home: "abc123", type: "attribute", id: "xyz789" }, field: "value" } ],
        [ "note:_hidden/note:_lbBookmarks/title", { entity: { home: "_hidden", type: "note", id: "_lbBookmarks" }, field: "title" } ],
        [ "note:_hidden/token:a:b/name", { entity: { home: "_hidden", type: "token", id: "a:b" }, field: "name" } ],
        [ "note:a%2Fb/token:50%25/name", { entity: { home: "a/b", type: "token", id: "50%" }, field: "name" } ],
        [ "note:%252F/title", { entity: { home: "%2F", type: "note", id: "%2F" }, field: "title" } ],
        [ "document/tree", TREE_REGISTER ]
    ];

    it("writes and reads a name", () => {
        for (const [ text, name ] of names) {
            expect(formatRegisterName(name)).toBe(text);
            expect(parseRegisterName(text)).toEqual(name);
        }
    });

    it("names an entity without a field", () => {
        expect(formatEntityName(NOTE)).toBe("note:abc123");
        expect(formatEntityName({ home: "abc123", type: "branch", id: "abc123_def" })).toBe("note:abc123/branch:abc123_def");
        expect(formatEntityName(null)).toBe("document");
    });

    it("gives different names to entities whose IDs contain separators", () => {
        const first = { entity: { home: "a", type: "token", id: "b/c" }, field: "name" };
        const second = { entity: { home: "a/token:b", type: "token", id: "c" }, field: "name" };
        expect(formatRegisterName(first)).not.toBe(formatRegisterName(second));
    });

    it("refuses to write a name that could not be read back", () => {
        expect(() => formatRegisterName({ entity: NOTE, field: "a/b" })).toThrow("field");
        expect(() => formatRegisterName({ entity: NOTE, field: "" })).toThrow("field");
        expect(() => formatEntityName({ home: "abc123", type: "a:b", id: "x" })).toThrow("type");
        expect(() => formatEntityName({ home: "abc123", type: "branch", id: "" })).toThrow("ID");
        expect(() => formatEntityName({ home: "", type: "branch", id: "x" })).toThrow("ID");
    });

    it("returns null for a text that is not the one form of a name", () => {
        const invalid = [
            "", "title", "document", "note:abc123", "note:abc123/", "note:/title", "note:abc123/a.b",
            "branch:abc123/title", "document/note:abc123/title", "abc123/attribute:xyz789/value",
            "note:abc123/xyz789/value", "note:abc123/a.b:xyz789/value", "note:abc123/attribute:/value",
            "note:abc123/attribute:xyz789/value/more",
            // The home is written once, and only `%` and `/` are escaped, in one way.
            "note:abc123/note:abc123/title", "note:%61bc/title", "note:a%2fb/title", "note:100%/title"
        ];
        for (const text of invalid) {
            expect(parseRegisterName(text), text).toBeNull();
        }
    });
});
