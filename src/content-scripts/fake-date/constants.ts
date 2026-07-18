// Storage keys and event names for the extension state kept in the page's sessionStorage.
// Note: util/inject.ts duplicates these literals, since its functions are serialized for
// injection and must be self-contained.

export const FAKE_DATE_STORAGE_KEY = 'timeTravelDate';
export const TICK_START_STORAGE_KEY = 'timeTravelTickStartTimestamp';
export const TIMEZONE_STORAGE_KEY = 'timeTravelTimezone';

/** set when the current state was written by a site rule; holds the applied rule's signature
 * (see util/rules.ts) so auto-apply can detect when the rule changed */
export const AUTO_APPLIED_STORAGE_KEY = 'timeTravelAutoApplied';
/** set when the user changed the state via the popup; suspends site rules for this tab session */
export const MANUAL_OVERRIDE_STORAGE_KEY = 'timeTravelManualOverride';
/** browser-session nonce this tab's sessionStorage was last written in; on mismatch the tab was
 * restored from a previous browser session and a manual override is considered stale */
export const SESSION_NONCE_STORAGE_KEY = 'timeTravelSessionNonce';

/** dispatched on `document` to request a full state update */
export const UPDATE_STATE_EVENT = 'timeTravelStateUpdate';
/** dispatched on `document` to update only the clock tick state */
export const UPDATE_TICK_EVENT = 'timeTravelTickUpdate';
