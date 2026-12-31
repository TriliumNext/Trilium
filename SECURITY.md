# Security Policy

## Supported Versions

Only the latest stable release is supported. Security fixes ship in the next stable release, which can be a patch or a minor version, and are not backported to older ones. We may make an exception for a critical vulnerability.

Vulnerabilities that exist only in a nightly build or a release candidate are welcome as reports. We fix them before the stable release, normally without an advisory.

## Reporting a Vulnerability

**Please report all security vulnerabilities through [GitHub Security Advisories](https://github.com/TriliumNext/Trilium/security/advisories/new).** We do not accept security reports via email, public issues, or other channels.

### Before You Report

- Reproduce the problem on the latest stable release. A finding based only on reading the code is not enough.
- Check it against the [trust model](#trust-model) and the [scope](#scope) below, and against the [published advisories](https://github.com/TriliumNext/Trilium/security/advisories).
- Send one report per root cause. If the same missing check affects several endpoints, list them all in one report.
- If you used an AI tool or a scanner, verify the result yourself first.

### What to Include

- The affected version, the platform (server, desktop, web app, mobile, web clipper) and any non-default configuration
- What the attacker has at the start: no access, a link to a share, a file the user imports, an ETAPI token, and so on
- Steps to reproduce or a proof of concept
- What the attacker gains
- A suggested fix, if you have one

### Response Timeline

- **Initial response**: Within 7 days
- **Triage decision**: Within 14 days
- **Fix timeline**: Depends on severity and complexity

## Trust Model

Trilium is a single-user application. Its security boundary lies between the owner and everyone else, not between parts of the owner's own setup.

**Trusted**, with full access to the knowledge base:

- The owner, once signed in, and the scripts they write or enable
- Devices that sync with the instance, once authenticated
- Holders of an ETAPI token, except for the title and content of protected notes

**Not trusted:**

- Anyone who can reach the server without signing in, including on the local network
- Visitors of shared notes
- Other websites open in the user's browser
- Content the user did not author: imported files, clipped pages, link previews, embedded web pages

## Scope

### In Scope

A vulnerability lets someone or something untrusted cross that boundary. For example:

- Remote code execution
- Bypassing authentication, including two-factor authentication and single sign-on
- Script running in the application from content the user did not author (XSS)
- SQL injection or path traversal
- Reading notes that were never shared, or bypassing `#shareCredentials`
- Reading the title or content of a protected note without a protected session
- Server-side requests to internal addresses triggered by note content
- Escaping the sandbox of a plugin or of the desktop application

### Out of Scope

#### Self-XSS / Self-Injection

Users can intentionally create notes containing scripts, HTML, or other executable content. This is by design: the scripting system lets users extend Trilium with their own JavaScript. A report that requires users to put malicious content into their own notes is not a vulnerability.

#### Authenticated User Actions

Actions that require valid authentication and only affect the authenticated user's own data are generally not vulnerabilities. The same applies to an instance whose owner turned authentication off.

#### Sync Peers

An authenticated sync peer can read and write the whole knowledge base, scripts included. What such a peer can do by sending crafted data is therefore not a vulnerability, though we do harden this path. Becoming a peer without the right credentials **is in scope**.

#### Protected Notes

Protection encrypts the title and content of a note, its revisions and its attachments. It does not hide or lock anything else. Without a protected session it is still possible, by design, to:

- See that a protected note exists, its place in the tree, its type, dates and sizes, and its attributes
- Change its attributes, or move, clone or delete it

These are out of scope for anyone who already has access to the instance. Disclosing any of this to someone without access, such as a visitor of a shared page, **is in scope**.

#### Instances That Are Not Set Up Yet

A new instance has no password, so whoever reaches it first can set it up. Do not expose it to an untrusted network before completing the setup. Attacks on an instance that already holds a knowledge base **are in scope**, including while it shows the setup screen or after a password reset.

#### Published (Shared) Note Content

A shared note is published by its owner and rendered as authored, raw HTML included. Trilium also supports scripts on shared pages deliberately, through `~shareJs` and `~shareTemplate`. Reports that reduce to "a note's own HTML or JavaScript executes for visitors to the page publishing it" are out of scope, however the content was written.

What crosses out of the published page **is in scope**: disclosing notes that were never shared, bypassing `#shareCredentials`, or reaching the authenticated session of someone who merely visited. So is a bypass of the sanitization that the importers and the web clipper apply.

Two related problems are correctness bugs, which we fix but do not treat as vulnerabilities:

- Reaching or listing a note marked `#shareHiddenFromTree`. The label only keeps a note out of navigation and search; anyone with its URL or ID can read it.
- The share renderer building broken markup from the publisher's own values.

#### Electron Architecture

User scripts can run arbitrary JavaScript in the renderer, so "a user script can call the frontend API" is out of scope. Escapes from the renderer **are in scope**: gaining Node.js access, bypassing the preload bridge (`window.electronApi`), or breaking out of the isolation of Web View notes.

#### The CSRF Token Being Readable From the Page

The client has to read `glob.csrfToken` to send it with each API call. The token proves that a request came from our own page; it is not a barrier to script already running there. Neither reading it nor using it from such a script is a finding on its own. How the script got to run is the report we want.

Real failures of the protection **are in scope**:

- A state-changing endpoint that accepts a cross-origin request
- A token that validates against a session other than its own
- The `trilium-csrf` cookie or the session cookie losing `httpOnly` or its `sameSite` attribute
- On the desktop, a request over TCP being treated as one from the `trilium-app://` protocol, which skips the check

#### Private Addresses Reached by a Configured LLM Endpoint

Models often run locally, so the base URL of an LLM provider can point to loopback, private (RFC 1918), unique-local and carrier-grade NAT (`100.64.0.0/10`, used by Tailscale) addresses. "An authenticated user can point the LLM base URL at a host on the local network" is out of scope, including what the connection reveals about that host.

Link-local addresses (`169.254.0.0/16`) and the cloud metadata endpoints `100.100.100.200` and `fd00:ec2::254` stay blocked, and redirects are not followed. Bypassing **those** guards is in scope, as is reaching them without authentication. Requests made on behalf of note content follow a stricter rule: public addresses only.

#### Denial of Service by the Owner

Slowing down your own instance, for example with extremely large notes or many operations, is out of scope. Denial of service by an unauthenticated visitor or through an imported file **is in scope**.

#### Missing Security Headers on Non-Sensitive Endpoints

We omit security headers on endpoints where they provide no practical benefit.

#### Dependencies and Third-Party Code

A vulnerable dependency or Docker base image is in scope only if the vulnerability can be exploited through Trilium. Report problems in a third-party plugin, theme or script to its author.

## Coordinated Disclosure

1. **Report received**: we acknowledge the report and begin triage.
2. **Fix developed**: we develop and test the fix.
3. **Fix released**: the fix ships in a stable release, whose release notes do not detail the vulnerability.
4. **Advisory published**: about 30 days after that stable release, to give users time to upgrade.

We request a CVE for advisories of High or Critical severity. Advisories of Moderate or Low severity are published without one.

Please keep the details private until the advisory is published. We credit reporters in the advisory unless they prefer to remain anonymous.

## Security Updates

Keep your installation up to date. To hear about new releases, watch the repository on GitHub and select the releases.
