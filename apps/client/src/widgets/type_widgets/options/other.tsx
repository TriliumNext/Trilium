import "./other.css";

import { SANITIZER_DEFAULT_ALLOWED_TAGS } from "@triliumnext/commons/src/lib/shared_constants.js";
import { useMemo, useState } from "preact/hooks";

import { t } from "../../../services/i18n";
import search from "../../../services/search";
import { NO_SEARCH_ENGINE, SEARCH_ENGINE_PRESETS } from "../../../services/search_engine";
import server from "../../../services/server";
import toast from "../../../services/toast";
import Button from "../../react/Button";
import { Card, CardSection, OptionCardSection } from "../../react/Card";
import FormDropdownList from "../../react/FormDropdownList";
import FormTextBox, { FormTextBoxWithUnit } from "../../react/FormTextBox";
import FormToggle from "../../react/FormToggle";
import {
    useTriliumOption, useTriliumOptionBool, useTriliumOptionJson
} from "../../react/hooks/options";
import OptionsPageHeader from "./components/OptionsPageHeader";
import TimeSelector from "./components/TimeSelector";

export default function OtherSettings() {
    return (
        <>
            <OptionsPageHeader />
            <NewNoteSettings />
            <CanvasSettings />
            <SearchSettings />
            <SearchEngineSettings />
            <NoteErasureTimeout />
            <AttachmentErasureTimeout />
            <RevisionSettings />
            <HtmlImportTags />
            <ShareSettings />
        </>
    );
}

function NewNoteSettings() {
    const [ opensInNewTab, setOpensInNewTab ] = useTriliumOptionBool("openCreatedNotesInNewTab");
    const [ opensClickedInNewTab, setOpensClickedInNewTab ] = useTriliumOptionBool("openClickedNotesInNewTab");

    return (
        <Card heading={t("new_note_settings.title")}>
            <OptionCardSection
                name="open-created-notes-in-new-tab"
                label={t("new_note_settings.open_in_new_tab")}
                description={t("new_note_settings.open_in_new_tab_description")}
            >
                <FormToggle currentValue={opensInNewTab} onChange={setOpensInNewTab} />
            </OptionCardSection>

            <OptionCardSection
                name="open-clicked-notes-in-new-tab"
                label={t("new_note_settings.open_clicked_in_new_tab")}
                description={t("new_note_settings.open_clicked_in_new_tab_description")}
            >
                <FormToggle currentValue={opensClickedInNewTab} onChange={setOpensClickedInNewTab} />
            </OptionCardSection>
        </Card>
    );
}

function CanvasSettings() {
    const [ isThinStroke, setThinStroke ] = useTriliumOptionBool("canvasThinStroke");

    return (
        <Card heading={t("note_types.canvas")}>
            <OptionCardSection
                name="canvas-thin-stroke"
                label={t("canvas.thin_stroke")}
                description={t("canvas.thin_stroke_description")}
            >
                <FormToggle currentValue={isThinStroke} onChange={setThinStroke} />
            </OptionCardSection>
        </Card>
    );
}

function SearchSettings() {
    const [ fuzzyEnabled, setFuzzyEnabled ] = useTriliumOptionBool("searchEnableFuzzyMatching");
    const [ autocompleteFuzzy, setAutocompleteFuzzy ] = useTriliumOptionBool("searchAutocompleteFuzzy");

    return (
        <Card heading={t("search.title")}>
            <OptionCardSection
                name="search-fuzzy-matching"
                label={t("search.fuzzy_matching_label")}
                description={t("search.fuzzy_matching_description")}
            >
                <FormToggle currentValue={fuzzyEnabled} onChange={setFuzzyEnabled} />
            </OptionCardSection>

            <OptionCardSection
                name="search-autocomplete-fuzzy"
                label={t("search.autocomplete_fuzzy_label")}
                description={t("search.autocomplete_fuzzy_description")}
            >
                <FormToggle currentValue={autocompleteFuzzy} onChange={setAutocompleteFuzzy} />
            </OptionCardSection>
        </Card>
    );
}

