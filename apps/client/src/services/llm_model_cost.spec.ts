import { describe, expect, it, vi } from "vitest";

vi.mock("./i18n.js", () => ({
    t: (key: string, values?: Record<string, unknown>) =>
        [ key, ...Object.values(values ?? {}) ].join(" ")
}));

import { formatModelCost } from "./llm_model_cost.js";

describe("formatModelCost", () => {
    it("picks the hint by how the model is billed", () => {
        expect(formatModelCost({ isSubscription: true, pricing: { input: 3, output: 15 } }))
            .toBe("llm_chat.model_cost_included");
        expect(formatModelCost({ isSubscription: false })).toBeUndefined();
        expect(formatModelCost({ pricing: { input: 0, output: 0 } })).toBe("llm_chat.free");
        expect(formatModelCost({ pricing: { input: 0, output: 2 } })).toBe("llm.model_cost_per_mtok 0 2");
        expect(formatModelCost({ pricing: { input: 3, output: 15 } })).toBe("llm.model_cost_per_mtok 3 15");
    });
});
