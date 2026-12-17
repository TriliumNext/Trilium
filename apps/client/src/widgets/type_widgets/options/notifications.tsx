import "./notifications.css";

import type { SystemNotificationStatus } from "@triliumnext/commons";
import {
    NOTIFICATION_CATEGORIES, NOTIFICATION_SOUND_MAX_BYTES, NOTIFICATION_SOUND_NOTE_ID,
    type NotificationCategory, RESOURCES_NOTE_ID
} from "@triliumnext/commons/src/lib/notifications.js";
import { parseReminderDuration } from "@triliumnext/commons/src/lib/reminders/durations.js";
import { useEffect, useRef, useState } from "preact/hooks";

import { t } from "../../../services/i18n";
import {
    defaultSoundUrl, getCustomSoundUrl, resetCustomSound, uploadCustomSound
} from "../../../services/notification_sound";
import { NotificationRequestError } from "../../../services/notifications";
import toast from "../../../services/toast";
import { formatSize, isElectron } from "../../../services/utils";
import BellIcon from "../../notifications/BellIcon";
import ActionButton from "../../react/ActionButton";
import Button from "../../react/Button";
import { Card, OptionCardSection } from "../../react/Card";
import { FormFileUploadButton } from "../../react/FormFileUpload";
import FormSelect from "../../react/FormSelect";
import FormTextBox from "../../react/FormTextBox";
import FormToggle from "../../react/FormToggle";
import HelpButton from "../../react/HelpButton";
import { useChildNotes, useNoteBlob } from "../../react/hooks/note";
import { useTriliumOption, useTriliumOptionBool } from "../../react/hooks/options";
import { WithLazyModule } from "../../react/LazyComponent";
import TimeInput from "../../react/TimeInput";
import OptionsPageHeader from "./components/OptionsPageHeader";

/** What the file picker offers: the three formats that a custom sound can have. */
const SOUND_FILE_TYPES = "audio/mpeg,audio/ogg,audio/wav,.mp3,.ogg,.oga,.wav";
const loadChannelsCard = () => import("./notification_channels/ChannelsCard");

export default function NotificationSettings() {
    return (
        <>
            <OptionsPageHeader helpUrl="Q2MCMjHbxohz" />
            <CategorySettings />
            <AlertSettings />
            <ReminderSettings />
            <WithLazyModule load={loadChannelsCard}>
                {({ default: ChannelsCard }) => <ChannelsCard />}
            </WithLazyModule>
        </>
    );
}

function AlertSettings() {
    const [ isSoundEnabled, setIsSoundEnabled ] = useTriliumOptionBool("notificationSoundEnabled");
    const customSound = useCustomSound();
    // Whether the last upload or reset set a custom sound, until froca brings the change.
    const [ requested, setRequested ] = useState<boolean>();
    const isCustomSoundSet = requested ?? !!customSound;
    const [ shakes, setShakes ] = useState(0);
    const audioRef = useRef<HTMLAudioElement | null>(null);

    useEffect(() => setRequested(undefined), [ customSound ]);
    useEffect(() => () => audioRef.current?.pause(), []);

    function ring() {
        setShakes((count) => count + 1);
        audioRef.current?.pause();
        // `customSound` is null until froca loads an uploaded sound, so the URL has no version.
        const url = isCustomSoundSet ? getCustomSoundUrl(customSound?.blobId) : defaultSoundUrl;
        const audio = new Audio(url);
        audioRef.current = audio;
        audio.play().catch((e: unknown) => {
            // A second press interrupts the first one, which is no failure.
            if ((e as Error | null)?.name !== "AbortError") {
                toast.showError(t("notification_settings.sound_play_failed"));
            }
        });
    }

    return (
        <Card heading={t("notification_settings.alerts_title")}>
            <OptionCardSection
                name="notification-sound"
                label={t("notification_settings.sound")}
                description={t("notification_settings.sound_description")}
                actions={(
                    <ActionButton
                        icon={<BellIcon shakes={shakes} />}
                        text={t("notification_settings.test_sound")}
                        onClick={ring}
                    />
                )}
                subSectionsVisible={isSoundEnabled}
                subSections={
                    <CustomSoundSection isSet={isCustomSoundSet} onChange={setRequested} />
                }
            >
                <FormToggle currentValue={isSoundEnabled} onChange={setIsSoundEnabled} />
            </OptionCardSection>
            {isElectron() && <SystemNotificationsSection />}
        </Card>
    );
}

