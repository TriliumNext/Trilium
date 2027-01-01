import { act } from "preact/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";

import Component from "../../components/component";
import { renderInto } from "../../test/render";
import { ParentComponent } from "../react/react_utils";
import PromptDialog, { type PromptDialogOptions } from "./prompt";

describe("PromptDialog", () => {
    let host: Component;
    let container: HTMLElement;

    beforeEach(() => {
        host = new Component();
        container = renderInto(<ParentComponent.Provider value={host}><PromptDialog /></ParentComponent.Provider>);
    });

    async function ask(options: PromptDialogOptions) {
        await act(async () => {
            void host.handleEventInChildren("showPromptDialog", options);
        });
    }

    function input() {
        const field = container.querySelector<HTMLInputElement>("input");
        if (!field) throw new Error("expected the prompt to be open");
        return field;
    }

    /** Reports what Bootstrap reports once the dialog opened or closed. */
    const report = (event: "shown" | "hidden") => act(async () => {
        container.querySelector(".modal")?.dispatchEvent(new Event(`${event}.bs.modal`));
    });

    async function submit(value: string) {
        await act(async () => {
            input().value = value;
            input().dispatchEvent(new Event("input", { bubbles: true }));
        });
        await act(async () => {
            container.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
        });
        await report("hidden");
    }

    it("answers with the submitted text, and with null when dismissed after that", async () => {
        const first = vi.fn();
        await ask({ message: "Name", defaultValue: "Draft", callback: first });
        expect(input().value).toBe("Draft");
        await submit("Final");
        expect(first).toHaveBeenCalledExactlyOnceWith("Final");

        const second = vi.fn();
        await ask({ callback: second });
        expect(input().value).toBe("");
        await report("hidden");
        expect(second).toHaveBeenCalledExactlyOnceWith(null);
        expect(first).toHaveBeenCalledOnce();
    });

    it("names its button as the caller asks", async () => {
        const label = () => container.querySelector(".btn-primary")?.textContent;
        await ask({ okLabel: "Create shortcut" });
        expect(label()).toContain("Create shortcut");
        await report("hidden");
        await ask({});
        expect(label()).not.toContain("Create shortcut");
    });

    it("hands its elements to the script that opened it, once shown", async () => {
        const shown = vi.fn();
        await ask({ message: "Name", readOnly: true, shown });
        await report("shown");
        const { $dialog, $question, $answer, $form } = shown.mock.lastCall?.[0] ?? {};
        expect($dialog[0].classList.contains("prompt-dialog")).toBe(true);
        expect($question[0].textContent).toContain("Name");
        expect($answer[0]).toBe(input());
        expect($form[0]).toBe(container.querySelector("form"));
        expect(input().readOnly).toBe(true);
        expect(document.activeElement).toBe(input());
    });
});
