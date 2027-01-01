import "./WebView.css";

import { WEBVIEW_SESSION_PARTITION } from "@triliumnext/commons/src/lib/shared_constants.js";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";

import appContext from "../../components/app_context";
import FNote from "../../entities/fnote";
import attributes from "../../services/attributes";
import { t } from "../../services/i18n";
import toast from "../../services/toast";
import utils from "../../services/utils";
import { getWebPageUrl, isAppOriginUrl } from "../../utils/url";
import Button from "../react/Button";
import FormGroup from "../react/FormGroup";
import FormTextBox from "../react/FormTextBox";
import { useNoteLabel } from "../react/hooks/note";
import SetupForm from "./helpers/SetupForm";
import { TypeWidgetProps } from "./type_widget";

const isElectron = utils.isElectron();
const HELP_PAGE = "1vHRoWCEjj0L";

export default function WebView({ note, ntxId }: TypeWidgetProps) {
    const [ webViewSrcLabel ] = useNoteLabel(note, "webViewSrc");
    const webViewSrc = getWebPageUrl(webViewSrcLabel);
    const [ disabledWebViewSrc ] = useNoteLabel(note, "disabled:webViewSrc");

    if (disabledWebViewSrc) {
        return <DisabledWebView note={note} url={disabledWebViewSrc} />;
    }

    if (!webViewSrc) {
        return <SetupWebView note={note} />;
    }

    return isElectron
        ? <DesktopWebView src={webViewSrc} ntxId={ntxId} />
        : <BrowserWebView src={webViewSrc} ntxId={ntxId} />;
}

export function DesktopWebView({ src, ntxId }: { src: string, ntxId: string | null | undefined }) {
    const webviewRef = useRef<HTMLElement>(null);

    useEffect(() => {
        const webview = webviewRef.current;
        if (!webview) return;

        function onBlur() {
            if (document.activeElement === webview && ntxId) {
                appContext.tabManager.activateNoteContext(ntxId);
            }
        }

        webview.addEventListener("focus", onBlur);
        return () => {
            webview.removeEventListener("focus", onBlur);
        };
    }, [ ntxId ]);

    // The dedicated partition keeps remote guest pages out of the renderer's
    // default session: separate cookie jar/storage, and no access to the
    // trilium-app:// protocol (per-session registry), so embedded sites can
    // neither ride the app's session cookie nor reach its origin.
    return <webview
        ref={webviewRef}
        src={src}
        key={src}
        partition={WEBVIEW_SESSION_PARTITION}
        class="note-detail-web-view-content"
    />;
}

function BrowserWebView({ src, ntxId }: { src: string, ntxId: string | null | undefined }) {
    const iframeRef = useRef<HTMLIFrameElement>(null);

    useEffect(() => {
        function onBlur() {
            if (document.activeElement === iframeRef.current && ntxId) {
                appContext.tabManager.activateNoteContext(ntxId);
            }
        }

        window.addEventListener("blur", onBlur);
        return () => {
            window.removeEventListener("blur", onBlur);
        };
    }, [ ntxId ]);

    // A page of the app's own origin, such as a shared note, could otherwise act as the user.
    const sandbox = isAppOriginUrl(src)
        ? "allow-scripts allow-popups"
        : "allow-same-origin allow-scripts allow-popups";
    return <iframe
        ref={iframeRef}
        src={src}
        key={src}
        class="note-detail-web-view-content"
        sandbox={sandbox} />;
}

function SetupWebView({note}: {note: FNote}) {
    const [ , setSrcLabel] = useNoteLabel(note, "webViewSrc");
    const [ src, setSrc ] = useState("");

    const submit = useCallback((value: string) => {
        const url = getWebPageUrl(value);
        if (!url) {
            toast.showErrorTitleAndMessage(t("web_view_setup.invalid_url_title"),
                t("web_view_setup.invalid_url_message"));
            return;
        }

        setSrcLabel(url);
    }, [ setSrcLabel ]);

    return (
        <SetupForm
            icon="bx bx-globe-alt" inAppHelpPage={HELP_PAGE}
            onSubmit={() => submit(src)}
        >
            <FormGroup name="web-view-src-detail" label={t("web_view_setup.title")}>
                <input className="form-control"
                    type="text"
                    value={src}
                    placeholder={t("web_view_setup.url_placeholder")}
                    onChange={(e) => {setSrc((e.target as HTMLInputElement)?.value);}}
                />
            </FormGroup>

            <Button
                text={t("web_view_setup.create_button")}
                kind="primary"
                keyboardShortcut="Enter"
            />
        </SetupForm>
    );
}

function DisabledWebView({ note, url }: { note: FNote, url: string }) {
    return (
        <SetupForm icon="bx bx-globe-alt" inAppHelpPage={HELP_PAGE}>
            <FormGroup name="web-view-src-detail" label={t("web_view_setup.disabled_description")}>
                <FormTextBox
                    type="url"
                    currentValue={url}
                    disabled
                />
            </FormGroup>

            <Button
                text={t("web_view_setup.disabled_button_enable")}
                icon="bx bx-check-shield"
                onClick={() => attributes.toggleDangerousAttribute(note, "label", "webViewSrc", true)}
                kind="primary"
            />
        </SetupForm>
    );
}