/** The switch of the system notifications of the desktop application, and their test. */
function SystemNotificationsSection() {
    const [ value, setValue ] = useTriliumOption("systemNotifications");
    const [ status, setStatus ] = useState<SystemNotificationStatus>();
    const [ isTesting, setIsTesting ] = useState(false);

    useEffect(() => {
        void readSystemNotificationStatus().then(setStatus);
    }, []);

    async function change(isOn: boolean) {
        await setValue(isOn ? "on" : "off");
        // Once the option is on, the main process asks the system whether it has notifications.
        setStatus(await readSystemNotificationStatus());
    }

    async function test() {
        setIsTesting(true);
        await window.electronApi?.notifications.sendTest().catch(() => undefined);
        setStatus(await readSystemNotificationStatus());
        setIsTesting(false);
    }

    const reason = status?.unavailableReason;
    const isOn = value === "on" || (value !== "off" && !!status?.isOnByDefault);
    return (
        <OptionCardSection
            name="system-notifications"
            label={t("notification_settings.system_notifications")}
            description={reason
                ? t(`notification_settings.system_notifications_unavailable_${reason}`)
                : t("notification_settings.system_notifications_description")}
            error={status?.failure
                && t(`notification_settings.system_notifications_failure_${status.failure}`)}
            actions={(
                <ActionButton
                    icon="bx bx-send"
                    text={t("notification_settings.test_system_notification")}
                    disabled={!status || !!reason || isTesting}
                    onClick={test}
                />
            )}
        >
            <FormToggle
                currentValue={isOn && !reason}
                disabled={!status || !!reason}
                onChange={(isChecked) => void change(isChecked)}
            />
        </OptionCardSection>
    );
}

/** "Browse..." while no custom sound is set, "Reset to default" once one is. */
function CustomSoundSection({ isSet, onChange }: {
    isSet: boolean;
    /** Called with whether a custom sound is set after an upload or a reset succeeds. */
    onChange: (isSet: boolean) => void;
}) {
    const [ isBusy, setIsBusy ] = useState(false);
    const maxSize = formatSize(NOTIFICATION_SOUND_MAX_BYTES);

    async function change(request: () => Promise<void>, isSetAfter: boolean) {
        setIsBusy(true);
        try {
            await request();
            onChange(isSetAfter);
        } catch (e) {
            toast.showError(getFailureMessage(e, isSetAfter, maxSize));
        } finally {
            setIsBusy(false);
        }
    }

    return (
        <OptionCardSection
            className="custom-notification-sound"
            label={t("notification_settings.custom_sound")}
            description={t("notification_settings.custom_sound_description", { size: maxSize })}
        >
            <span className="tn-card-option-actions">
                {isSet ? (
                    <Button
                        name="reset-notification-sound-button"
                        text={t("notification_settings.reset_sound")}
                        size="micro"
                        disabled={isBusy}
                        onClick={() => change(resetCustomSound, false)}
                    />
                ) : (
                    <FormFileUploadButton
                        name="browse-notification-sound-button"
                        text={t("notification_settings.browse")}
                        size="micro"
                        disabled={isBusy}
                        accept={SOUND_FILE_TYPES}
                        onChange={(files) => {
                            const file = files?.[0];
                            if (file) {
                                void change(() => uploadCustomSound(file), true);
                            }
                        }}
                    />
                )}
            </span>
        </OptionCardSection>
    );
}

function CategorySettings() {
    const [ disabledCategories, setDisabledCategories ] = useDisabledCategories();
    const [ checkForUpdates, setCheckForUpdates ] = useTriliumOptionBool("checkForUpdates");

    return (
        <Card
            heading={t("notification_settings.categories_title")}
            description={t("notification_settings.categories_description")}
        >
            {NOTIFICATION_CATEGORIES.map((category) => (
                <OptionCardSection
                    key={category}
                    name={`notification-category-${category}`}
                    label={t(`notification_settings.categories.${category}`)}
                >
                    <FormToggle
                        currentValue={!disabledCategories.includes(category)}
                        onChange={(isOn) => setDisabledCategories(category, !isOn)}
                    />
                </OptionCardSection>
            ))}
            <OptionCardSection
                name="check-for-updates"
                label={t("notification_settings.categories.softwareUpdate")}
                description={t("notification_settings.software_updates_description")}
            >
                <FormToggle currentValue={checkForUpdates} onChange={setCheckForUpdates} />
            </OptionCardSection>
        </Card>
    );
}

/** The settings of reminders: their time zone, the time of all-day ones and the default snooze. */
export function ReminderSettings() {
    const [ zone, setZone ] = useTriliumOption("reminderTimeZone");
    const [ allDayTime, setAllDayTime ] = useTriliumOption("reminderAllDayTime");
    const [ defaultSnooze, setDefaultSnooze ] = useTriliumOption("reminderDefaultSnooze");

    return (
        <Card
            className="reminder-settings" heading={t("notification_settings.reminders_title")}
            actions={<HelpButton helpPage="xhLVfLVOrFRw" />}
        >
            <OptionCardSection
                name="reminder-time-zone"
                label={t("notification_settings.reminder_time_zone")}
                description={t("notification_settings.reminder_time_zone_description")}
                error={getZoneError(zone)}
            >
                <FormSelect
                    values={getZoneChoices(zone)} keyProperty="name" titleProperty="title"
                    currentValue={zone} onChange={setZone}
                />
            </OptionCardSection>
            <OptionCardSection
                name="reminder-all-day-time"
                label={t("notification_settings.reminder_all_day_time")}
                description={t("notification_settings.reminder_all_day_time_description")}
            >
                <TimeInput
                    value={allDayTime}
                    isRequired
                    onChange={(time) => {
                        /* v8 ignore next -- @preserve: `isRequired` reports no empty time */
                        if (time) void setAllDayTime(time);
                    }}
                />
            </OptionCardSection>
            <CheckedTextOption
                name="reminder-default-snooze"
                label={t("notification_settings.reminder_default_snooze")}
                description={t("notification_settings.reminder_default_snooze_description")}
                error={t("notification_settings.reminder_default_snooze_invalid")}
                value={defaultSnooze}
                isValid={(text) => parseReminderDuration(text, "snooze") !== null}
                onSave={setDefaultSnooze}
            />
        </Card>
    );
}

