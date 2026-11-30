import type { TargetedPointerEvent } from "preact";
import { useRef } from "preact/hooks";

import OverlayControlGroup, { OverlayControlButton } from "../../react/OverlayControlGroup";

export interface BoxBarAction {
    /** The boxicons name of the mark on the button (`bx-trash`). */
    icon: string;
    title: string;
    run(): void;
}

interface BoxBarProps {
    actions: BoxBarAction[];
    /**
     * Called for a press on the bar outside its buttons, which moves the box. Without it, the
     * press goes on to the surface, which moves its selection for a press on the bar.
     */
    onMoveStart?(e: TargetedPointerEvent<HTMLElement>): void;
}

/**
 * The bar over a box on the paper: a grip that moves the box, and the buttons that act on it. A
 * text box, a note box and the selection of the surface each have one.
 *
 * A button acts when the pointer that pressed it is lifted, and on `click` only from the keyboard:
 * iOS sends no `click` after the surface cancels a `touchstart`, as it does under the selection.
 */
export default function BoxBar({ actions, onMoveStart }: BoxBarProps) {
    const pressedRef = useRef<{ pointerId: number, button: HTMLButtonElement } | undefined>(undefined);

    return (
        <div
            className="handwriting-box-bar"
            onPointerDown={(e) => {
                const button = getButton(e.target);
                if (!button) {
                    onMoveStart?.(e);
                    return;
                }
                // A press on a button is not the start of a drag.
                e.stopPropagation();
                pressedRef.current = { pointerId: e.pointerId, button };
            }}
            onPointerUp={(e) => {
                const pressed = pressedRef.current;
                if (pressed?.pointerId !== e.pointerId) return;
                pressedRef.current = undefined;
                if (getButton(e.target) !== pressed.button) return;
                const buttons = [ ...e.currentTarget.querySelectorAll("button") ];
                actions[buttons.indexOf(pressed.button)]?.run();
            }}
            onPointerCancel={() => {
                pressedRef.current = undefined;
            }}
        >
            <OverlayControlGroup titlePosition="top">
                <span className="handwriting-box-grip bx bx-move" aria-hidden="true" />
                {actions.map(({ icon, title, run }) => (
                    <OverlayControlButton
                        key={icon}
                        icon={icon}
                        title={title}
                        onClick={(e) => {
                            if (e.detail === 0) run();
                        }}
                    />
                ))}
            </OverlayControlGroup>
        </div>
    );
}

function getButton(target: EventTarget | null) {
    return target instanceof Element ? target.closest("button") : null;
}
