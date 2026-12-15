import becca from "../becca/becca";
import becca_loader from "../becca/becca_loader";
import { getContext } from "../services/context";

/**
 * The password page is listed in every build, so the value-less `#notInStandalone` label the
 * definition wrote is removed; labels the user wrote, with a value or an inheritable flag, stay.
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
