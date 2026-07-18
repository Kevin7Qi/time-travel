// browser-specific APIs should only be used in this file

import { debugLog } from './log';

/** get id for current tab, or throw */
export async function getActiveTabId(): Promise<number> {
    const queryOptions = { active: true, currentWindow: true };
    // `tab` will either be a `tabs.Tab` instance or `undefined`.
    const [tab] = await chrome.tabs.query(queryOptions);
    if (tab.id === undefined) {
        throw new Error("Couldn't get active tab");
    }

    return tab.id;
}

/** get URL of the current tab, or null if unavailable */
export async function getActiveTabUrl(): Promise<string | null> {
    try {
        const tabId = await getActiveTabId();
        const tabDetails = await chrome.tabs.get(tabId);
        return tabDetails.url ?? null;
    } catch {
        return null;
    }
}

/** open the extension's options page (site rules) */
export function openOptionsPage() {
    void chrome.runtime.openOptionsPage();
}

/** does this tab have a file:// URL? (extension access disabled by default) */
export async function isFileUrl(tabId: number): Promise<boolean> {
    const tabDetails = await chrome.tabs.get(tabId);
    return !!tabDetails.url?.startsWith('file://');
}

/** does this tab have a Chrome Web Store URL? */
export async function isExtensionGalleryUrl(tabId: number): Promise<boolean> {
    const tabDetails = await chrome.tabs.get(tabId);
    return (
        !!tabDetails.url?.startsWith('https://chrome.google.com/webstore') ||
        !!tabDetails.url?.startsWith('https://chromewebstore.google.com')
    );
}

/** does this tab have an about: URL? (these fail in interesting ways) */
export async function isAboutUrl(tabId: number): Promise<boolean> {
    const tabDetails = await chrome.tabs.get(tabId);
    return !!tabDetails.url?.startsWith('about:');
}

/** inject function into the given world.
 *
 * Prefer ISOLATED for writing sessionStorage; the page cannot tamper with its storage
 * APIs, while the data is still shared with the page (see issue #54).
 *
 * With `allFrames`, the function runs in every frame of the tab (needed for framesets, where
 * the real content lives in child frames). The returned value is the first truthy result across
 * frames, i.e. injection counts as successful if at least one frame succeeded. Use this only for
 * write/activation calls; reads expect a single frame's value.
 */
export async function injectFunction<Args extends [string] | [string, string], Result>(
    tabId: number,
    func: (...args: Args) => Result,
    args: Args,
    world: `${chrome.scripting.ExecutionWorld}` = 'MAIN',
    allFrames = false
): Promise<chrome.scripting.Awaited<Result> | null> {
    const result = await chrome.scripting.executeScript({
        target: allFrames ? { tabId, allFrames: true } : { tabId },
        func,
        args,
        world,
        injectImmediately: true,
    });

    for (const value of result) {
        if (value?.result) {
            return value.result;
        }
    }
    return null;
}

/** inject function into one specific frame of the given tab, in the ISOLATED world */
export async function injectFunctionIntoFrame<
    Args extends [string] | [string, string] | [string, string, string] | [string, string, string, boolean],
    Result,
>(
    tabId: number,
    frameId: number,
    func: (...args: Args) => Result,
    args: Args,
    world: `${chrome.scripting.ExecutionWorld}` = 'ISOLATED'
): Promise<chrome.scripting.Awaited<Result> | null> {
    const result = await chrome.scripting.executeScript({
        target: { tabId, frameIds: [frameId] },
        func,
        args,
        world,
        injectImmediately: true,
    });
    return result[0]?.result ?? null;
}

/** get the IDs of all currently committed child frames in a tab */
export async function getChildFrameIds(tabId: number): Promise<number[]> {
    const frames = await chrome.webNavigation.getAllFrames({ tabId });
    return frames?.filter((frame) => frame.frameId !== 0).map((frame) => frame.frameId) ?? [];
}

/** set badge for icon */
export async function setBadgeText(tabId: number | undefined, text: string) {
    await chrome.action.setBadgeBackgroundColor({ color: '#6060f4' });
    await chrome.action.setBadgeText({
        tabId,
        text,
    });
}

/** set icon tooltip title */
export async function setTitle(tabId: number | undefined, title: string) {
    await chrome.action.setTitle({
        tabId,
        title,
    });
}

/** reload the current tab */
export async function reloadTab() {
    const tabId = await getActiveTabId();
    await chrome.tabs.reload(tabId);
}

/** get the browser UI language (e.g. "en-GB") */
export function getUILanguage(): string {
    if (typeof chrome !== 'undefined' && chrome?.i18n !== undefined) {
        return chrome.i18n.getUILanguage();
    }

    return navigator.language;
}

/** get (or create) an ID unique to the current browser session, or null if unavailable.
 *
 * chrome.storage.session is cleared when the browser exits, so tab data stamped with a
 * different nonce was restored from a previous browser session. Must be called from the
 * worker (content scripts request it via the 'getSessionNonce' message).
 */
export async function getBrowserSessionNonce(): Promise<string | null> {
    try {
        const result = await chrome.storage.session.get<{ sessionNonce?: string }>(['sessionNonce']);
        if (result.sessionNonce) {
            return result.sessionNonce;
        }
        const nonce = crypto.randomUUID();
        await chrome.storage.session.set({ sessionNonce: nonce });
        return nonce;
    } catch {
        return null;
    }
}

/** get synchronized storage if available, local otherwise */
export function getSettingsStorage(): chrome.storage.StorageArea | undefined {
    if (typeof chrome !== 'undefined' && chrome?.storage !== undefined) {
        return chrome.storage.sync || chrome.storage.local;
    }
    return undefined;
}

/** check if the extension is running on Android */
export async function isAndroid(): Promise<boolean> {
    try {
        const platformInfo = await chrome.runtime.getPlatformInfo();
        return platformInfo.os === 'android';
    } catch {
        return false;
    }
}

/** check if the active tab is currently loading */
async function isTabLoading(): Promise<boolean> {
    try {
        const tabId = await getActiveTabId();
        const tab = await chrome.tabs.get(tabId);
        return tab.status === 'loading';
    } catch {
        return false;
    }
}

/** sleep for given number of milliseconds */
async function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/** retry a function if it fails and the tab is loading */
export async function withTabLoadingRetry<T>(fn: () => Promise<T>, maxRetries = 3, baseDelayMs = 100): Promise<T> {
    for (let attempt = 0; attempt < maxRetries; attempt++) {
        try {
            return await fn();
        } catch (error) {
            if (attempt < maxRetries - 1 && (await isTabLoading())) {
                debugLog(`Retrying due to loading tab (attempt ${attempt + 1}/${maxRetries}):`, error);
                await sleep(baseDelayMs * 2 ** attempt);
                continue;
            }
            throw error;
        }
    }
    throw new Error('Unreachable code');
}
