import { render } from "preact";
import { act } from "preact/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";

interface FieldProps {
    currentValue: string;
    onChange(html?: string): void;
    onInitialized(editor: unknown): void;
}
const field = vi.hoisted(() => ({ props: undefined as FieldProps | undefined, setText: vi.fn() }));
vi.mock("../../react/CKEditor", async () => {
    const { useImperativeHandle } = await import("preact/hooks");
    return {
        default: (props: FieldProps & { apiRef: Parameters<typeof useImperativeHandle>[0] }) => {
            field.props = props;
            useImperativeHandle(props.apiRef, () => ({ setText: field.setText }));
            return <div className="field" />;
        }
    };
});

import { renderInto } from "../../../test/render";
import NodeMemo from "./NodeMemo";

type Props = Parameters<typeof NodeMemo>[0];

beforeEach(() => {
    field.setText.mockClear();
});

describe("the memo field", () => {
    it("writes the memo once it is left, and only if it changed", () => {
        const { onCommit, leave } = mount({ memo: "<p>Old</p>" });

        leave();
        field.props?.onChange("<p>Old</p>");
        leave();
        expect(onCommit).not.toHaveBeenCalled();

        field.props?.onChange("<p>New</p>");
        expect(onCommit).not.toHaveBeenCalled();
        leave();
        leave();
        expect(onCommit).toHaveBeenCalledExactlyOnceWith("<p>New</p>");

        // An emptied field takes the memo away.
        field.props?.onChange(undefined);
        leave();
        expect(onCommit).toHaveBeenLastCalledWith("");
    });

    it("writes what was typed to the node being left, never to the one selected next", () => {
        const first = vi.fn();
        const second = vi.fn();
        const { update, leave } = mount({ selectionKey: "a", memo: null, onCommit: first });
        field.props?.onChange("<p>About A</p>");

        update({ selectionKey: "b", memo: null, onCommit: second });
        expect(first).toHaveBeenCalledExactlyOnceWith("<p>About A</p>");
        // Both memos are empty, so the field has to be told to drop the text of the first node.
        expect(field.setText).toHaveBeenLastCalledWith("");

        // The editor reports the memo handed to it as a change too.
        field.props?.onChange("");
        leave();
        expect(second).not.toHaveBeenCalled();
    });

    it("is locked while read-only, and writes nothing then", () => {
        const { editor, update, leave, onCommit } = mount({ memo: "<p>Old</p>", readOnly: true });
        expect(editor.locks.size).toBe(1);
        field.props?.onChange("<p>New</p>");
        leave();
        expect(onCommit).not.toHaveBeenCalled();

        update({ readOnly: false });
        expect(editor.locks.size).toBe(0);
        update({ readOnly: true });
        expect(editor.locks.size).toBe(1);
    });
});

/** Mounts the field and hands it an editor, whose `leave()` takes the focus away from it. */
function mount(initial: Partial<Props>) {
    const onCommit = vi.fn();
    let props: Props = { selectionKey: "a", memo: null, readOnly: false, onCommit, ...initial };
    let container = document.createElement("div");
    act(() => {
        container = renderInto(<NodeMemo {...props} />);
    });

    let onFocusChange: ((event: unknown, name: string, isFocused: boolean) => void) | undefined;
    const locks = new Set<string>();
    const editor = {
        locks,
        enableReadOnlyMode: (lock: string) => locks.add(lock),
        disableReadOnlyMode: (lock: string) => locks.delete(lock),
        ui: {
            focusTracker: {
                on: (_name: string, listener: typeof onFocusChange) => (onFocusChange = listener)
            }
        }
    };
    act(() => field.props?.onInitialized(editor));

    return {
        editor,
        onCommit,
        leave: () => act(() => {
            onFocusChange?.({}, "isFocused", true);
            onFocusChange?.({}, "isFocused", false);
        }),
        update: (changes: Partial<Props>) => act(() => {
            props = { ...props, ...changes };
            render(<NodeMemo {...props} />, container);
        })
    };
}
