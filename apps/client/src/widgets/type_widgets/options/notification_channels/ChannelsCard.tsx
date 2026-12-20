import "./ChannelsCard.css";

import type {
    EntityChange, NotificationChannelListResponse,
    NotificationChannelStatus, NotificationChannelTestResponse, NotificationChannelTypeView,
    NotificationChannelView, NotificationForwardingState, WebSocketMessage
} from "@triliumnext/commons";
import type { ComponentChildren, JSX } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";

import dialog from "../../../../services/dialog";
import { t } from "../../../../services/i18n";
import {
    deleteChannel, disableChannel, listChannels, resumeForwarding, sendTestNotification
} from "../../../../services/notification_channels";
import { markBidiControls } from "../../../../services/notification_display";
import toast from "../../../../services/toast";
import { escapeHtml } from "../../../../services/utils";
import { subscribeToMessages, unsubscribeToMessage } from "../../../../services/ws";
import { formatDateTime } from "../../../../utils/formatters";
import ActionButton from "../../../react/ActionButton";
import Admonition from "../../../react/Admonition";
import { Badge } from "../../../react/Badge";
import Button from "../../../react/Button";
import { Card, CardSection, ItemCreationRow, OptionCardSection } from "../../../react/Card";
import FormToggle from "../../../react/FormToggle";
import HelpButton from "../../../react/HelpButton";
import Icon from "../../../react/Icon";
import { PageLink } from "../../../react/LinkButton";
import NoItems from "../../../react/NoItems";
import { getOutcomeText, getRefusalMessage } from "./channel_messages";
import { type AddressDetails, getBuiltInChannelType } from "./channel_types";
import ChannelDialog from "./ChannelDialog";

/** How long the card waits after a change that concerns channels before it loads the list. */
const RELOAD_DELAY_MS = 500;
/** The attributes that make a note a channel, or name the settings widget of one. */
const CHANNEL_ATTRIBUTE_NAMES = new Set([ "notificationChannel", "configWidget" ]);
/** The name of a script channel's type, by where it runs: the name its note's badge shows. */
const SCRIPT_TYPE_KEYS: Record<NotificationChannelView["runsOn"], string> = {
    frontend: "active_content_badges.type_frontend_script",
    backend: "active_content_badges.type_backend_script"
};
/** The page of the advanced options, with the keyring's cards. */
const ADVANCED_OPTIONS_LINK = "#root/_hidden/_options/_optionsAdvanced";

type OpenDialog =
    | { kind: "channel"; channelId: string }
    | { kind: "built-in"; type: string; channelId?: string };

type TestResults = Record<string, NotificationChannelTestResponse>;

