# Architecture

## Main Components

- popup/main.html / main.ts - Entry point for extension popup.
- options/main.html / main.ts - Entry point for the options page, which manages site rules (util/rules.ts).
- content-scripts/replace-date.ts - Content script to replace `Date` and `Intl.DateTimeFormat` implementations. Runs in 'MAIN' (non-isolated) mode to be able to interfere with scripts in page context.
- content-scripts/send-active.ts - Content script that sends an event when the extension is active in the current tab. (used for keeping icon state in sync.) Runs in isolated mode to allow calling extension APIs.
- content-scripts/auto-apply.ts - Content script that applies site rules: at `document_start` (top frame, ISOLATED world) it matches the page URL against the rules stored in `chrome.storage`, writes the matched state into `sessionStorage` (same keys as util/inject.ts) and dispatches the state-update event for replace-date.ts. Since the storage read is asynchronous, it reloads the page once if page scripts already started before the state landed.
- worker.ts - Background script / service worker to update UI state when changing tabs, navigating between sites, or when receiving events from send-active.ts. Copies the top frame's state into child frames as they commit (`webNavigation.onCommitted` → `propagateStateToFrame`), since cross-origin iframes have their own per-origin `sessionStorage`. When auto-apply reports that the asynchronous top-frame state is ready, the worker also sweeps all already-committed child frames; this closes the race where a child committed before the rule lookup completed without relying on a service-worker timer. It also answers `getSessionNonce` requests from auto-apply.ts. Content scripts are declared statically in the manifest (the extension has `<all_urls>` host permissions), so they inject reliably even when the worker is not running, e.g. right after browser startup; the worker only cleans up dynamic registrations left behind by earlier versions.
- util/inject.ts - Functions injected by the popup (via `chrome.scripting`) to read and write the extension state. Writers run in 'ISOLATED' mode, readers in 'MAIN' mode (see State Storage below).
- util/rules.ts - Site rule storage (in `chrome.storage`) and matching (longest matching URL prefix wins; a rule with empty prefix is the default rule).

![Component diagram](./components.svg)

## State Storage

The extension state (fake date, time zone, tick start timestamp) is stored in the page's `sessionStorage`. This keeps the state per-origin and scoped to the tab session, and makes it available to `replace-date.ts` at `document_start`, before any page script runs.

Because the state lives in page storage, hostile pages can interfere with it (see [#45](https://github.com/cpulvermacher/time-travel/issues/45) and [#54](https://github.com/cpulvermacher/time-travel/issues/54)). Two measures guard against this:

- **Reads in the content script** (`fake-date/storage.ts`) use a reference to `sessionStorage` captured at `document_start`, before the page can replace it. The current state is also cached in `window.__timeTravelState`, so it survives a page calling `sessionStorage.clear()` for the lifetime of the page.
- **Reads from the popup and the toolbar icon** (`util/inject.ts`, via `content-script-state.ts`) are injected into the 'MAIN' world and read `replace-date.ts`'s in-memory state (`window.__timeTravelState`) rather than `sessionStorage`. This way the popup and icon reflect the active state even after the page cleared or blocked `sessionStorage`.
- **Writes from the popup** (`util/inject.ts`) are injected into the 'ISOLATED' world, whose `sessionStorage` bindings the page cannot tamper with (the underlying data is still shared with the page). After a write, the isolated-world function dispatches a `timeTravelStateUpdate` `CustomEvent` on `document`; `replace-date.ts` listens for it (in the 'MAIN' world) and re-reads the state.
- **Surviving reloads:** if a page clears or blocks `sessionStorage`, the live state is kept in `window.__timeTravelState` for the page lifetime. On `pagehide`, `replace-date.ts` writes the state back into `sessionStorage` (via the captured original methods), so the next load reads it at `document_start`. This works even if the page clears storage on every load.

Note: `pagehide` is not guaranteed to fire on abnormal teardown (tab crash, mobile tab discard); in those cases the state is lost on the next load.

## Site Rules

Site rules (auto-apply) reuse the same per-tab/per-origin `sessionStorage` state. Two extra sessionStorage keys coordinate rules with manual popup use:

- `timeTravelAutoApplied` holds the signature (util/rules.ts `ruleSignature`) of the applied rule. auto-apply skips re-applying while the signature matches (so a ticking clock is not reset on every navigation), re-applies when the rule changed, and clears the state when the rule no longer matches.
- `timeTravelManualOverride` is set by the popup's writers in util/inject.ts whenever the user changes the state manually; auto-apply then leaves the tab alone for the rest of the tab session. Adding a rule from the popup or the popup's "Resume site rules" button clears the marker again (inject.clearManualOverride).
- Browsers restore `sessionStorage` when reopening (session restore), which would make a manual override permanent. To detect this, the worker keeps a nonce in `chrome.storage.session` (cleared on browser exit); auto-apply requests it via the `getSessionNonce` runtime message (which also wakes the worker at browser startup) and stamps it into `timeTravelSessionNonce`. A mismatch means the tab data is from a previous browser session, and the stale manual override is cleared.
