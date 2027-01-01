import { default as dayjs, type Dayjs } from "dayjs";

// Loads the dayjs plugin type augmentations without putting their bare import specifiers in the
// runtime module graph (see dayjs_augmentations.ts for the why). This must be a type-only
// re-export rather than a type-only import, so that it survives declaration emit and the
// augmentations also reach consumers of the compiled .d.ts files.
export type * from "./dayjs_augmentations.js";

//#region Plugins
import advancedFormat from "dayjs/plugin/advancedFormat.js";
import duration from "dayjs/plugin/duration.js";
import isBetween from "dayjs/plugin/isBetween.js";
import isoWeek from "dayjs/plugin/isoWeek.js";
import isSameOrAfter from "dayjs/plugin/isSameOrAfter.js";
import isSameOrBefore from "dayjs/plugin/isSameOrBefore.js";
import quarterOfYear from "dayjs/plugin/quarterOfYear.js";
import relativeTime from "dayjs/plugin/relativeTime.js";
import utc from "dayjs/plugin/utc.js";
import { DISPLAYABLE_LOCALE_IDS, LOCALE_IDS } from "./i18n.js";

dayjs.extend(advancedFormat);
dayjs.extend(duration);
dayjs.extend(isBetween);
dayjs.extend(isoWeek);
dayjs.extend(isSameOrAfter);
dayjs.extend(isSameOrBefore);
dayjs.extend(quarterOfYear);
dayjs.extend(relativeTime);
dayjs.extend(utc);
//#endregion

//#region Locales
export const DAYJS_LOADER: Record<DISPLAYABLE_LOCALE_IDS, () => Promise<typeof import("dayjs/locale/en.js")>> = {
    "ar": () => import("dayjs/locale/ar.js"),
    "cn": () => import("dayjs/locale/zh-cn.js"),
    "cs": () => import("dayjs/locale/cs.js"),
    "da": () => import("dayjs/locale/da.js"),
    "de": () => import("dayjs/locale/de.js"),
    "en": () => import("dayjs/locale/en.js"),
    "en-GB": () => import("dayjs/locale/en-gb.js"),
    "en_rtl": () => import("dayjs/locale/en.js"),
    "es": () => import("dayjs/locale/es.js"),
    "fa": () => import("dayjs/locale/fa.js"),
    "fr": () => import("dayjs/locale/fr.js"),
    "ga": () => import("dayjs/locale/ga.js"),
    "id": () => import("dayjs/locale/id.js"),
    "it": () => import("dayjs/locale/it.js"),
    "hi": () => import("dayjs/locale/hi.js"),
    "ja": () => import("dayjs/locale/ja.js"),
    "ko": () => import("dayjs/locale/ko.js"),
    "pt_br": () => import("dayjs/locale/pt-br.js"),
    "pt": () => import("dayjs/locale/pt.js"),
    "pl": () => import("dayjs/locale/pl.js"),
    "ro": () => import("dayjs/locale/ro.js"),
    "ru": () => import("dayjs/locale/ru.js"),
    "tr": () => import("dayjs/locale/tr.js"),
    "tw": () => import("dayjs/locale/zh-tw.js"),
    "uk": () => import("dayjs/locale/uk.js"),
    "vi": () => import("dayjs/locale/vi.js"),
}

async function setDayjsLocale(locale: LOCALE_IDS) {
    // Built into dayjs, so the start of the app does not wait for a download.
    if (locale === "en") {
        dayjs.locale("en");
        return;
    }

    const dayjsLocale = DAYJS_LOADER[locale as DISPLAYABLE_LOCALE_IDS];
    if (dayjsLocale) {
        dayjs.locale(await dayjsLocale());
    }
}
//#endregion

export {
    dayjs,
    Dayjs,
    setDayjsLocale
};
