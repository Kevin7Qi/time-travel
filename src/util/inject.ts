// Functions injected into the target page. Must be self-contained (no imports/closures), since
// they are serialized for injection. See content-scripts/fake-date/storage.ts for the event names.
//
// Readers run in the MAIN world and read the in-memory state (`window.__timeTravelState`), so the
// popup and icon stay correct even after the page clears or blocks sessionStorage (issues #45/#54).
//
// Writers run in the ISOLATED world, where the page cannot tamper with sessionStorage (issue #54),
// then signal the MAIN world via a `document` CustomEvent: setFakeDate triggers a full refresh,
// setTickStartTimestamp a tick-only merge (so toggling the clock keeps a cleared fake date).

export function getFakeDate() {
    return window.__timeTravelState?.fakeDate ?? null;
}

export function getTimezone() {
    return window.__timeTravelState?.timezone ?? null;
}

/** sets fake date and timezone and triggers a state update. empty date will disable the fake date
 *
 * @param date date string in ISO format (UTC) or empty string to disable
 * @param timezone IANA time zone string, e.g. "Europe/Berlin" or empty string | undefined to use system timezone
 * @returns true on success (so the caller can detect silently failing injections)
 */
export function setFakeDate(date: string, timezone?: string): boolean {
    //needs to be defined locally!
    const FAKE_DATE_STORAGE_KEY = 'timeTravelDate';
    const TIMEZONE_STORAGE_KEY = 'timeTravelTimezone';
    const AUTO_APPLIED_STORAGE_KEY = 'timeTravelAutoApplied';
    const MANUAL_OVERRIDE_STORAGE_KEY = 'timeTravelManualOverride';
    const UPDATE_STATE_EVENT = 'timeTravelStateUpdate';

    try {
        if (date) {
            window.sessionStorage.setItem(FAKE_DATE_STORAGE_KEY, date);
            if (timezone && timezone.trim() !== '') {
                window.sessionStorage.setItem(TIMEZONE_STORAGE_KEY, timezone);
            } else {
                window.sessionStorage.removeItem(TIMEZONE_STORAGE_KEY);
            }
        } else {
            window.sessionStorage.removeItem(FAKE_DATE_STORAGE_KEY);
            window.sessionStorage.removeItem(TIMEZONE_STORAGE_KEY);
        }
        // a manual change wins over site rules for the rest of the tab session
        // (see content-scripts/auto-apply.ts)
        window.sessionStorage.setItem(MANUAL_OVERRIDE_STORAGE_KEY, '1');
        window.sessionStorage.removeItem(AUTO_APPLIED_STORAGE_KEY);
    } catch {
        // sandboxed frame may block sessionStorage access (issue #54); report failure so an
        // allFrames injection isn't rejected by a single unwritable child frame
        return false;
    }

    document.dispatchEvent(new CustomEvent(UPDATE_STATE_EVENT));
    return true;
}

export function getTickStartTimestamp(): string | null {
    const tickStartTimestamp = window.__timeTravelState?.tickStartTimestamp;
    return tickStartTimestamp != null ? String(tickStartTimestamp) : null;
}

/** returns a serializable snapshot of this frame's live state.
 * Must be injected into the MAIN world, where replace-date.ts owns the in-memory state. */
export function getFrameState(): {
    fakeDate: string;
    timezone: string | null;
    tickStartTimestamp: string | null;
} | null {
    const state = window.__timeTravelState;
    if (state === undefined) {
        return null;
    }
    return {
        fakeDate: state.fakeDate,
        timezone: state.timezone,
        tickStartTimestamp: state.tickStartTimestamp != null ? String(state.tickStartTimestamp) : null,
    };
}

/** returns whether replace-date.ts ran in this frame and the state it saw at document_start.
 * The snapshot does not change after a late state update, so the worker can decide whether this
 * particular frame needs one clean reload without relying on origin-shared sessionStorage. */
export function getDocumentStartFrameState(): {
    contentScriptActive: boolean;
    state: {
        fakeDate: string;
        timezone: string | null;
        tickStartTimestamp: string | null;
    } | null;
} {
    return {
        contentScriptActive: window.__timeTravelActive === true,
        state: window.__timeTravelDocumentStartState ?? null,
    };
}

/** enables clock ticking if nowTimestampStr is non-empty
 *
 * @returns true on success (so the caller can detect silently failing injections)
 */
export function setTickStartTimestamp(nowTimestampStr: string): boolean {
    const TICK_START_STORAGE_KEY = 'timeTravelTickStartTimestamp';
    const AUTO_APPLIED_STORAGE_KEY = 'timeTravelAutoApplied';
    const MANUAL_OVERRIDE_STORAGE_KEY = 'timeTravelManualOverride';
    const UPDATE_TICK_EVENT = 'timeTravelTickUpdate';

    try {
        if (!nowTimestampStr) {
            window.sessionStorage.removeItem(TICK_START_STORAGE_KEY);
        } else {
            window.sessionStorage.setItem(TICK_START_STORAGE_KEY, nowTimestampStr);
        }
        // a manual change wins over site rules for the rest of the tab session
        // (see content-scripts/auto-apply.ts)
        window.sessionStorage.setItem(MANUAL_OVERRIDE_STORAGE_KEY, '1');
        window.sessionStorage.removeItem(AUTO_APPLIED_STORAGE_KEY);
    } catch {
        // sandboxed frame may block sessionStorage access (issue #54); report failure so an
        // allFrames injection isn't rejected by a single unwritable child frame
        return false;
    }

    document.dispatchEvent(new CustomEvent(UPDATE_TICK_EVENT));
    return true;
}

