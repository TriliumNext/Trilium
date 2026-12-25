import type { ComponentType } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";

import { renderInto } from "../../test/render";
import LazyComponent, { preloadLazyModule, useLazyModule, WithLazyModule } from "./LazyComponent";

describe("LazyComponent", () => {
    it("shows the component once it has loaded, in a root that stays the same", async () => {
        const { load, resolve } = deferred<{ default: ComponentType }>();
        const loader = vi.fn(load);
        const container = renderInto(<LazyComponent loader={() => loader()} />);
        const root = container.firstElementChild;
        await vi.waitFor(() => expect(loader).toHaveBeenCalled());
        expect(root?.childElementCount).toBe(0);

        await act(async () => resolve({ default: () => <b>Loaded</b> }));
        expect(container.firstElementChild).toBe(root);
        expect(root?.querySelector("b")?.textContent).toBe("Loaded");
        expect(loader).toHaveBeenCalledOnce();
    });
});

describe("useLazyModule", () => {
    it("returns a module that was loaded before from the first render", async () => {
        const module = { name: "module" };
        const load = vi.fn(async () => module);
        const seen = draw(load);
        expect(seen).toEqual([ undefined ]);
        await vi.waitFor(() => expect(seen.at(-1)).toBe(module));

        expect(draw(load)).toEqual([ module ]);
        preloadLazyModule(load);
        expect(load).toHaveBeenCalledOnce();

        const preloaded = vi.fn(async () => module);
        preloadLazyModule(preloaded);
        await act(async () => {});
        expect(draw(preloaded)).toEqual([ module ]);
        expect(preloaded).toHaveBeenCalledOnce();
    });

    it("hands the module to the children of WithLazyModule, drawn only then", async () => {
        const { load, resolve } = deferred<string>();
        const container = renderInto(
            <WithLazyModule load={load}>{(module) => <i>{module}</i>}</WithLazyModule>);
        await act(async () => {});
        expect(container.childElementCount).toBe(0);
        await act(async () => resolve("ready"));
        await vi.waitFor(() => expect(container.querySelector("i")?.textContent).toBe("ready"));
    });

    /** Renders a component that uses the module of `load`, and returns what each render saw. */
    function draw<T>(load: () => Promise<T>) {
        const seen: (T | undefined)[] = [];
        function Host() {
            seen.push(useLazyModule(load));
            return null;
        }
        renderInto(<Host />);
        return seen;
    }
});

function deferred<T>() {
    let resolve: (value: T) => void = () => {};
    const promise = new Promise<T>((settle) => {
        resolve = settle;
    });
    return { load: () => promise, resolve: (value: T) => resolve(value) };
}
