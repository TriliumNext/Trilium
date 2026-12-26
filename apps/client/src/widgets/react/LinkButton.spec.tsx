import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import Component from "../../components/component";
import { renderInto } from "../../test/render";
import LinkButton from "./LinkButton";
import { ParentComponent } from "./react_utils";

afterEach(() => {
    vi.restoreAllMocks();
});

describe("LinkButton", () => {
    it("runs its handler on a click and on Space, and does not follow the link", () => {
        const onClick = vi.fn();
        const link = linkOf(renderInto(<LinkButton text="More" onClick={onClick} />));
        const click = new MouseEvent("click", { bubbles: true, cancelable: true });
        act(() => { link.dispatchEvent(click); });
        expect(click.defaultPrevented).toBe(true);
        expect(onClick).toHaveBeenCalledTimes(1);

        const press = (code: string) => act(() => {
            link.dispatchEvent(new KeyboardEvent("keydown", { code, bubbles: true }));
        });
        press("KeyA");
        expect(onClick).toHaveBeenCalledTimes(1);
        press("Space");
        expect(onClick).toHaveBeenCalledTimes(2);
    });

    it("triggers its command without a handler", () => {
        const parent = new Component();
        const triggerCommand = vi.spyOn(parent, "triggerCommand").mockResolvedValue(undefined);
        const link = linkOf(renderInto(
            <ParentComponent.Provider value={parent}>
                <LinkButton text="Help" triggerCommand="showHelp" />
            </ParentComponent.Provider>
        ));
        act(() => link.click());
        expect(triggerCommand.mock.calls[0]?.[0]).toBe("showHelp");
    });
});

function linkOf(container: HTMLElement) {
    const link = container.querySelector<HTMLAnchorElement>("a.tn-link");
    if (!link) throw new Error("The link did not render.");
    return link;
}
