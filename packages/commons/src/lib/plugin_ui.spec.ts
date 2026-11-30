// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";

import { componentNoteType, h, useLayoutEffect, useState } from "./plugin_ui.js";

describe("componentNoteType", () => {
    it("renders the component into the element and unmounts it on release", () => {
        const events: string[] = [];
        function Example() {
            const [ text ] = useState("Hello");
            useLayoutEffect(() => () => { events.push("cleaned up"); }, []);
            return h("p", null, text);
        }

        const element = document.createElement("div");
        const release = componentNoteType(Example).mount(element);
        expect(element.innerHTML).toBe("<p>Hello</p>");

        expect(release).toBeTypeOf("function");
        if (release) release();
        expect(element.innerHTML).toBe("");
        expect(events).toEqual([ "cleaned up" ]);
    });
});
