import becca from "../becca/becca";
import becca_loader from "../becca/becca_loader";
import { getContext } from "../services/context";

/**
 * The password page is listed in every build, so the value-less `#notInStandalone` label the
 * definition wrote is removed by its deterministic attribute ID; other labels stay.
 */
export default () => {
    getContext().init(() => {
        becca_loader.load();

        const passwordPage = becca.getNote("_optionsPassword");
        if (!passwordPage) {
            return;
        }

        for (const label of passwordPage.getOwnedLabels("notInStandalone")) {
            if (label.attributeId === "_optionsPassword_lnotInStandalone"
                && label.value === "" && !label.isInheritable) {
                label.markAsDeleted();
            }
        }
    });
};