interface CheckedTextOptionProps {
    name: string;
    label: string;
    description: string;
    /** Shown while the text is refused. */
    error: string;
    value: string;
    isValid(text: string): boolean;
    onSave(text: string): void;
}

/**
 * A text box that saves its trimmed text when it loses the focus, if `isValid()` takes it. A
 * refused text stays on screen with `error`.
 */
function CheckedTextOption(
    { name, label, description, error, value, isValid, onSave }: CheckedTextOptionProps
) {
    const [ refused, setRefused ] = useState<string | null>(null);

    function commit(text: string) {
        const trimmed = text.trim();
        if (!isValid(trimmed)) {
            setRefused(text);
            return;
        }
        setRefused(null);
        if (trimmed !== value) {
            onSave(trimmed);
        }
    }

    return (
        <OptionCardSection
            name={name} label={label} description={description}
            error={refused === null ? undefined : error}
        >
            <FormTextBox currentValue={refused ?? value} onBlur={commit} />
        </OptionCardSection>
    );
}

/** The blob of the custom sound while one is set: a reset leaves the note empty. */
function useCustomSound() {
    const resources = useChildNotes(RESOURCES_NOTE_ID);
    const note = resources.find(({ noteId }) => noteId === NOTIFICATION_SOUND_NOTE_ID);
    const blob = useNoteBlob(note);
    return blob?.contentLength ? blob : null;
}

/**
 * The categories that the synced option turns off, and a setter of one of them. A value that does
 * not parse turns none off, as the backend reads it, and the names that this client does not know
 * stay in the list.
 */
function useDisabledCategories(): [
    string[], (category: NotificationCategory, isOff: boolean) => void
] {
    const [ value, setValue ] = useTriliumOption("notificationDisabledCategories");
    const disabled = parseCategories(value);

    return [ disabled, (category, isOff) => {
        const others = disabled.filter((name) => name !== category);
        void setValue(JSON.stringify(isOff ? [ ...others, category ] : others));
    } ];
}

/** The state of the system notifications, or `undefined` when the main process does not answer. */
async function readSystemNotificationStatus() {
    try {
        return await window.electronApi?.notifications.getStatus();
    } catch {
        return undefined;
    }
}

function parseCategories(value: string): string[] {
    try {
        const parsed: unknown = JSON.parse(value);
        return Array.isArray(parsed)
            ? parsed.filter((name): name is string => typeof name === "string")
            : [];
    } catch {
        return [];
    }
}

/**
 * The zones that the browser knows, with `UTC` and the stored zone added when the list lacks them,
 * and a "Not set" entry while no zone is stored.
 */
function getZoneChoices(stored: string) {
    const names = new Set(Intl.supportedValuesOf("timeZone"));
    names.add("UTC");
    if (stored) {
        names.add(stored);
    }

    const choices = [ ...names ].sort().map((name) => ({ name, title: name }));
    if (stored) {
        return choices;
    }
    const notSet = { name: "", title: t("notification_settings.reminder_time_zone_not_set") };
    return [ notSet, ...choices ];
}

/** Why no reminder is shown, while no zone is set or the browser does not know the one set. */
function getZoneError(zone: string) {
    if (!zone) {
        return t("notification_settings.reminder_time_zone_missing");
    }
    return isKnownZone(zone) ? undefined : t("notification_settings.reminder_time_zone_unknown");
}

/** Whether the browser knows a zone, tested as the backend tests it. */
function isKnownZone(name: string) {
    try {
        new Intl.DateTimeFormat("en-US", { timeZone: name });
        return true;
    } catch {
        return false;
    }
}

function getFailureMessage(error: unknown, isUpload: boolean, maxSize: string) {
    const code = error instanceof NotificationRequestError ? error.code : "internal";
    if (code === "too-large") {
        return t("notification_settings.sound_too_large", { size: maxSize });
    }
    if (code === "unsupported-format") {
        return t("notification_settings.sound_unsupported");
    }
    return isUpload
        ? t("notification_settings.sound_upload_failed")
        : t("notification_settings.sound_reset_failed");
}
