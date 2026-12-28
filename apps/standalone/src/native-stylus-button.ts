/**
 * Page side of the Android native stylus-button bridge (`StylusButtonBridge.java`). The bridge
 * reads the side button / eraser end that WebView's PointerEvents drop, and calls
 * `window.__triliumNativeStylusButton({ erasing, source })`. This module forwards each report to
 * the client as a DOM event, which `InkSurface` merges into its `penErasing` state.
 */
export const NATIVE_STYLUS_BUTTON_EVENT = "trilium-native-stylus-button";

export interface NativeStylusButtonState {
    /** Whether the pen's side button or eraser end currently makes it erase. */
    erasing: boolean;
    source?: "barrel" | "eraser";
}

export function installNativeStylusButton(): void {
    const target = window as unknown as {
        __triliumNativeStylusButton?: (state: NativeStylusButtonState) => void;
    };
    target.__triliumNativeStylusButton = (state) => {
        window.dispatchEvent(new CustomEvent<NativeStylusButtonState>(NATIVE_STYLUS_BUTTON_EVENT, {
            detail: state
        }));
    };
}