/** writes the given state into a (sub)frame's sessionStorage and triggers a state update.
 *
 * Unlike setFakeDate/setTickStartTimestamp this sets no override markers: it is used by the
 * worker to copy the top frame's state into child frames (which may be cross-origin and thus
 * have their own sessionStorage), not for user-initiated changes.
 *
 * @param date date string in ISO format (UTC); must be non-empty
 * @param timezone IANA time zone string, or '' for the browser default
 * @param tickStartTimestamp tick start timestamp as string, or '' for a stopped clock
 * @returns true on success (so the caller can detect silently failing injections)
 */
export function applyFrameState(
    date: string,
    timezone: string,
    tickStartTimestamp: string,
    reloadAfterApply = true
): boolean {
    //needs to be defined locally!
    const FAKE_DATE_STORAGE_KEY = 'timeTravelDate';
    const TIMEZONE_STORAGE_KEY = 'timeTravelTimezone';
    const TICK_START_STORAGE_KEY = 'timeTravelTickStartTimestamp';
    const FRAME_STATE_APPLIED_STORAGE_KEY = 'timeTravelFrameStateApplied';
    const UPDATE_STATE_EVENT = 'timeTravelStateUpdate';
    const stateSignature = JSON.stringify([date, timezone, tickStartTimestamp]);

    let needsReload: boolean;
    try {
        const expectedTimezone = timezone || null;
        const expectedTickStart = tickStartTimestamp || null;
        const stateAlreadyApplied =
            window.sessionStorage.getItem(FRAME_STATE_APPLIED_STORAGE_KEY) === stateSignature &&
            window.sessionStorage.getItem(FAKE_DATE_STORAGE_KEY) === date &&
            window.sessionStorage.getItem(TIMEZONE_STORAGE_KEY) === expectedTimezone &&
            window.sessionStorage.getItem(TICK_START_STORAGE_KEY) === expectedTickStart;
        needsReload = !stateAlreadyApplied;

        if (needsReload) {
            window.sessionStorage.setItem(FAKE_DATE_STORAGE_KEY, date);
            if (timezone) {
                window.sessionStorage.setItem(TIMEZONE_STORAGE_KEY, timezone);
            } else {
                window.sessionStorage.removeItem(TIMEZONE_STORAGE_KEY);
            }
            if (tickStartTimestamp) {
                window.sessionStorage.setItem(TICK_START_STORAGE_KEY, tickStartTimestamp);
            } else {
                window.sessionStorage.removeItem(TICK_START_STORAGE_KEY);
            }

            // Written last: a partial/failed storage update must never suppress the reload on a
            // later successful attempt.
            window.sessionStorage.setItem(FRAME_STATE_APPLIED_STORAGE_KEY, stateSignature);

            if (
                window.sessionStorage.getItem(FAKE_DATE_STORAGE_KEY) !== date ||
                window.sessionStorage.getItem(TIMEZONE_STORAGE_KEY) !== expectedTimezone ||
                window.sessionStorage.getItem(TICK_START_STORAGE_KEY) !== expectedTickStart ||
                window.sessionStorage.getItem(FRAME_STATE_APPLIED_STORAGE_KEY) !== stateSignature
            ) {
                window.sessionStorage.removeItem(FRAME_STATE_APPLIED_STORAGE_KEY);
                return false;
            }
        }
    } catch {
        try {
            window.sessionStorage.removeItem(FRAME_STATE_APPLIED_STORAGE_KEY);
        } catch {
            // storage is fully blocked; there is nothing to clean up
        }
        // sandboxed frame may block sessionStorage access (issue #54)
        return false;
    }

    document.dispatchEvent(new CustomEvent(UPDATE_STATE_EVENT));

    // The caller compares against this frame's per-document state from document_start. That is
    // more precise than the storage signature because same-origin sibling frames share
    // sessionStorage. The isolated-world property also deduplicates concurrent propagation.
    if (reloadAfterApply && window.__timeTravelFrameReloadRequested !== stateSignature) {
        window.__timeTravelFrameReloadRequested = stateSignature;
        window.location.reload();
    }
    return true;
}

/** reads the manual-override marker (site rules suspended for this tab).
 * Injected into the ISOLATED world, whose sessionStorage bindings the page cannot tamper with. */
export function isManualOverrideActive(): boolean {
    const MANUAL_OVERRIDE_STORAGE_KEY = 'timeTravelManualOverride';
    try {
        return window.sessionStorage.getItem(MANUAL_OVERRIDE_STORAGE_KEY) !== null;
    } catch {
        return false;
    }
}

/** clears the manual-override marker so site rules apply again in this tab
 * (used after adding a rule from the popup)
 *
 * @returns true on success (so the caller can detect silently failing injections)
 */
export function clearManualOverride(): boolean {
    const MANUAL_OVERRIDE_STORAGE_KEY = 'timeTravelManualOverride';
    try {
        window.sessionStorage.removeItem(MANUAL_OVERRIDE_STORAGE_KEY);
    } catch {
        return false;
    }
    return true;
}

/** must be injected into the MAIN world, where the content script sets the marker */
export function isContentScriptActive() {
    return window.__timeTravelActive === true;
}