/** The channels that forward notifications, and the state of forwarding on this instance. */
export default function NotificationChannelsCard() {
    const { list, isFailed, reload } = useChannelList();
    const addressDetails = useAddressDetails(list);
    const [ openDialog, setOpenDialog ] = useState<OpenDialog>();
    const [ testResults, setTestResults ] = useState<TestResults>({});
    const isForwarding = !!list?.forwarding.isForwardingInstance;
    const { addable, unavailable } = getCreatableTypes(list?.types ?? []);
    const dialogChannel = openDialog?.channelId
        ? list?.channels.find(({ channelId }) => channelId === openDialog.channelId)
        : undefined;
    const TypeDialog = openDialog?.kind === "built-in"
        ? getBuiltInChannelType(openDialog.type)?.Dialog
        : undefined;

    /** Runs a request of the card, shows why it failed, and loads the list again. */
    async function run(request: () => Promise<unknown>) {
        try {
            await request();
        } catch (e) {
            toast.showError(getRefusalMessage(e));
        }
        await reload();
    }

    function toggle(channel: NotificationChannelView, isOn: boolean) {
        if (isOn) {
            review(channel);
        } else {
            void disable(channel);
        }
    }

    /** Opens the review of a channel, which enables it. */
    function review({ channelId }: NotificationChannelView) {
        setOpenDialog({ kind: "channel", channelId });
    }

    function disable({ channelId }: NotificationChannelView) {
        return run(async () => {
            const { isRecorded } = await disableChannel(channelId);
            if (!isRecorded) {
                toast.showMessage(t("notification_channels.disable_not_recorded"));
            }
        });
    }

    function test({ channelId }: NotificationChannelView) {
        return run(async () => {
            const result = await sendTestNotification(channelId);
            setTestResults((results) => ({ ...results, [channelId]: result }));
        });
    }

    async function remove({ channelId, title }: NotificationChannelView) {
        const message = t("notification_channels.delete_confirm", { title: escapeHtml(title) });
        if (await dialog.confirm(message)) {
            await run(() => deleteChannel(channelId));
        }
    }

    /** Opens the dialog of a channel. A built-in type that the card lacks has no dialog. */
    function edit({ channelId, kind, type = "" }: NotificationChannelView) {
        setOpenDialog(kind === "script"
            ? { kind: "channel", channelId }
            : { kind: "built-in", type, channelId });
    }

    return (
        <Card
            className="notification-channels"
            heading={t("notification_channels.title")}
            description={t("notification_channels.description")}
            actions={<HelpButton helpPage="hEKnvzPYgJsx" />}
        >
            {list && (
                <ForwardingSections
                    forwarding={list.forwarding}
                    onResume={(sendDue) => void run(() => resumeForwarding(sendDue))}
                />
            )}
            {isFailed && (
                <CardSection>
                    <NoItems
                        icon="bx bx-error-circle"
                        text={t("notification_channels.load_failed")}
                        size="small"
                    />
                </CardSection>
            )}

            {list?.channels.map((channel) => (
                <ChannelRow
                    key={channel.channelId}
                    channel={channel}
                    isForwarding={isForwarding}
                    addressChangedAt={isForwarding
                        ? addressDetails[channel.channelId]?.changedAt
                        : channel.status?.addressChangedAt}
                    isSignedOut={isForwarding && !!addressDetails[channel.channelId]?.isSignedOut}
                    testResult={testResults[channel.channelId]}
                    onToggle={(isOn) => toggle(channel, isOn)}
                    onReview={() => review(channel)}
                    onDisable={() => void disable(channel)}
                    onEdit={() => edit(channel)}
                    onDelete={() => void remove(channel)}
                    onTest={() => void test(channel)}
                />
            ))}
            {list?.channels.length === 0 && (
                <CardSection>
                    <NoItems
                        icon="bx bx-broadcast"
                        text={t("notification_channels.no_channels")}
                        size="small"
                    />
                </CardSection>
            )}

            {addable.length > 0 && (
                <ItemCreationRow buttons={addable.map(({ view, entry }) => ({
                    name: entry.addButtonName,
                    label: t(entry.addLabelKey),
                    icon: entry.addIcon,
                    onClick: () => setOpenDialog({ kind: "built-in", type: view.type })
                }))} />
            )}
            {unavailable.map(({ view, entry }) => (
                <CardSection key={view.type} className="notification-type-unavailable">
                    {t(entry.unavailableKey)}
                </CardSection>
            ))}

            {list && openDialog?.kind === "channel" && dialogChannel && (
                <ChannelDialog
                    key={dialogChannel.channelId}
                    channel={dialogChannel}
                    onChanged={() => void reload()}
                    onClosed={() => setOpenDialog(undefined)}
                />
            )}
            {list && openDialog?.kind === "built-in" && TypeDialog
                && (dialogChannel || !openDialog.channelId) && (
                <TypeDialog
                    key={openDialog.channelId ?? openDialog.type}
                    channel={dialogChannel}
                    forwarding={list.forwarding}
                    onChanged={() => void reload()}
                    onClosed={() => setOpenDialog(undefined)}
                />
            )}
        </Card>
    );
}

interface ForwardingSectionsProps {
    forwarding: NotificationForwardingState;
    onResume(sendDue: boolean): void;
}

/** The warnings that say why this instance does not forward. */
function ForwardingSections({ forwarding, onResume }: ForwardingSectionsProps) {
    const { off, pause, isRecordReadable, recordName } = forwarding;
    const isKeyringLocked = forwarding.isForwardingInstance && forwarding.isKeyringLocked;

    return <>
        {off && (
            <CardSection className="notification-forwarding-off">
                <Admonition type="caution">{t(`notification_channels.off.${off}`)}</Admonition>
            </CardSection>
        )}
        {!isRecordReadable && (
            <CardSection className="notification-forwarding-record">
                <Admonition type="caution">
                    {t("notification_channels.record_unreadable", { name: recordName })}
                </Admonition>
            </CardSection>
        )}
        {isKeyringLocked && (
            <CardSection className="notification-forwarding-keyring">
                <Admonition type="caution">
                    {t("notification_channels.keyring_locked")}{" "}
                    <PageLink
                        href={ADVANCED_OPTIONS_LINK}
                        text={t("notification_channels.keyring_locked_link")}
                    />
                </Admonition>
            </CardSection>
        )}
        {pause && (
            <CardSection className="notification-forwarding-pause">
                <Admonition type="caution">
                    <p>
                        {t("notification_channels.pause", { time: formatDateTime(pause.since) })}
                    </p>
                    <ul>
                        {pause.causes.map((cause) => (
                            <li key={cause}>{t(`notification_channels.pause_causes.${cause}`)}</li>
                        ))}
                    </ul>
                    <div className="notification-forwarding-actions">
                        <Button
                            name="send-due-notifications"
                            kind="primary"
                            size="small"
                            text={t("notification_channels.send_due")}
                            onClick={() => onResume(true)}
                        />
                        <Button
                            name="skip-due-notifications"
                            size="small"
                            text={t("notification_channels.skip_due")}
                            onClick={() => onResume(false)}
                        />
                    </div>
                </Admonition>
            </CardSection>
        )}
    </>;
}

