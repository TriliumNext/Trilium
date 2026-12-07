/**
 * @module
 *
 * A fake backend for the specs of settings cards and dialogs. `mockServer()` sends each request of
 * `services/server` to `backend`, which answers from the routes that the spec sets, and
 * `mockModal()` renders a dialog without Bootstrap. The factories of `vi.mock()` load them with a
 * dynamic import.
 */
import { type ComponentChildren, createPortal } from "preact";
import { useEffect, useRef } from "preact/hooks";

/** The requests that `keyboard_actions.ts` and `options.ts` send as they load. */
const LOAD_ROUTES: Record<string, unknown> = { "GET keyboard-actions": [], "GET options": {} };

/** The requests of the spec, and the answer of each route by its method and URL. */
export const backend = {
    state: {
        calls: [] as { route: string; body?: unknown }[],
        routes: {} as Record<string, unknown>
    },
    /** Looks a request up in `routes` by its method and URL. A function there can throw. */
    send(method: string, url: string, body?: unknown) {
        const route = `${method} ${url}`;
        backend.state.calls.push({ route, body });
        const answer = route in LOAD_ROUTES ? LOAD_ROUTES[route] : backend.state.routes[route];
        return typeof answer === "function" ? answer() : answer;
    }
};

/** The module `services/server`, which sends every request to `backend`. */
export function mockServer() {
    return {
        default: {
            get: async (url: string) => backend.send("GET", url),
            getWithSilentErrors: async (url: string) => backend.send("GET", url),
            getWithSilentNotFound: async (url: string) => backend.send("GET", url),
            post: async (url: string, body?: unknown) => backend.send("POST", url, body),
            postWithSilentErrors: async (url: string, body?: unknown) =>
                backend.send("POST", url, body),
            patch: async (url: string, body?: unknown) => backend.send("PATCH", url, body),
            put: async (url: string, body?: unknown) => backend.send("PUT", url, body),
            remove: async (url: string, _componentId?: string, body?: unknown) =>
                backend.send("DELETE", url, body),
            withCredentials: async (method: string, url: string, body: unknown) =>
                backend.send(`${method} with credentials`, url, body)
        }
    };
}

/** The module `services/i18n`, whose `t()` returns the key and its options. */
export function mockI18n() {
    return {
        t: (key: string, options?: object) => (options ? `${key} ${JSON.stringify(options)}` : key),
        translationsInitializedPromise: Promise.resolve()
    };
}

/** The module `react/Modal`, with `FakeModal` as its component. */
export function mockModal() {
    return { default: FakeModal };
}

interface FakeModalProps {
    className?: string;
    show?: boolean;
    portal?: boolean;
    helpPageId?: string;
    footer?: ComponentChildren;
    onSubmit?: () => void;
    onHidden?: () => void;
    children?: ComponentChildren;
}

/**
 * Renders on `document.body` for `portal`, and calls `onHidden` once hidden, as the real `Modal`
 * does. The help button names its page in `data-help-page`.
 */
function FakeModal({
    className, show, portal, helpPageId, footer, onSubmit, onHidden, children
}: FakeModalProps) {
    const wasShown = useRef(false);
    useEffect(() => {
        if (show) {
            wasShown.current = true;
        } else if (wasShown.current) {
            wasShown.current = false;
            onHidden?.();
        }
    }, [ show ]);
    if (!show) {
        return null;
    }
    const dialog = (
        <div className={`modal ${className ?? ""}`}>
            {helpPageId && (
                <button type="button" className="help-button" data-help-page={helpPageId} />
            )}
            <form onSubmit={(e) => { e.preventDefault(); onSubmit?.(); }}>
                <div className="modal-body">{children}</div>
                <div className="modal-footer">{footer}</div>
            </form>
        </div>
    );
    return portal ? createPortal(dialog, document.body) : dialog;
}
