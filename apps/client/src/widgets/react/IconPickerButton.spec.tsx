import type { ComponentChildren, RefObject } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderInto } from "../../test/render";
import type { DropdownHandle } from "./Dropdown";
import type { IconPickerProps } from "./IconPicker";
import { IconPickerButton } from "./IconPickerButton";

const platform = vi.hoisted(() => ({ isMobile: false }));
vi.mock("../../services/utils", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../services/utils")>()),
    isMobile: () => platform.isMobile
}));

interface PanelProps {
    children: ComponentChildren;
    dropdownRef: RefObject<DropdownHandle | null>;
    onShown(): void;
    onHidden(): void;
}
vi.mock("./Dropdown", async (importOriginal) => ({
    ...(await importOriginal<typeof import("./Dropdown")>()),
    DropdownPanel: ({ children, dropdownRef, onShown, onHidden }: PanelProps) => {
        const [ shown, setShown ] = useState(false);
        dropdownRef.current = {
            hide() {
                setShown(false);
                onHidden();
            }
        } as DropdownHandle;
        const open = () => {
            setShown(true);
            onShown();
        };
        return <><button className="note-icon" onClick={open} />{shown && children}</>;
    }
}));

function Picker({ onSelect, onReset }: IconPickerProps) {
    return (
        <div className="picker-stub">
            <button className="pick" onClick={() => onSelect("bx bx-star")} />
            {onReset && <button className="reset" onClick={onReset} />}
        </div>
    );
}
vi.mock("./IconPicker", () => ({
    default: Picker,
    IconPickerModal: ({ show, onHidden, ...props }: IconPickerProps & {
        show: boolean, onHidden(): void
    }) => (show ? <><Picker {...props} /><button className="close" onClick={onHidden} /></> : null)
}));

describe.each([
    [ "a desktop", false ], [ "a phone", true ]
])("IconPickerButton on %s", (_name, isMobile) => {
    const [ onSelect, onReset, onOpened ] = [ vi.fn(), vi.fn(), vi.fn() ];
    let container: HTMLElement;

    beforeEach(() => {
        vi.clearAllMocks();
        platform.isMobile = isMobile;
    });

    it("reports what is picked or reset, and puts the picker away", async () => {
        draw(onReset);
        expect(picker()).toBeNull();
        await openPicker();
        expect(onOpened).toHaveBeenCalledOnce();
        await press(".pick");
        expect(onSelect).toHaveBeenCalledExactlyOnceWith("bx bx-star");
        expect(picker()).toBeNull();

        await openPicker();
        await press(".reset");
        expect(onReset).toHaveBeenCalledOnce();
        expect(picker()).toBeNull();
        expect(onSelect).toHaveBeenCalledOnce();
    });

    it("offers no way back where the host has none", async () => {
        draw();
        await openPicker();
        expect(container.querySelector(".pick")).not.toBeNull();
        expect(container.querySelector(".reset")).toBeNull();
    });

    function draw(reset?: () => void) {
        container = renderInto(
            <IconPickerButton
                icon="bx bx-note" title="Icon"
                onSelect={onSelect} onReset={reset} onOpened={onOpened}
            />
        );
    }

    async function openPicker() {
        await press(".note-icon");
        await vi.waitFor(() => expect(picker()).not.toBeNull());
    }

    function picker() {
        return container.querySelector(".picker-stub");
    }

    async function press(selector: string) {
        const button = container.querySelector<HTMLElement>(selector);
        if (!button) throw new Error(`There is no ${selector} to press.`);
        await act(async () => button.click());
    }
});
