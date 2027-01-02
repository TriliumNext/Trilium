import { options } from "preact";
import { vi } from "vitest";

vi.mock("../services/experimental_features.js", () => ({
    isExperimentalFeatureEnabled: () => true
}));

// Fancytree changes the page at once, so the suite expects each change in the page right away.
options.debounceRendering = (render) => render();

// The new tree behaves as Fancytree does, so it runs the same suite.
await import("./note_tree.interactions.spec.js");
