import type { HTMLAttributes } from "preact";

/** The part of d3-force-3d, which has no types of its own, that the note map lays itself out with. */
declare module "d3-force-3d" {
    interface Force {
        strength(strength: number): this;
    }
    interface LinkForce extends Force {
        id(id: (node: any) => string): this;
        distance(distance: number): this;
    }
    interface ManyBodyForce extends Force {
        distanceMax(distance: number): this;
        theta(theta: number): this;
    }
    interface Simulation {
        force(name: string, force: Force | null): this;
        alphaMin(min: number): this;
        alphaDecay(decay: number): this;
        velocityDecay(decay: number): this;
        stop(): this;
        tick(iterations?: number): this;
    }
    export function forceSimulation(nodes?: object[]): Simulation;
    export function forceLink(links?: object[]): LinkForce;
    export function forceManyBody(): ManyBodyForce;
    export function forceCenter(): Force;
}

// TODO: Use real @types/ but that one generates a lot of errors.
declare module "draggabilly" {
    type DraggabillyEventData = {};
    interface MoveVector {
        x: number;
        y: number;
    }
    type DraggabillyCallback = (event: unknown, pointer: unknown, moveVector: MoveVector) => void;
    export default class Draggabilly {
        constructor(el: HTMLElement, opts: {
            axis: "x" | "y";
            handle: string;
            containment: HTMLElement
        });
        element: HTMLElement;
        on(
            event: "pointerDown" | "staticClick" | "dragStart" | "dragEnd" | "dragMove",
            callback: Callback
        );
        dragEnd();
        isDragging: boolean;
        positionDrag: () => void;
        destroy();
    }
}

declare global {
    /** Geometry of the title bar area left free by the native window controls, and changes to it. */
    interface WindowControlsOverlay extends EventTarget {
        /** Whether the window controls overlay is drawn (false when the native title bar is used). */
        readonly visible: boolean;
        /**
         * The part of the title bar not covered by the native caption buttons. A non-zero `x` means
         * the buttons sit on the left; `x + width < window width` means they sit on the right.
         */
        getTitlebarAreaRect(): DOMRect;
    }

    interface Navigator {
        /** Returns a boolean indicating whether the browser is running in standalone mode. Available on Apple's iOS Safari only. */
        standalone?: boolean;
        /** Returns the WindowControlsOverlay interface which exposes information about the geometry of the title bar in desktop Progressive Web Apps, and an event to know whenever it changes. */
        windowControlsOverlay?: WindowControlsOverlay;
    }
}

declare module "preact" {
    namespace JSX {
        interface ElectronWebViewElement extends HTMLAttributes<HTMLElement> {
            src: string;
            class: string;
            key?: string | number;
            partition?: string;
        }

        interface IntrinsicElements {
            webview: ElectronWebViewElement;
        }
    }
}