function SearchEngineSettings() {
    const [ name, setName ] = useTriliumOption("customSearchEngineName");
    const [ url, setUrl ] = useTriliumOption("customSearchEngineUrl");
    const [ customChosen, setCustomChosen ] = useState(false);
    const choice = customChosen ? CUSTOM_SEARCH_ENGINE : getSearchEngineChoice(url);

    const choices = useMemo(() => [
        { value: NO_SEARCH_ENGINE, title: t("search_engine.none"), icon: "bx bx-block" },
        ...SEARCH_ENGINE_PRESETS.map(({ url, nameKey, icon }, index) => ({
            value: url, title: t(nameKey), icon, dividerBefore: index === 0
        })),
        {
            value: CUSTOM_SEARCH_ENGINE, title: t("search_engine.custom"),
            icon: "bx bx-edit-alt", dividerBefore: true
        }
    ], []);

    function choose(value: string) {
        if (value === CUSTOM_SEARCH_ENGINE) {
            setCustomChosen(true);
            if (url === NO_SEARCH_ENGINE) {
                setName("");
                setUrl("");
            }
            return;
        }

        setCustomChosen(false);
        const preset = SEARCH_ENGINE_PRESETS.find((preset) => preset.url === value);
        setName(preset ? t(preset.nameKey) : "");
        setUrl(value);
    }

    return (
        <Card
            heading={t("search_engine.title")}
            description={t("search_engine.custom_search_engine_info")}
        >
            <OptionCardSection
                name="search-engine"
                label={t("search_engine.engine_label")}
                subSectionsVisible={choice === CUSTOM_SEARCH_ENGINE}
                subSections={[
                    <OptionCardSection
                        key="name"
                        className="search-engine-name"
                        name="custom-name"
                        label={t("search_engine.custom_name_label")}
                    >
                        <FormTextBox
                            currentValue={name} onBlur={setName}
                            placeholder={t("search_engine.custom_name_placeholder")}
                        />
                    </OptionCardSection>,
                    <OptionCardSection
                        key="url"
                        name="custom-url"
                        label={t("search_engine.custom_url_label")}
                        description={t("search_engine.custom_url_description")}
                        stacked
                    >
                        <FormTextBox
                            type="url"
                            currentValue={url} onBlur={setUrl}
                            placeholder={t("search_engine.custom_url_placeholder")}
                        />
                    </OptionCardSection>
                ]}
            >
                <FormDropdownList
                    className="search-engine-picker"
                    values={choices} keyProperty="value" titleProperty="title"
                    iconProperty="icon" dividerBeforeProperty="dividerBefore"
                    currentValue={choice} onChange={choose}
                />
            </OptionCardSection>
        </Card>
    );
}

const CUSTOM_SEARCH_ENGINE = "custom";

/** The dropdown entry for a stored URL. An empty one is DuckDuckGo, as in the context menu. */
export function getSearchEngineChoice(url: string) {
    if (url === NO_SEARCH_ENGINE) return NO_SEARCH_ENGINE;
    if (!url) return SEARCH_ENGINE_PRESETS[0].url;
    const isPreset = SEARCH_ENGINE_PRESETS.some((preset) => preset.url === url);
    return isPreset ? url : CUSTOM_SEARCH_ENGINE;
}

function NoteErasureTimeout() {
    return (
        <Card
            heading={t("note_erasure_timeout.note_erasure_timeout_title")}
            description={t("note_erasure_timeout.description")}
        >
            <OptionCardSection

                name="erase-entities-after"
                label={t("note_erasure_timeout.erase_notes_after")}
                description={t("note_erasure_timeout.erase_notes_after_description")}
            >
                <TimeSelector
                    name="erase-entities-after"
                    optionValueId="eraseEntitiesAfterTimeInSeconds" optionTimeScaleId="eraseEntitiesAfterTimeScale"
                />
            </OptionCardSection>

            <OptionCardSection
                label={t("note_erasure_timeout.erase_deleted_notes_now")}
                description={t("note_erasure_timeout.manual_erasing_description")}
            >
                <Button
                    name="erase-deleted-notes-now-button"
                    text={t("note_erasure_timeout.erase_now_button")}
                    size="micro"
                    onClick={() => {
                        server.post("notes/erase-deleted-notes-now").then(() => {
                            toast.showMessage(t("note_erasure_timeout.deleted_notes_erased"));
                        });
                    }}
                />
            </OptionCardSection>
        </Card>
    );
}

function AttachmentErasureTimeout() {
    return (
        <Card
            heading={t("attachment_erasure_timeout.attachment_erasure_timeout")}
            description={t("attachment_erasure_timeout.description")}
        >
            <OptionCardSection

                name="erase-unused-attachments-after"
                label={t("attachment_erasure_timeout.erase_attachments_after")}
                description={t("attachment_erasure_timeout.erase_attachments_after_description")}
            >
                <TimeSelector
                    name="erase-unused-attachments-after"
                    optionValueId="eraseUnusedAttachmentsAfterSeconds" optionTimeScaleId="eraseUnusedAttachmentsAfterTimeScale"
                />
            </OptionCardSection>

            <OptionCardSection
                label={t("attachment_erasure_timeout.erase_unused_attachments_now")}
                description={t("attachment_erasure_timeout.manual_erasing_description")}
            >
                <Button
                    name="erase-unused-attachments-now-button"
                    text={t("attachment_erasure_timeout.erase_now_button")}
                    size="micro"
                    onClick={() => {
                        server.post("notes/erase-unused-attachments-now").then(() => {
                            toast.showMessage(t("attachment_erasure_timeout.unused_attachments_erased"));
                        });
                    }}
                />
            </OptionCardSection>
        </Card>
    );
}

