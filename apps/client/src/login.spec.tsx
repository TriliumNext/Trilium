import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// t() returns the key, and the time where one is given, so assertions are not tied to English text;
// initLocale is a no-op (no http backend under test).
vi.mock("./services/i18n", () => ({
    t: (key: string, options?: { time?: string }) =>
        (options?.time ? `${key} ${options.time}` : key),
    initLocale: vi.fn(),
    getCurrentLanguage: () => "en"
}));

import { App, PasswordLogin } from "./login";

let container: HTMLDivElement;
function renderInto(vnode: preact.ComponentChild) {
    container = document.createElement("div");
    document.body.appendChild(container);
    render(vnode, container);
    return container;
}

function unmount() {
    act(() => render(null, container));
    container.remove();
}

/**
 * Submits `form` and renders the answer. The mocked request settles within microtasks, so one task
 * later the answer is known, and the end of `act()` runs the effect that shows the banner.
 */
function submitForm(form: HTMLFormElement | null) {
    return act(async () => {
        form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
        await new Promise((resolve) => setTimeout(resolve));
    });
}

function mockFetch(resp: { ok?: boolean; status?: number; json?: () => Promise<unknown> } | "reject") {
    const fn = resp === "reject"
        ? vi.fn().mockRejectedValue(new Error("network down"))
        : vi.fn().mockResolvedValue({ ok: false, status: 200, json: async () => ({}), ...resp });
    globalThis.fetch = fn as typeof fetch;
    return fn;
}

afterEach(() => {
    unmount();
    vi.restoreAllMocks();
});

