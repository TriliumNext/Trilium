import { describe, expect, it, vi } from "vitest";

import { NotesAndRelationsData } from "./data";
import { computeLayout, getForceSettings, isLaidOutBeforeShown } from "./layout";

function buildData(noteCount: number): NotesAndRelationsData {
    const nodes = Array.from({ length: noteCount }, (_, index) => ({
        id: `n${index}`, name: `Note ${index}`, type: "text", color: null, icon: "bx bx-file"
    }));
    // A chain, so that every note is linked to the next one.
    const links = nodes.slice(1).map((node, index) => ({
        id: `n${index}-${node.id}`, source: `n${index}`, target: node.id, name: "relates"
    }));
    return { nodes, links, noteIdToSizeMap: {} };
}

describe("computeLayout", () => {
    it("places every note, reports its progress and resolves the ends of the relations", async () => {
        const data = buildData(20);
        const onProgress = vi.fn();

        expect(await computeLayout(data, { onProgress })).toBe(true);

        for (const node of data.nodes) {
            expect(Number.isFinite(node.x)).toBe(true);
            expect(Number.isFinite(node.y)).toBe(true);
        }
        // Linked notes end up nearer each other than the two ends of the chain.
        const distance = (a: number, b: number) => Math.hypot(
            (data.nodes[a].x ?? 0) - (data.nodes[b].x ?? 0), (data.nodes[a].y ?? 0) - (data.nodes[b].y ?? 0));
        expect(distance(0, 1)).toBeLessThan(distance(0, 19));
        expect(data.links[0].source).toBe(data.nodes[0]);
        expect(onProgress).toHaveBeenLastCalledWith(1);
    });

    it("pulls the linked notes to the distance asked for", async () => {
        const lengthAt = async (linkDistance: number) => {
            const { nodes } = buildData(2);
            const data = { ...buildData(2), nodes };
            await computeLayout(data, { linkDistance });
            return Math.hypot((nodes[0].x ?? 0) - (nodes[1].x ?? 0),
                (nodes[0].y ?? 0) - (nodes[1].y ?? 0));
        };
        expect(await lengthAt(300)).toBeGreaterThan(await lengthAt(20) + 200);
    });

    it("stops without finishing once it is aborted", async () => {
        const controller = new AbortController();
        const onProgress = vi.fn(() => controller.abort());

        expect(await computeLayout(buildData(20), { onProgress, signal: controller.signal, sliceMs: 0 })).toBe(false);
        expect(onProgress).toHaveBeenCalledTimes(1);
    });
});

describe("getForceSettings", () => {
    it("repels less the more relations there are for each note, down to a floor", () => {
        expect(getForceSettings(100, 100).chargeStrength).toBe(-20);
        expect(getForceSettings(100, 400).chargeStrength).toBe(-160);
        expect(getForceSettings(400, 100).chargeStrength).toBe(-3);
    });
});

describe("isLaidOutBeforeShown", () => {
    it("takes the maps of 500 notes and more", () => {
        expect(isLaidOutBeforeShown(499)).toBe(false);
        expect(isLaidOutBeforeShown(500)).toBe(true);
    });
});