interface ChannelRowProps {
    channel: NotificationChannelView;
    isForwarding: boolean;
    /** When the address of a built-in channel last changed. */
    addressChangedAt?: string;
    /** Whether the channel uses OAuth 2.0 and is not signed in, refused tokens included. */
    isSignedOut: boolean;
    testResult?: NotificationChannelTestResponse;
    onToggle(isOn: boolean): void;
    /** Opens the review of the channel, to enable it again. */
    onReview(): void;
    onDisable(): void;
    onEdit(): void;
    onDelete(): void;
    onTest(): void;
}

/** A channel: its title and state, its status, and what can be done with it. */
function ChannelRow(props: ChannelRowProps) {
    const { channel, isForwarding, onToggle, onEdit, onDelete, onTest } = props;
    const { state, kind } = channel;
    const notices = getNotices(props);
    // A built-in channel of a type that this version lacks can only be switched or deleted.
    const isKnownKind = kind === "script" || getBuiltInChannelType(channel.type) !== null;

    return (
        <OptionCardSection
            className="notification-channel"
            label={
                <span className="notification-channel-title">
                    <Icon icon={channel.icon} />
                    <span className="notification-channel-name">
                        {markBidiControls(channel.title)}
                    </span>
                    {state === "changed" && (
                        <Badge
                            className="notification-channel-changed"
                            icon="bx bx-error"
                            text={t("notification_channels.states.changed")}
                            outline
                        />
                    )}
                </span>
            }
            description={getStatusLines(props).join("\n")}
            subSections={notices}
            subSectionsVisible={notices.length > 0}
        >
            <span className="tn-card-option-actions">
                {isKnownKind && state === "enabled" && (
                    <ActionButton
                        icon="bx bx-paper-plane"
                        text={t("notification_channels.send_test")}
                        onClick={onTest}
                    />
                )}
                {isKnownKind && (kind === "built-in" || state === "enabled") && (
                    <ActionButton
                        icon="bx bx-edit"
                        text={t("notification_channels.edit")}
                        onClick={onEdit}
                    />
                )}
                {kind === "built-in" && (
                    <ActionButton
                        className="destructive-action-icon"
                        icon="bx bx-trash"
                        text={t("notification_channels.delete")}
                        onClick={onDelete}
                    />
                )}
            </span>
            <FormToggle currentValue={state !== "found"} onChange={onToggle} />
        </OptionCardSection>
    );
}

/** The sections below a channel's row: the states that need an action, and its last test. */
function getNotices({ channel, testResult, onReview, onDisable, onEdit }: ChannelRowProps) {
    const notices: JSX.Element[] = [];
    if (channel.state === "changed") {
        notices.push(
            <ChannelNotice key="changed" text={t("notification_channels.changed_notice")}>
                <Button
                    name="review-channel"
                    size="micro"
                    text={t("notification_channels.review_again")}
                    onClick={onReview}
                />
            </ChannelNotice>
        );
    }
    if (channel.recordHold === "missing") {
        notices.push(
            <ChannelNotice key="missing" text={t("notification_channels.record_missing")}>
                <Button
                    name="enable-channel-again"
                    size="micro"
                    text={t("notification_channels.enable_again")}
                    onClick={onReview}
                />
                <Button
                    name="disable-channel"
                    size="micro"
                    text={t("notification_channels.disable")}
                    onClick={onDisable}
                />
            </ChannelNotice>
        );
    }
    if (channel.isTemplateBound === false) {
        notices.push(
            <ChannelNotice key="template" text={t("notification_channels.template_unbound")}>
                <Button
                    name="bind-webhook-template"
                    size="micro"
                    text={t("notification_channels.enter_credentials")}
                    onClick={onEdit}
                />
            </ChannelNotice>
        );
    }
    if (testResult) {
        notices.push(<TestResult key="test" result={testResult} />);
    }
    return notices;
}

