import $ from "jquery";
import { render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";

import Component from "../../../components/component";
import NoteContext from "../../../components/note_context";
import { renderInto } from "../../../test/render";
import NoteContextAwareWidget from "../../note_context_aware_widget";
import { ParentComponent } from "../react_utils";
import { useLegacyWidget } from "./legacy";

class ProbeWidget extends NoteContextAwareWidget {
    doRender() {
        this.$widget = $("<div class='probe'>");
    }
}

describe("useLegacyWidget", () => {
    it("keeps one widget, and hands it only a context it does not have yet", () => {
        const [ first, second ] = [ new NoteContext("one"), new NoteContext("two") ];
        const parent = new Component();
        const widget = new ProbeWidget();
        const changed = vi.spyOn(widget, "activeContextChangedEvent")
            .mockImplementation(async ({ noteContext }) => { widget.noteContext = noteContext; });
        const cleanup = vi.spyOn(widget, "cleanup");
        const factory = vi.fn(() => widget);
        function Probe({ noteContext }: { noteContext: NoteContext }) {
            return useLegacyWidget(factory, { noteContext, containerId: "holder" })[0];
        }
        const vnode = (noteContext: NoteContext) => (
            <ParentComponent.Provider value={parent}>
                <Probe noteContext={noteContext} />
            </ParentComponent.Provider>
        );

        const host = renderInto(null);
        act(() => render(vnode(first), host));
        expect(host.querySelector("#holder > .probe")).not.toBeNull();
        expect(parent.children).toEqual([ widget ]);
        expect(changed).toHaveBeenCalledExactlyOnceWith({ noteContext: first });

        // The event system told the widget of the switch already.
        widget.noteContext = second;
        act(() => render(vnode(second), host));
        expect(changed).toHaveBeenCalledOnce();
        act(() => render(vnode(first), host));
        expect(changed).toHaveBeenLastCalledWith({ noteContext: first });
        expect(changed).toHaveBeenCalledTimes(2);
        expect(factory).toHaveBeenCalledOnce();

        act(() => render(null, host));
        expect(parent.children).toEqual([]);
        expect(cleanup).toHaveBeenCalledOnce();
    });
});
