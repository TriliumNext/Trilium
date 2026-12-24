import { beforeAll, describe, expect, it } from "vitest";

import { CoreApiTester } from "../../test/api_tester";

let api: CoreApiTester;

describe("Stats API (core)", () => {
    beforeAll(() => {
        api = CoreApiTester.build();
    });

    it("returns the blob size of a note", async () => {
        const res = await api.get<{ noteSize: number }>("/api/stats/note-size/root");
        expect(res.status).toBe(200);
        expect(typeof res.body.noteSize).toBe("number");
        expect(res.body.noteSize).toBeGreaterThanOrEqual(0);
    });

    it("returns the subtree size and note count", async () => {
        const res = await api.get<{ subTreeSize: number; subTreeNoteCount: number }>(
            "/api/stats/subtree-size/root"
        );
        expect(res.status).toBe(200);
        expect(typeof res.body.subTreeSize).toBe("number");
        expect(res.body.subTreeNoteCount).toBeGreaterThan(1);
    });

    it("404s for the size of a missing note and of its subtree", async () => {
        for (const path of [ "note-size", "subtree-size" ]) {
            const res = await api.get(`/api/stats/${path}/missingNote123`);
            expect(res.status).toBe(404);
        }
    });
});
