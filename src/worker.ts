import type { WorkerMessage } from './types/ActivationMessage';
import { getBrowserSessionNonce } from './util/browser';
import { propagateStateToChildFrames, propagateStateToFrame } from './util/content-script-state';
import { setIconBadgeAndTitle, updateExtensionIcon } from './util/icon';
import { debugLog } from './util/log';

// The content scripts are declared statically in manifest.json, so the browser injects them
// even when this worker is not running (e.g. right after browser startup). Earlier versions
// registered them dynamically via chrome.scripting; unregister those so pages don't get the
// scripts injected twice.
chrome.runtime.onInstalled.addListener(() => {
    void unregisterLegacyContentScripts();
});

async function unregisterLegacyContentScripts() {
    try {
        const scripts = await chrome.scripting.getRegisteredContentScripts();
        if (scripts.length > 0) {
            await chrome.scripting.unregisterContentScripts({ ids: scripts.map((script) => script.id) });
        }
    } catch (e) {
        debugLog(e);
    }
}

// copy the top frame's active state into child frames as they load, so embedded cross-origin
// pages (with their own sessionStorage) see the same fake date/time zone
chrome.webNavigation.onCommitted.addListener((details) => {
    if (details.frameId !== 0) {
        // If auto-apply is still loading its rule, this intentionally does nothing. Its later
        // `active` message sweeps every child that committed before the state became ready.
        void propagateStateToFrame(details.tabId, details.frameId).catch((e) => {
            // frame may be gone already, or the page is not scriptable; ignore
            debugLog(e);
        });
    }
});

chrome.tabs.onActivated.addListener((activeInfo) => {
    void updateBadgeAndTitle(activeInfo.tabId);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
    if (changeInfo.url === undefined) {
        return; // url unchanged, nothing to do
    }

    void updateBadgeAndTitle(tabId);
});

chrome.runtime.onMessage.addListener((message: WorkerMessage, sender, sendResponse) => {
    if (message.msg === 'getSessionNonce') {
        // requested by auto-apply.ts to detect tabs restored from a previous browser session;
        // the message also wakes this worker if it is not running yet
        getBrowserSessionNonce().then(sendResponse, () => sendResponse(null));
        return true; // sendResponse is called asynchronously
    }
    if (message.msg === 'active' && sender.tab?.id) {
        const state = {
            contentScriptActive: true,
            fakeDate: message.fakeDate,
            tickStartTimestamp: message.tickStartTimestamp,
            timezone: message.timezone,
            isClockStopped: message.isClockStopped,
            fakeDateActive: true,
        };
        void setIconBadgeAndTitle(sender.tab.id, state);
        // send-active.ts emits this on reload when state already exists; auto-apply.ts emits it
        // after a newly matched rule is stored. In the latter case it is the durable readiness
        // signal that replaces a service-worker setTimeout retry.
        void propagateStateToChildFrames(sender.tab.id, {
            fakeDate: message.fakeDate,
            timezone: message.timezone,
            tickStartTimestamp: message.tickStartTimestamp,
        }).catch((e) => debugLog(e));
    }
});

async function updateBadgeAndTitle(tabId: number) {
    try {
        await updateExtensionIcon(tabId);
    } catch (e) {
        //ignore errors
        debugLog(e);
    }
}
