import "./Admonition.css";

import clsx from "clsx";
import { ComponentChildren, HTMLAttributes } from "preact";

import { t } from "../../services/i18n";
import Collapsible from "./Collapsible";
import Icon from "./Icon";

interface AdmonitionProps extends Pick<HTMLAttributes<HTMLDivElement>, "style"> {
    type: "warning" | "note" | "caution";
    children: ComponentChildren;
    className?: string;
}

export default function Admonition({ type, children, className, ...props }: AdmonitionProps) {
    return (
        <div className={clsx("admonition", type, className)} role="alert" {...props}>
            {children}
        </div>
    );
}

/**
 * The notice beside every field that takes a secret, shown while the page is not in a secure
 * context: what is typed there crosses the network in clear text.
 */
export function PlainHttpSecretNotice() {
    if (window.isSecureContext) {
        return null;
    }
    return <Admonition type="caution" className="plain-http-secret-notice">
        {t("keyring.plain_http_notice")}
    </Admonition>;
}

/**
 * An {@link Admonition} at the top of a scrolling modal body, for a message that must stay in view,
 * such as the outcome of a save. It covers the padding of the body and stays at its top while the
 * body scrolls. Render it as the first child of the body.
 */
export function StickyAdmonition(props: AdmonitionProps) {
    // The wrapper paints the modal background under the translucent fill of the admonition.
    return (
        <div className="sticky-admonition">
            <Admonition {...props} />
        </div>
    );
}

interface ExtendedAdmonitionProps extends AdmonitionProps {
    /** Boxicons class for the icon, e.g. `bx bx-error-circle`. */
    icon: string;
    /** Bold heading shown next to the icon. Omit to show just the icon inline with the body. */
    title?: string;
    /** Optional content revealed by a collapsible below the body. */
    details?: ComponentChildren;
    /** Label for the details collapsible toggle; provide it whenever `details` is set. */
    detailsLabel?: string;
}

/**
 * An {@link Admonition} with a richer layout: an icon + title header, a body
 * (`children`) and an optional collapsible "details" section. Reuse for inline
 * error/notice cards that need more than a single block of text.
 */
export function ExtendedAdmonition({ type, icon, title, details, detailsLabel, className, children, ...props }: ExtendedAdmonitionProps) {
    return (
        <div className={clsx("admonition", "extended-admonition", type, className, { "no-title": !title })} role="alert" {...props}>
            {title && (
                <div className="admonition-header">
                    <Icon icon={icon} />
                    <span className="admonition-title">{title}</span>
                </div>
            )}
            <div className="admonition-body">
                {!title && <Icon icon={icon} />}
                {children}
            </div>
            {details && (
                <Collapsible className="admonition-details" title={detailsLabel ?? ""}>
                    {details}
                </Collapsible>
            )}
        </div>
    );
}
