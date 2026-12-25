import { afterEach, describe, expect, it } from "vitest";

import options from "./options.js";
import { getSearchEngine, NO_SEARCH_ENGINE, SEARCH_ENGINE_PRESETS } from "./search_engine.js";

describe("getSearchEngine", () => {
    afterEach(() => {
        options.load({});
    });

    it("falls back to the first preset while none is set, and turns off on the none value", () => {
        options.load({});
        expect(getSearchEngine()).toEqual({
            name: "DuckDuckGo", url: SEARCH_ENGINE_PRESETS[0].url, icon: SEARCH_ENGINE_PRESETS[0].icon
        });

        options.load({ customSearchEngineName: "Google", customSearchEngineUrl: "" });
        expect(getSearchEngine()?.url).toBe(SEARCH_ENGINE_PRESETS[0].url);

        options.load({ customSearchEngineName: "", customSearchEngineUrl: NO_SEARCH_ENGINE });
        expect(getSearchEngine()).toBeNull();
    });

    it("takes the icon of a matching preset, or a generic one for a custom URL", () => {
        const google = SEARCH_ENGINE_PRESETS[4];
        options.load({ customSearchEngineName: "My Google", customSearchEngineUrl: google.url });
        expect(getSearchEngine()).toEqual({ name: "My Google", url: google.url, icon: google.icon });

        options.load({ customSearchEngineName: "Custom", customSearchEngineUrl: "https://example.com/?q={keyword}" });
        expect(getSearchEngine()).toEqual({
            name: "Custom", url: "https://example.com/?q={keyword}", icon: "bx bx-search-alt"
        });
    });
});
