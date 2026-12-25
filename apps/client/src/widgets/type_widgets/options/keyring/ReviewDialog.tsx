import "./ReviewDialog.css";

import type { ScriptSecretReview, ScriptSecretsOwnerView } from "@triliumnext/commons";
import { useEffect, useState } from "preact/hooks";

import { t } from "../../../../services/i18n";
import { getScriptReview } from "../../../../services/keyring";
import Admonition from "../../../react/Admonition";
import Button from "../../../react/Button";
import LoadingSpinner from "../../../react/LoadingSpinner";
import Modal from "../../../react/Modal";
import { ScriptReviewCard } from "../notification_channels/ChannelDialog";
import { getKeyringMessage } from "./keyring_messages";

interface ReviewDialogProps {
    owner: ScriptSecretsOwnerView;
    onClosed(): void;
}

/**
 * The page's own view of what a script runs, for reading along. The authority of the device shows
 * the server's copy, which decides.
 */
export default function ReviewDialog({ owner, onClosed }: ReviewDialogProps) {
    const [ isShown, setIsShown ] = useState(true);
    const [ review, setReview ] = useState<ScriptSecretReview>();
    const [ error, setError ] = useState<string>();

    useEffect(() => {
        getScriptReview(owner.noteId)
            .then(setReview, (e: unknown) => setError(getKeyringMessage(e)));
    }, [ owner.noteId ]);

    return (
        <Modal
            className="keyring-review-dialog"
            size="lg"
            scrollable
            stackable
            portal
            title={t("keyring.review_title", { title: owner.title })}
            show={isShown}
            onHidden={onClosed}
            footer={<Button text={t("common.close")} onClick={() => setIsShown(false)} />}
        >
            {!review && !error && <LoadingSpinner />}
            {error && <Admonition type="caution">{error}</Admonition>}
            {review && <>
                {review.hasProtectedNote && (
                    <Admonition type="caution">{t("keyring.protected_note")}</Admonition>
                )}
                <p className="keyring-review-secrets">
                    {review.secretNames.length > 0
                        ? t("keyring.review_secrets", { names: review.secretNames.join(", ") })
                        : t("keyring.review_no_secrets")}
                </p>
                <p className="keyring-review-digest">
                    {t("keyring.review_digest", { digest: review.digest })}
                </p>
                <ScriptReviewCard
                    className="keyring-review"
                    heading={t("keyring.review_heading")}
                    description={t("keyring.review_description")}
                    text={review.reviewText}
                />
            </>}
        </Modal>
    );
}
