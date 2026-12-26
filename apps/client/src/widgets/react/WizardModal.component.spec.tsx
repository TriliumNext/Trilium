import type { ComponentChildren } from "preact";
import { act } from "preact/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../services/i18n", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../services/i18n")>()),
    t: (key: string) => key
}));

// Bootstrap raises the real modal; the wizard decides only what goes into it.
vi.mock("./Modal", () => ({
    default: ({ title, header, footer, children, onSubmit }: {
        title: string; header: ComponentChildren; footer: ComponentChildren;
        children: ComponentChildren; onSubmit(): void;
    }) => (
        <form onSubmit={(e) => { e.preventDefault(); onSubmit(); }}>
            <h5>{title}</h5>
            {header}
            <main>{children}</main>
            <footer>{footer}</footer>
        </form>
    )
}));

import { renderInto } from "../../test/render";
import WizardModal, { type WizardModalProps, type WizardStep } from "./WizardModal";

type StepId = "pick" | "fill" | "check";

describe("WizardModal", () => {
    const onStepChange = vi.fn();
    const onFinish = vi.fn();
    const onHidden = vi.fn();

    beforeEach(() => {
        vi.clearAllMocks();
    });

    function renderWizard(
        step: StepId,
        overrides: Partial<Record<StepId, Partial<WizardStep<StepId>>>> = {},
        props: Partial<WizardModalProps<StepId>> = {}
    ) {
        const steps = ([ "pick", "fill", "check" ] as const).map((id) => ({
            id, title: `${id} title`, content: <p>{`${id} content`}</p>, ...overrides[id]
        }));
        const host = renderInto(
            <WizardModal
                show size="md" steps={steps} step={step} onStepChange={onStepChange}
                finishLabel="Add it" onFinish={onFinish} onHidden={() => onHidden()} {...props}
            />
        );
        const buttons = [ ...host.querySelectorAll<HTMLButtonElement>("footer button") ];
        return {
            host, buttons,
            texts: buttons.map((button) => button.textContent?.trim()),
            submit: () => act(() => {
                host.querySelector("form")
                    ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
            })
        };
    }

    it("walks forward and back through its steps, and finishes on the last", () => {
        const first = renderWizard("pick");
        expect(first.host.querySelector("h5")?.textContent).toBe("pick title");
        expect(first.host.querySelector("main")?.textContent).toBe("pick content");
        expect(first.texts).toEqual([ "modal.cancel", "wizard.next" ]);
        act(() => first.buttons[0].click());
        expect(onHidden).toHaveBeenCalledOnce();
        first.submit();
        expect(onStepChange).toHaveBeenLastCalledWith("fill");

        const last = renderWizard("check");
        expect(last.texts).toEqual([ "wizard.back", "Add it" ]);
        act(() => last.buttons[0].click());
        expect(onStepChange).toHaveBeenLastCalledWith("fill");
        last.submit();
        expect(onFinish).toHaveBeenCalledOnce();
        expect(onHidden).toHaveBeenCalledOnce();
    });

    it("stays on a step that is not complete, and hides the button of one that commits itself",
        () => {
        const incomplete = renderWizard(
            "fill", { fill: { canContinue: false, nextLabel: "Test" } });
        expect(incomplete.texts).toEqual([ "wizard.back", "Test" ]);
        expect(incomplete.buttons[1].disabled).toBe(true);
        incomplete.submit();
        expect(onStepChange).not.toHaveBeenCalled();

        const committing = renderWizard("pick", { pick: { autoAdvance: true } });
        expect(committing.texts).toEqual([ "modal.cancel" ]);
        committing.submit();
        expect(onStepChange).toHaveBeenCalledWith("fill");
    });

    it("shows how far along the reachable steps it is", () => {
        const dots = (host: HTMLElement) =>
            [ ...host.querySelectorAll(".wizard-progress-dot") ].map((dot) =>
                [ "visited", "current" ].find((state) => dot.classList.contains(state)) ?? "ahead");

        const { host } = renderWizard("fill");
        expect(dots(host)).toEqual([ "visited", "current", "ahead" ]);
        const progress = host.querySelector(".wizard-progress");
        expect([ "aria-valuenow", "aria-valuemax" ].map((name) => progress?.getAttribute(name)))
            .toEqual([ "2", "3" ]);

        const reopened = renderWizard("fill", {}, { entryStep: "fill" });
        expect(reopened.texts[0]).toBe("modal.cancel");
        expect(dots(reopened.host)).toEqual([ "current", "ahead" ]);

        const single = renderWizard("check", {}, { entryStep: "check" });
        expect(single.host.querySelector("main")?.textContent).toBe("check content");
        expect(single.host.querySelector(".wizard-progress")).toBeNull();
        expect(renderWizard("pick", {}, { steps: [] }).host.querySelector("form")).toBeNull();
    });
});
