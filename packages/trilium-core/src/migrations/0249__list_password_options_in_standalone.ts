import becca from "../becca/becca";
import becca_loader from "../becca/becca_loader";
import { getContext } from "../services/context";

/**
 * The password settings page carried a `#notInStandalone` label that hid it in the standalone build
 * and the Android app, where its password still protects notes. The definition no longer declares
 * it, but a label already written is never taken away, so the page would stay hidden on every
 * database set up since. Only the owned, value-less label the definition wrote is removed.
 */
export default () => {
    getContext().init(() => {
        becca_loader.load();

        const passwordPage = becca.getNote("_optionsPassword");
        if (!passwordPage) {
            return;
        }

        for (const label of passwordPage.getOwnedLabels("notInStandalone")) {
            if (label.value === "" && !label.isInheritable) {
                label.markAsDeleted();
            }
        }
    });
};