function ChannelNotice({ text, children }: { text: string; children: ComponentChildren }) {
    return (
        <CardSection className="notification-channel-notice">
            <span className="notification-channel-notice-text">{text}</span>
            <span className="notification-channel-notice-actions">{children}</span>
        </CardSection>
    );
}

/**
 * The outcome of a test send, with the HTTP or SMTP status of a failure and the message of a
 * script's error as text.
 */
function TestResult({ result }: { result: NotificationChannelTestResponse }) {
    const status = getTestStatus(result);

    return (
        <CardSection className="notification-channel-test-result">
            <span>
                {t("notification_channels.test_result", { outcome: getOutcomeText(result.code) })}
            </span>
            <code className="notification-channel-test-code">{result.code}</code>
            {status && <code className="notification-channel-test-status">{status}</code>}
            {result.diagnostic && (
                <pre className="notification-channel-diagnostic">{result.diagnostic}</pre>
            )}
        </CardSection>
    );
}

/** The list of channels, loaded at once, after `reload()` and after changes that concern them. */
function useChannelList() {
    const [ list, setList ] = useState<NotificationChannelListResponse>();
    const [ isFailed, setIsFailed ] = useState(false);
    const lastRequest = useRef(0);

    const reload = useCallback(async () => {
        const request = ++lastRequest.current;
        try {
            const loaded = await listChannels();
            if (request === lastRequest.current) {
                setList(loaded);
                setIsFailed(false);
            }
        } catch {
            if (request === lastRequest.current) {
                setIsFailed(true);
            }
        }
    }, []);

    useEffect(() => {
        void reload();
    }, [ reload ]);
    useReloadOnChannelChanges(list?.channels, reload);

    return { list, isFailed, reload };
}

/**
 * Loads the list again, once the changes stop, after a `frontend-update` that changes a channel
 * record, the note of a script channel, or an attribute that makes a note a channel.
 */
function useReloadOnChannelChanges(
    channels: NotificationChannelView[] | undefined,
    reload: () => Promise<void>
) {
    const channelIds = useRef(new Set<string>());
    channelIds.current = new Set(channels?.map(({ channelId }) => channelId));

    useEffect(() => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const onMessage = (message: WebSocketMessage) => {
            if (message.type !== "frontend-update" || !message.data.entityChanges.some(
                (change) => concernsChannels(change, channelIds.current))) {
                return;
            }
            clearTimeout(timer);
            timer = setTimeout(() => void reload(), RELOAD_DELAY_MS);
        };

        subscribeToMessages(onMessage);
        return () => {
            clearTimeout(timer);
            unsubscribeToMessage(onMessage);
        };
    }, [ reload ]);
}

/**
 * On the forwarding instance: what each built-in channel keeps of its address, as its type reads
 * it from the keyring. A read that fails gives nothing.
 */
function useAddressDetails(list: NotificationChannelListResponse | undefined) {
    const [ details, setDetails ] = useState<Record<string, AddressDetails>>({});

    useEffect(() => {
        if (!list?.forwarding.isForwardingInstance) {
            return;
        }

        let isCancelled = false;
        const withAddress = list.channels.flatMap(({ channelId, kind, type, isAddressSet }) => {
            const builtInType = kind === "built-in" && isAddressSet
                ? getBuiltInChannelType(type)
                : null;
            return builtInType ? [ { channelId, builtInType } ] : [];
        });
        void Promise.all(withAddress.map(async ({ channelId, builtInType }) => {
            try {
                return [ channelId, await builtInType.readAddressDetails(channelId) ] as const;
            } catch {
                return [ channelId, {} ] as const;
            }
        })).then((entries) => {
            if (!isCancelled) {
                setDetails(Object.fromEntries(entries));
            }
        });
        return () => {
            isCancelled = true;
        };
    }, [ list ]);

    return details;
}

function concernsChannels(change: EntityChange, channelIds: Set<string>) {
    if (change.entityName === "notification_channel_records") {
        return true;
    }
    if (change.entityName === "notes") {
        return channelIds.has(change.entityId);
    }
    if (change.entityName === "attributes") {
        const row = change.entity as { noteId?: string; name?: string } | undefined;
        return channelIds.has(row?.noteId ?? "") || CHANNEL_ATTRIBUTE_NAMES.has(row?.name ?? "");
    }
    return false;
}

