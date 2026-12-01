import options from "../services/options.js";
import Component from "./component.js";
import utils from "../services/utils.js";

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 2.0;

class ZoomComponent extends Component {
    constructor() {
        super();

        if (utils.isElectron()) {
            options.initializedPromise.then(() => {
                const zoomFactor = options.getFloat("zoomFactor");
                if (zoomFactor) {
                    this.setZoomFactor(zoomFactor);
                }
            });

            // A widget that zooms its own content on Ctrl+wheel cancels the event.
            window.addEventListener("wheel", (event) => {
                if (event.ctrlKey && !event.defaultPrevented) {
                    this.setZoomFactorAndSave(this.getCurrentZoom() - event.deltaY * 0.001);
                }
            });
        }
    }

    setZoomFactor(zoomFactor: string | number) {
        const parsedZoomFactor = typeof zoomFactor !== "number" ? parseFloat(zoomFactor) : zoomFactor;
        window.electronApi?.window.setZoomFactor(parsedZoomFactor);

        // The native window buttons are laid out in device-independent pixels, so they stay put
        // while the rest of the chrome scales; re-push the theme's geometry at the new zoom.
        void import("../services/native_window.js").then(({ syncNativeWindowWithTheme }) => syncNativeWindowWithTheme());
    }

    async setZoomFactorAndSave(zoomFactor: number) {
        if (zoomFactor >= MIN_ZOOM && zoomFactor <= MAX_ZOOM) {
            zoomFactor = Math.round(zoomFactor * 10) / 10;

            this.setZoomFactor(zoomFactor);

            await options.save("zoomFactor", zoomFactor);
        } else {
            console.log(`Zoom factor ${zoomFactor} outside of the range, ignored.`);
        }
    }

    getCurrentZoom() {
        return window.electronApi?.window.getZoomFactor() ?? 1.0;
    }

    zoomOutEvent() {
        this.setZoomFactorAndSave(this.getCurrentZoom() - 0.1);
    }

    zoomInEvent() {
        this.setZoomFactorAndSave(this.getCurrentZoom() + 0.1);
    }
    zoomResetEvent() {
        this.setZoomFactorAndSave(1);
    }

    setZoomFactorAndSaveEvent({ zoomFactor }: { zoomFactor: number }) {
        this.setZoomFactorAndSave(zoomFactor);
    }
}

const zoomService = new ZoomComponent();

export default zoomService;
