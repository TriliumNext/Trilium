import "./ConfirmationDialog.css";

import type { KeyringConfirmationRequest, KeyringConfirmationTicket } from "@triliumnext/commons";
import { useEffect, useRef, useState } from "preact/hooks";

import { t } from "../../../../services/i18n";
import {
    confirmInWindow, confirmWithCode, confirmWithCredentials, requestConfirmation
} from "../../../../services/keyring";
import toast from "../../../../services/toast";
import Admonition from "../../../react/Admonition";
import Button from "../../../react/Button";
import FormGroup from "../../../react/FormGroup";
import FormTextBox from "../../../react/FormTextBox";
import LoadingSpinner from "../../../react/LoadingSpinner";
import Modal from "../../../react/Modal";
import { ScriptReviewCard } from "../notification_channels/ChannelDialog";
import { getKeyringMessage } from "./keyring_messages";

interface ConfirmationDialogProps {
    request: KeyringConfirmationRequest;
    /** The title of the script that an approval names. */
    title?: string;
    /** Called once the operation is carried out, also after the dialog closed. */
    onConfirmed(): void;
    onClosed(): void;
}

/**
 * Asks the device's authority to confirm an approval or a reset: a code from the server's output,
 * the password in this page, or the answer in the desktop app's own window.
 */
export default function ConfirmationDialog(props: ConfirmationDialogProps) {
    const { request, title, onConfirmed, onClosed } = props;
    const [ isShown, setIsShown ] = useState(true);
    const [ ticket, setTicket ] = useState<KeyringConfirmationTicket>();
    const [ error, setError ] = useState<string>();
    const [ isBusy, setIsBusy ] = useState(false);
    const [ code, setCode ] = useState("");
    const [ password, setPassword ] = useState("");
    const [ secondFactor, setSecondFactor ] = useState("");
    const isMounted = useRef(true);

    /** Sends the answer of the ticket. The operation is carried out once it succeeds. */
    async function finish(answer: () => Promise<unknown>) {
        setIsBusy(true);
        setError(undefined);
        try {
            await answer();
        } catch (e) {
            if (isMounted.current) {
                setError(getKeyringMessage(e));
                setIsBusy(false);
            }
            return;
        }
        toast.showMessage(request.kind === "reset"
            ? t("keyring.confirmed_reset")
            : t("keyring.confirmed_approve", { title }));
        onConfirmed();
        if (isMounted.current) {
            setIsBusy(false);
            setIsShown(false);
        }
    }

    useEffect(() => {
        requestConfirmation(request).then((answer) => {
            if (!isMounted.current) {
                return;
            }
            setTicket(answer);
            if (answer.authority === "native") {
                void finish(() => confirmInWindow(answer.ticketId));
            }
        }, (e: unknown) => {
            if (isMounted.current) {
                setError(getKeyringMessage(e));
            }
        });
        return () => {
            isMounted.current = false;
        };
    }, []);

    function submit() {
        if (!ticket || isBusy) {
            return;
        }
        if (ticket.authority === "console") {
            void finish(() => confirmWithCode(ticket.ticketId, code));
        } else if (ticket.authority === "page") {
            void finish(() => confirmWithCredentials(ticket.ticketId,
                { password, code: secondFactor }));
        }
    }

    const isAnswered = ticket?.authority === "console" || ticket?.authority === "page";

    return (
        <Modal
            className="keyring-confirmation-dialog"
            size={ticket?.authority === "page" ? "lg" : "md"}
            scrollable
            stackable
            portal
            title={request.kind === "reset"
                ? t("keyring.confirm_reset_title")
                : t("keyring.confirm_approve_title", { title })}
            show={isShown}
            onHidden={onClosed}
            onSubmit={submit}
            footer={<>
                <Button text={t("common.cancel")} onClick={() => setIsShown(false)} />
                {isAnswered && (
                    <Button
                        name="confirm-keyring-change"
                        kind="primary"
                        text={t("keyring.confirm")}
                        disabled={isBusy}
                    />
                )}
            </>}
        >
            {!ticket && !error && <LoadingSpinner />}
            {ticket && <TicketBody
                ticket={ticket}
                code={code}
                password={password}
                secondFactor={secondFactor}
                onCode={setCode}
                onPassword={setPassword}
                onSecondFactor={setSecondFactor}
            />}
            {ticket?.authority === "native" && isBusy && <LoadingSpinner />}
            {error && <Admonition type="caution">{error}</Admonition>}
        </Modal>
    );
}

interface TicketBodyProps {
    ticket: KeyringConfirmationTicket;
    code: string;
    password: string;
    secondFactor: string;
    onCode(code: string): void;
    onPassword(password: string): void;
    onSecondFactor(code: string): void;
}

/** What the authority of the ticket asks for, and where it shows the text of the change. */
function TicketBody(props: TicketBodyProps) {
    const { ticket, code, password, secondFactor, onCode, onPassword, onSecondFactor } = props;
    const ticketLine = (
        <p className="keyring-ticket">
            {t("keyring.confirm_ticket", { ticketId: ticket.ticketId })}
        </p>
    );

    if (ticket.authority === "console") {
        return <>
            <p>{t("keyring.confirm_console", { fileName: ticket.fileName })}</p>
            {ticketLine}
            <FormGroup name="keyring-confirmation-code" label={t("keyring.confirm_code")}>
                <FormTextBox
                    autocomplete="off"
                    spellcheck={false}
                    autoFocus
                    currentValue={code}
                    onChange={onCode}
                />
            </FormGroup>
        </>;
    }

    if (ticket.authority === "page") {
        return <>
            <ScriptReviewCard
                className="keyring-confirmation-text"
                heading={t("keyring.confirm_ticket", { ticketId: ticket.ticketId })}
                description={t("keyring.confirm_page")}
                text={ticket.text ?? ""}
            />
            <FormGroup name="keyring-confirmation-password" label={t("credentials.password")}>
                <FormTextBox
                    type="password"
                    autocomplete="current-password"
                    currentValue={password}
                    onChange={onPassword}
                />
            </FormGroup>
            {ticket.isCodeAsked && (
                <FormGroup
                    name="keyring-confirmation-second-factor"
                    label={t("credentials.code")}
                    description={t("credentials.code_description")}
                >
                    <FormTextBox
                        autocomplete="one-time-code"
                        currentValue={secondFactor}
                        onChange={onSecondFactor}
                    />
                </FormGroup>
            )}
        </>;
    }

    return <>
        <p>{t("keyring.confirm_native")}</p>
        {ticketLine}
    </>;
}