describe("PasswordLogin", () => {
    function setup(totpEnabled = false) {
        const c = renderInto(<PasswordLogin illustration={null} totpEnabled={totpEnabled} initialError={null} />);
        const form = c.querySelector("form");
        const password = c.querySelector('input[name="password"]') as HTMLInputElement;
        const totp = c.querySelector('input[name="totpToken"]') as HTMLInputElement | null;
        const submit = () => submitForm(form);
        // Asserted on the banner the user actually reads rather than on a callback: the form owns
        // reporting its own failures now, so that is where the outcome shows up.
        const shownError = () => c.querySelector(".page-error")?.textContent ?? "";
        return { shownError, password, totp, submit };
    }

    it("posts the password read from the DOM (autofill-safe) and navigates on success", async () => {
        const assign = vi.spyOn(window.location, "assign").mockImplementation(() => {});
        const fetchFn = mockFetch({ ok: true, status: 200 });
        const { password, submit } = setup();

        // Simulate browser autofill: set .value WITHOUT firing an input event.
        password.value = "autofilled";
        await submit();

        const body = fetchFn.mock.calls[0]?.[1]?.body as URLSearchParams;
        expect(body.get("password")).toBe("autofilled");
        expect(assign).toHaveBeenCalledWith(".");
    });

    it("reopens the address it was shown at, without the login marker", async () => {
        const startUrl = window.location.href;
        try {
            const assign = vi.spyOn(window.location, "assign").mockImplementation(() => {});
            const reload = vi.spyOn(window.location, "reload").mockImplementation(() => {});
            mockFetch({ ok: true, status: 200 });

            // A print link: the same address with a fragment, which assign() would only scroll to.
            window.history.replaceState(null, "", "/?print#root/abc");
            const first = setup();
            first.password.value = "secret";
            first.submit();
            await flush();
            expect(reload).toHaveBeenCalledOnce();
            expect(assign).not.toHaveBeenCalled();
            render(null, container);
            container.remove();

            // GET /login lands on `?login`, which the address after login drops.
            window.history.replaceState(null, "", "/?login&print#root/abc");
            const second = setup();
            second.password.value = "secret";
            second.submit();
            await flush();
            expect(assign).toHaveBeenCalledWith(".?print#root/abc");
        } finally {
            window.history.replaceState(null, "", startUrl);
        }
    });

    it("includes the TOTP token only when TOTP is enabled", async () => {
        vi.spyOn(window.location, "assign").mockImplementation(() => {});
        const fetchFn = mockFetch({ ok: true, status: 200 });
        const { password, totp, submit } = setup(true);
        password.value = "secret";
        if (totp) totp.value = "123456";
        await submit();

        const body = fetchFn.mock.calls[0]?.[1]?.body as URLSearchParams;
        expect(body.get("totpToken")).toBe("123456");
    });

    it("asks to be remembered only while the box is checked", async () => {
        vi.spyOn(window.location, "assign").mockImplementation(() => {});
        const fetchFn = mockFetch({ ok: true, status: 200 });
        const { submit } = setup();
        const sent = () => (fetchFn.mock.lastCall?.[1]?.body as URLSearchParams).get("rememberMe");
        const box = container.querySelector<HTMLInputElement>("input[type=checkbox]");

        const isInitiallyChecked = !!box?.checked;
        await submit();
        expect(sent()).toBe(isInitiallyChecked ? "1" : null);
        act(() => box?.click());
        expect(box?.checked).toBe(!isInitiallyChecked);
        await submit();
        expect(sent()).toBe(isInitiallyChecked ? null : "1");
    });

    it("reports an incorrect password on 401 {factor:'password'}", async () => {
        mockFetch({ ok: false, status: 401, json: async () => ({ factor: "password" }) });
        const { shownError, password, submit } = setup();
        password.value = "wrong";
        await submit();
        expect(shownError()).toContain("login.incorrect-password");
    });

    it("reports a bad TOTP for a 6-digit second factor", async () => {
        mockFetch({ ok: false, status: 401, json: async () => ({ factor: "totp" }) });
        const { shownError, password, totp, submit } = setup(true);
        password.value = "secret";
        if (totp) totp.value = "123456";
        await submit();
        expect(shownError()).toContain("login.incorrect-totp");
    });

    it("reports a bad recovery code when the second factor has recovery-code shape", async () => {
        mockFetch({ ok: false, status: 401, json: async () => ({ factor: "totp" }) });
        const { shownError, password, totp, submit } = setup(true);
        password.value = "secret";
        if (totp) totp.value = "abcdefghijklmnopqrstuv=="; // 22 chars + "=="
        await submit();
        expect(shownError()).toContain("login.incorrect-recovery-code");
    });

    it("says why a second factor was refused besides a wrong code", async () => {
        const waitUntil = Date.parse("2026-11-26T10:00:00Z");
        const time = new Date(waitUntil).toLocaleString();
        const cases = [
            [ { reason: "wait", waitUntil }, `login.totp-wait ${time}` ],
            [ { reason: "step-ahead", waitUntil }, `login.totp-step-ahead ${time}` ],
            [ { reason: "unreadable" }, "login.factor-unreadable" ],
            [ { reason: "removed" }, "login.factor-removed" ]
        ] as const;

        for (const [ refusal, message ] of cases) {
            mockFetch({
                ok: false,
                status: 401,
                json: async () => ({ factor: "totp", ...refusal })
            });
            const { shownError, password, totp, submit } = setup(true);
            password.value = "secret";
            if (totp) totp.value = "123456";
            await submit();

            expect(shownError()).toContain(message);
            unmount();
        }
    });

    it("reports a wrong password for an unreadable 401, and reads no other failure", async () => {
        mockFetch({
            ok: false,
            status: 401,
            json: async () => {
                throw new SyntaxError("Unexpected token '<'");
            }
        });
        const unreadable = setup(true);
        unreadable.password.value = "secret";
        if (unreadable.totp) unreadable.totp.value = "123456";
        await unreadable.submit();
        expect(unreadable.shownError()).toContain("login.incorrect-password");
        unmount();

        // The error page of a proxy does not refuse a factor, whatever it holds.
        const json = vi.fn(async () => ({ factor: "totp", reason: "removed" }));
        mockFetch({ ok: false, status: 502, json });
        const failed = setup(true);
        failed.password.value = "secret";
        await failed.submit();
        expect(json).not.toHaveBeenCalled();
        expect(failed.shownError()).not.toBe("");
        expect(failed.shownError()).not.toContain("login.factor-removed");
    });

    it("reports rate limiting on 429 rather than a credential error", async () => {
        mockFetch({ ok: false, status: 429 });
        const { shownError, password, submit } = setup();
        password.value = "secret";
        await submit();
        expect(shownError()).toContain("login.too-many-attempts");
    });

    it("reports a connection error when fetch rejects (network failure)", async () => {
        mockFetch("reject");
        const { shownError, password, submit } = setup();
        password.value = "secret";
        await submit();
        expect(shownError()).toContain("login.connection-error");
    });

    it("disables the submit button while a request is in flight", async () => {
        globalThis.fetch = vi.fn().mockReturnValue(new Promise(() => {})) as typeof fetch; // never resolves
        const c = renderInto(<PasswordLogin illustration={null} totpEnabled={false} initialError={null} />);
        const button = c.querySelector('button[type="submit"]') as HTMLButtonElement;
        const password = c.querySelector('input[name="password"]') as HTMLInputElement;
        expect(button.disabled).toBe(false);

        password.value = "secret";
        await submitForm(c.querySelector("form"));
        expect(button.disabled).toBe(true);
    });
});

