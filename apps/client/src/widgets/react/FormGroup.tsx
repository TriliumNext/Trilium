import "./FormGroup.css";

import clsx from "clsx";
import { cloneElement, ComponentChildren, CSSProperties, RefObject, VNode } from "preact";

import { useUniqueName } from "./hooks/dom";

interface FormGroupProps {
    name: string;
    labelRef?: RefObject<HTMLLabelElement | null>;
    label?: string;
    title?: string;
    className?: string;
    error?: string;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    children: VNode<any>;
    description?: string | ComponentChildren;
    disabled?: boolean;
    style?: CSSProperties;
}

export default function FormGroup({ name, label, title, className, children, description, labelRef, disabled, style, error }: FormGroupProps) {
    const id = useUniqueName(name);
    const childWithId = cloneElement(children, { id });

    return (
        <div className={`form-group ${className} ${disabled ? "disabled" : ""}`} title={title} style={style}>
            { label &&
            <label style={{ width: "100%" }} ref={labelRef} htmlFor={id}>{label}</label>}

            {childWithId}

            {error && <div><small className="form-text text-danger">{error}</small></div>}
            {description && <div><small className="form-text">{description}</small></div>}
        </div>
    );
}

/**
 * Similar to {@link FormGroup} but allows more than one child. Due to this behaviour, there is no automatic ID assignment.
 */
export function FormMultiGroup({ label, children }: { label: string, children: ComponentChildren }) {
    return (
        <div className={`form-group`}>
            {label && <label>{label}</label>}
            {children}
        </div>
    );
}

interface FieldCaptionProps {
    /** The ID of the field that the caption names. */
    htmlFor: string;
    className?: string;
    children: ComponentChildren;
}

/**
 * A caption above a field that the label of its group does not name, such as the second field of
 * a pair. It has the look of that label.
 */
export function FieldCaption({ htmlFor, className, children }: FieldCaptionProps) {
    return (
        <label className={clsx("tn-field-caption", className)} for={htmlFor}>
            {children}
        </label>
    );
}