function RevisionSettings() {
    const [ revisionSnapshotNumberLimit, setRevisionSnapshotNumberLimit ] = useTriliumOption("revisionSnapshotNumberLimit");
    const [ revisionIgnoreNamedSnapshots, setRevisionIgnoreNamedSnapshots ] = useTriliumOptionBool("revisionIgnoreNamedSnapshots");

    return (
        <Card heading={t("revisions_snapshot.title")}>
            <OptionCardSection

                name="revision-snapshot-time-interval"
                label={t("revisions_snapshot_interval.snapshot_time_interval_label")}
                description={t("revisions_snapshot_interval.note_revisions_snapshot_description_short")}
            >
                <TimeSelector
                    name="revision-snapshot-time-interval"
                    optionValueId="revisionSnapshotTimeInterval" optionTimeScaleId="revisionSnapshotTimeIntervalTimeScale"
                    minimumSeconds={10}
                />
            </OptionCardSection>

            <OptionCardSection

                name="revision-snapshot-number-limit"
                label={t("revisions_snapshot_limit.snapshot_number_limit_label")}
                description={t("revisions_snapshot_limit.note_revisions_snapshot_limit_description_short")}
            >
                <FormTextBoxWithUnit
                    type="number" min={-1}
                    currentValue={revisionSnapshotNumberLimit}
                    unit={t("revisions_snapshot_limit.snapshot_number_limit_unit")}
                    onBlur={value => {
                        const newValue = parseInt(value, 10);
                        if (!isNaN(newValue) && newValue >= -1) {
                            setRevisionSnapshotNumberLimit(newValue);
                        }
                    }}
                />
            </OptionCardSection>

            <OptionCardSection
                name="revision-keep-named-snapshots"
                label={t("revisions_snapshot_limit.keep_named_revisions_label")}
                description={t("revisions_snapshot_limit.keep_named_revisions_description")}
            >
                <FormToggle currentValue={revisionIgnoreNamedSnapshots} onChange={setRevisionIgnoreNamedSnapshots} />
            </OptionCardSection>

            <OptionCardSection
                label={t("revisions_snapshot_limit.erase_excess_revision_snapshots")}
                description={t("revisions_snapshot_limit.erase_excess_revision_snapshots_description")}
            >
                <Button
                    name="erase-excess-revisions-button"
                    text={t("revisions_snapshot_limit.erase_now_button")}
                    size="micro"
                    // A negative limit keeps every snapshot, so nothing is excess and the erasure
                    // would report success having dropped nothing. Offered again as soon as a
                    // limit is set.
                    disabled={parseInt(revisionSnapshotNumberLimit, 10) < 0}
                    onClick={async () => {
                        await server.post("revisions/erase-all-excess-revisions");
                        toast.showMessage(t("revisions_snapshot_limit.erase_excess_revision_snapshots_prompt"));
                    }}
                />
            </OptionCardSection>
        </Card>
    );
}

function HtmlImportTags() {
    const [ allowedHtmlTags, setAllowedHtmlTags ] = useTriliumOptionJson<readonly string[]>("allowedHtmlTags");
    const parsedValue = allowedHtmlTags.join(" ");

    return (
        <Card
            heading={t("import.html_import_tags.title")}
            description={t("import.html_import_tags.description")}
        >
            <CardSection className="other-html-tags">
                <textarea
                    className="allowed-html-tags"
                    spellcheck={false}
                    placeholder={t("import.html_import_tags.placeholder")}
                    value={parsedValue}
                    onBlur={e => {
                        const tags = e.currentTarget.value
                            .split(/[\n,\s]+/) // Split on newlines, commas, or spaces
                            .map((tag) => tag.trim())
                            .filter((tag) => tag.length > 0);
                        setAllowedHtmlTags(tags);
                    }}
                />

                <Button
                    name="reset-allowed-html-tags-button"
                    text={t("import.html_import_tags.reset_button")}
                    size="micro"
                    onClick={() => setAllowedHtmlTags(SANITIZER_DEFAULT_ALLOWED_TAGS)}
                />
            </CardSection>
        </Card>
    );
}

function ShareSettings() {
    const [ redirectBareDomain, setRedirectBareDomain ] = useTriliumOptionBool("redirectBareDomain");
    const [ showLogInShareTheme, setShowLogInShareTheme ] = useTriliumOptionBool("showLoginInShareTheme");

    return (
        <Card heading={t("share.title")}>
            <OptionCardSection
                name="redirect-bare-domain"
                label={t("share.redirect_bare_domain")}
                description={t("share.redirect_bare_domain_description")}
            >
                <FormToggle
                    currentValue={redirectBareDomain}
                    onChange={async value => {
                        if (value) {
                            const shareRootNotes = await search.searchForNotes("#shareRoot");
                            const sharedShareRootNote = shareRootNotes.find((note) => note.isShared());

                            if (sharedShareRootNote) {
                                toast.showMessage(t("share.share_root_found", { noteTitle: sharedShareRootNote.title }));
                            } else if (shareRootNotes.length > 0) {
                                toast.showError(t("share.share_root_not_shared", { noteTitle: shareRootNotes[0].title }));
                            } else {
                                toast.showError(t("share.share_root_not_found"));
                            }
                        }
                        setRedirectBareDomain(value);
                    }}
                />
            </OptionCardSection>

            <OptionCardSection
                name="show-login-in-share-theme"
                label={t("share.show_login_link")}
                description={t("share.show_login_link_description")}
            >
                <FormToggle currentValue={showLogInShareTheme} onChange={setShowLogInShareTheme} />
            </OptionCardSection>
        </Card>
    );
}