describe("login App — SSO branch", () => {
    beforeEach(() => {
        window.glob.login = { ssoEnabled: true, ssoIssuerName: "Google", ssoIssuerIcon: "", totpEnabled: false };
    });
    afterEach(() => {
        window.glob.login = undefined;
    });

    it("navigates to the OpenID route when the SSO button is clicked", () => {
        const hrefSpy = vi.spyOn(window.location, "href", "set").mockImplementation(() => {});
        const button = renderInto(<App />).querySelector("button");
        button?.click();
        expect(hrefSpy).toHaveBeenCalledWith("/authenticate");
    });

    it("shows the icon of the provider while it has one that loads", () => {
        expect(renderInto(<App />).querySelector<HTMLElement>(".oidc-login img")).toBeNull();
        unmount();

        window.glob.login = { ssoEnabled: true, ssoIssuerIcon: "idp.svg", totpEnabled: false };
        const icon = renderInto(<App />).querySelector<HTMLElement>(".oidc-login img");
        expect(icon?.getAttribute("src")).toBe("idp.svg");
        expect(icon?.style.display).toBe("");
        icon?.dispatchEvent(new Event("error"));
        expect(icon?.style.display).toBe("none");
    });

    it("shows the one-shot SSO error when present", () => {
        window.glob.login = { ssoEnabled: true, ssoIssuerName: "Google", totpEnabled: false, ssoError: "wrong_account" };
        const c = renderInto(<App />);
        expect(c.textContent).toContain("login.sso-wrong-account");
    });

    it("maps any non-wrong-account SSO error to the not-enrolled message", () => {
        window.glob.login = { ssoEnabled: true, ssoIssuerName: "Google", totpEnabled: false, ssoError: "not_enrolled" };
        const c = renderInto(<App />);
        expect(c.textContent).toContain("login.sso-not-enrolled");
    });

    it("shows the generic connection-failure message when the provider was unreachable", () => {
        window.glob.login = { ssoEnabled: true, ssoIssuerName: "Google", totpEnabled: false, ssoConnectionFailed: true };
        const c = renderInto(<App />);
        expect(c.textContent).toContain("login.sso-connection-failed");
    });

    it("prefers the specific SSO error over the connection-failure message when both are set", () => {
        window.glob.login = { ssoEnabled: true, ssoIssuerName: "Google", totpEnabled: false, ssoError: "wrong_account", ssoConnectionFailed: true };
        const c = renderInto(<App />);
        expect(c.textContent).toContain("login.sso-wrong-account");
        expect(c.textContent).not.toContain("login.sso-connection-failed");
    });
});