/** The status lines of a channel's row, below its title. */
function getStatusLines({ channel, isForwarding, addressChangedAt, isSignedOut }: ChannelRowProps) {
    const { kind, runsOn, state, recordHold, status } = channel;
    const lines = [ getTypeLine(channel) ];

    if (recordHold === "pending") {
        lines.push(state === "found"
            ? t("notification_channels.record_pending_disable")
            : t("notification_channels.record_pending_enable"));
    } else if (recordHold === "full") {
        lines.push(t("notification_channels.record_full"));
    }
    if (channel.isNotRunnable) {
        lines.push(t("notification_channels.not_runnable"));
    }
    if (kind === "script" && runsOn === "backend" && status?.runsBackendScripts === false) {
        lines.push(t("notification_channels.status_backend_scripting_off"));
    }
    if (kind === "built-in") {
        const builtInType = getBuiltInChannelType(channel.type);
        if (!builtInType) {
            lines.push(t("notification_channels.type_unknown"));
        } else if (!channel.isAddressSet) {
            lines.push(isForwarding
                ? t(builtInType.addressUnsetKey)
                : t(builtInType.addressUnsetElsewhereKey));
        } else if (addressChangedAt) {
            lines.push(t("notification_channels.address_changed", {
                time: formatDateTime(addressChangedAt)
            }));
        }
        if (isSignedOut) {
            lines.push(t("notification_channels.not_signed_in"));
        }
    }

    const counts = runsOn === "frontend" ? channel.localCounts : status?.counts;
    if (counts) {
        lines.push(runsOn === "frontend"
            ? t("notification_channels.local_counts", { ...counts })
            : t("notification_channels.counts", { ...counts }));
        if (counts.sentPublic > 0) {
            lines.push(t("notification_channels.counts_public", { count: counts.sentPublic }));
        }
        if (counts.waitingForBudget > 0) {
            lines.push(t("notification_channels.waiting_for_budget", {
                count: counts.waitingForBudget
            }));
        }
    }
    const errorLine = runsOn === "backend" && status ? getLastErrorLine(status) : null;
    if (errorLine) {
        lines.push(errorLine);
    }
    if (runsOn === "backend" && status?.runningSince) {
        lines.push(t("notification_channels.running_since", {
            time: formatDateTime(status.runningSince)
        }));
    }
    return lines;
}

/** The name of a channel's type and where it runs. A type that the card lacks has no name. */
function getTypeLine({ kind, type, runsOn }: NotificationChannelView) {
    const typeKey = kind === "script"
        ? SCRIPT_TYPE_KEYS[runsOn]
        : getBuiltInChannelType(type)?.nameKey;
    const runsOnText = runsOn === "backend"
        ? t("notification_channels.status_runs_on_backend")
        : t("notification_channels.status_runs_on_frontend");
    return typeKey ? `${t(typeKey)} • ${runsOnText}` : runsOnText;
}

/** The line of the last error, with the status that the receiver or mail server answered. */
function getLastErrorLine(status: NotificationChannelStatus) {
    const { lastErrorCode, lastHttpStatus, lastSmtpStatus } = status;
    if (!lastErrorCode) {
        return null;
    }
    if (lastErrorCode === "http" && lastHttpStatus) {
        return t("notification_channels.last_error_http", { status: lastHttpStatus });
    }
    if (lastErrorCode === "auth" && lastSmtpStatus) {
        return t("notification_channels.last_error_auth", { status: lastSmtpStatus });
    }
    if (lastErrorCode === "smtp" && lastSmtpStatus) {
        return t("notification_channels.last_error_smtp", { status: lastSmtpStatus });
    }
    return t("notification_channels.last_error", { error: getOutcomeText(lastErrorCode) });
}

/** The HTTP or SMTP status of a failed test send, or `null` without one. */
function getTestStatus({ httpStatus, smtpStatus }: NotificationChannelTestResponse) {
    if (httpStatus !== undefined) {
        return t("notification_channels.test_status_http", { status: httpStatus });
    }
    if (smtpStatus !== undefined) {
        return t("notification_channels.test_status_smtp", { status: smtpStatus });
    }
    return null;
}

/** The types of the list that the card knows, split by whether this instance can run them. */
function getCreatableTypes(types: NotificationChannelTypeView[]) {
    const known = types.flatMap((view) => {
        const entry = getBuiltInChannelType(view.type);
        return entry ? [ { view, entry } ] : [];
    });
    return {
        addable: known.filter(({ view }) => view.isAvailable),
        unavailable: known.filter(({ view }) => !view.isAvailable)
    };
}
