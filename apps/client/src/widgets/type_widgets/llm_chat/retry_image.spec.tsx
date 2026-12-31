import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderInto } from "../../../test/render";
import { SafeImage } from "./retry_image";

describe("SafeImage", () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    function show(src: string) {
        let container = document.createElement("div");
        act(() => { container = renderInto(<SafeImage src={src} alt="Cat" />); });
        const image = () => container.querySelector("img");
        return {
            container,
            src: () => image()?.getAttribute("src"),
            alt: () => image()?.alt,
            fail: () => act(() => { image()?.dispatchEvent(new Event("error")); }),
            wait: (ms: number) => act(() => { vi.advanceTimersByTime(ms); })
        };
    }

    it("asks for a failed image again under another address, later each time, and then gives up",
        () => {
        const image = show("api/image.png");
        expect([ image.src(), image.alt() ]).toEqual([ "api/image.png", "Cat" ]);
        for (const [ attempt, delay ] of [ [ 1, 300 ], [ 2, 600 ], [ 3, 900 ] ]) {
            const before = image.src();
            image.fail();
            image.wait(delay - 1);
            expect(image.src()).toBe(before);
            image.wait(1);
            expect(image.src()).toBe(`api/image.png?_retry=${attempt}`);
        }
        image.fail();
        expect(vi.getTimerCount()).toBe(0);
    });

    it("keeps the query of the address", () => {
        const image = show("api/image.png?v=2");
        image.fail();
        image.wait(300);
        expect(image.src()).toBe("api/image.png?v=2&_retry=1");
    });

    it("drops the wait of an image that was replaced or removed, and gives a new one all its tries",
        () => {
        const image = show("old.png");
        for (const delay of [ 300, 600, 900 ]) {
            image.fail();
            image.wait(delay);
        }
        act(() => render(<SafeImage src="new.png" />, image.container));
        expect(image.src()).toBe("new.png");
        image.fail();
        expect(vi.getTimerCount()).toBe(1);

        act(() => render(<SafeImage src="newer.png" />, image.container));
        expect(vi.getTimerCount()).toBe(0);
        image.wait(1000);
        expect(image.src()).toBe("newer.png");

        image.fail();
        act(() => render(null, image.container));
        expect(vi.getTimerCount()).toBe(0);
    });
});
