import type { ActivationMessage, SessionNonceRequest } from '../../types/ActivationMessage';
import { parseDate } from '../../util/date-utils';
import { debugLog } from '../../util/log';
import { loadRules, matchRule, ruleSignature } from '../../util/rules';
import {
    AUTO_APPLIED_STORAGE_KEY,
    FAKE_DATE_STORAGE_KEY,
    MANUAL_OVERRIDE_STORAGE_KEY,
    SESSION_NONCE_STORAGE_KEY,
    TICK_START_STORAGE_KEY,
    TIMEZONE_STORAGE_KEY,
    UPDATE_STATE_EVENT,
} from '../fake-date/constants';

export type AutoApplyDeps = {
    /** reload the page (used when page scripts may already have seen the real Date) */
    reload: () => void;
};

/** apply the site rule matching the current page, if any.
 *
 * Runs in the ISOLATED world at document_start (top frame only), so the page cannot tamper with
 * the sessionStorage bindings we use. Writes the same sessionStorage keys as util/inject.ts and
 * signals the MAIN world via the update event, which replace-date.ts listens for.
 *
 * Reading the rules from chrome.storage is asynchronous, so on the very first visit the page may
 * have started running scripts before the state lands; in that case the page is reloaded once so
 * replace-date.ts picks the state up cleanly at document_start (the signature marker written
 * before reloading makes the post-reload run a no-op).
 */
export async function runAutoApply(deps?: AutoApplyDeps): Promise<void> {
    const reload = deps?.reload ?? (() => window.location.reload());

    let storage: Storage;
    try {
        storage = window.sessionStorage;
    } catch {
        return; // sandboxed frame without storage access
    }

    // Browsers restore sessionStorage when reopening (session restore), but a manual override is
    // meant to last only for the tab session: clear it when this tab's data was stamped in a
    // previous browser session, so rules reliably apply again after a browser restart.
    const sessionNonce = await fetchBrowserSessionNonce();
    if (sessionNonce !== null && storage.getItem(SESSION_NONCE_STORAGE_KEY) !== sessionNonce) {
        storage.removeItem(MANUAL_OVERRIDE_STORAGE_KEY);
        storage.setItem(SESSION_NONCE_STORAGE_KEY, sessionNonce);
    }

    if (storage.getItem(MANUAL_OVERRIDE_STORAGE_KEY) !== null) {
        return; // user changed the state via the popup; leave this tab alone
    }

    const rules = await loadRules();
    const rule = matchRule(rules, window.location.href);
    const appliedSignature = storage.getItem(AUTO_APPLIED_STORAGE_KEY);

    if (rule === null) {
        if (appliedSignature !== null) {
            // a previously applied rule no longer exists or matches: clear the state
            debugLog('Time Travel: clearing state of removed site rule');
            storage.removeItem(FAKE_DATE_STORAGE_KEY);
            storage.removeItem(TIMEZONE_STORAGE_KEY);
            storage.removeItem(TICK_START_STORAGE_KEY);
            storage.removeItem(AUTO_APPLIED_STORAGE_KEY);
            document.dispatchEvent(new CustomEvent(UPDATE_STATE_EVENT));
            reloadIfPageScriptsRan(reload);
        }
        return;
    }

    const signature = ruleSignature(rule);
    if (appliedSignature === signature && storage.getItem(FAKE_DATE_STORAGE_KEY) !== null) {
        return; // this rule is already applied (e.g. earlier navigation in this tab)
    }

    let fakeDateUtc: string;
    if (rule.fakeDate) {
        const parsed = parseDate(rule.fakeDate);
        if (!parsed.isValid) {
            debugLog(`Time Travel: site rule for ${rule.urlPrefix} has invalid date: ${rule.fakeDate}`);
            return;
        }
        fakeDateUtc = parsed.date.toISOString();
    } else {
        // no fixed date: fake only the time zone, starting from the real current time
        fakeDateUtc = new Date().toISOString();
    }
    const tickStartTimestamp = rule.stopClock ? null : String(Date.now());

    try {
        storage.setItem(FAKE_DATE_STORAGE_KEY, fakeDateUtc);
        if (rule.timezone) {
            storage.setItem(TIMEZONE_STORAGE_KEY, rule.timezone);
        } else {
            storage.removeItem(TIMEZONE_STORAGE_KEY);
        }
        if (tickStartTimestamp !== null) {
            storage.setItem(TICK_START_STORAGE_KEY, tickStartTimestamp);
        } else {
            storage.removeItem(TICK_START_STORAGE_KEY);
        }
        storage.setItem(AUTO_APPLIED_STORAGE_KEY, signature);
    } catch {
        return; // quota exceeded or storage blocked; don't dispatch a partial state
    }

    debugLog(`Time Travel: applied site rule for ${rule.urlPrefix || 'default'} (TZ: ${rule.timezone || 'default'})`);
    document.dispatchEvent(new CustomEvent(UPDATE_STATE_EVENT));

    if (!reloadIfPageScriptsRan(reload)) {
        // no reload: update the toolbar icon (send-active.ts already ran with the old state)
        try {
            void chrome.runtime.sendMessage<ActivationMessage>({
                msg: 'active',
                fakeDate: fakeDateUtc,
                timezone: rule.timezone || null,
                tickStartTimestamp,
                isClockStopped: rule.stopClock,
            });
        } catch {
            // extension context may be invalidated (e.g. after an update); ignore
        }
    }
}

/** ask the worker for the browser-session nonce (this also wakes the worker at browser startup) */
async function fetchBrowserSessionNonce(): Promise<string | null> {
    try {
        const nonce = await chrome.runtime.sendMessage<SessionNonceRequest, string | null>({
            msg: 'getSessionNonce',
        });
        return typeof nonce === 'string' ? nonce : null;
    } catch {
        return null; // worker unreachable or extension context invalidated
    }
}

/** reload if the parser already reached a <script>, i.e. page code may have run with the old state.
 *
 * Parser-inserted scripts execute when their element is added to the DOM, so an empty result
 * means no page script has run yet and the state update above landed in time.
 */
function reloadIfPageScriptsRan(reload: () => void): boolean {
    if (document.querySelector('script') === null) {
        return false;
    }
    debugLog('Time Travel: page scripts already started, reloading to apply site rule cleanly');
    reload();
    return true;
}
