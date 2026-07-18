import * as inject from '../util/inject';
import { getActiveTabId, getChildFrameIds, injectFunction, injectFunctionIntoFrame } from './browser';

export type ContentScriptState = {
    contentScriptActive: boolean;
    fakeDate: string | null;
    tickStartTimestamp: string | null;
    timezone: string | null;
    isClockStopped: boolean;
    fakeDateActive: boolean;
};

export type FrameState = NonNullable<ReturnType<typeof inject.getFrameState>>;

/** sets & enables fake date, returns whether page needs reload for content script to be injected
 *
 * @param date a valid date to set
 */
export async function setFakeDate(date: Date, timezone?: string): Promise<boolean> {
    if (import.meta.env.DEV) {
        return true;
    }

    if (Number.isNaN(date.getTime())) {
        throw new Error('setFakeDate(): Invalid date');
    }

    const tabId = await getActiveTabId();

    // content scripts (declared in the manifest) only inject at document_start, so a page
    // loaded before the extension was installed/updated needs one reload
    let needsReload = false;
    if (!(await isContentScriptActive(tabId))) {
        needsReload = true;
    }

    // store UTC time (also avoids issues with `resistFingerprinting` on Firefox)
    // inject into all frames so framesets (real content in child frames) are covered too
    const fakeDateUtc = date.toISOString();
    const result = await injectFunction(tabId, inject.setFakeDate, [fakeDateUtc, timezone || ''], 'ISOLATED', true);
    if (result !== true) {
        throw new Error('setFakeDate(): failed to store fake date');
    }

    return needsReload;
}

/** unsets fake date */
export async function disableFakeDate(): Promise<void> {
    if (import.meta.env.DEV) {
        return;
    }

    const tabId = await getActiveTabId();
    // clear in all frames, matching how the date is set
    const result = await injectFunction(tabId, inject.setFakeDate, ['', ''], 'ISOLATED', true);
    if (result !== true) {
        throw new Error('disableFakeDate(): failed to clear fake date');
    }
}

/** set clock ticking state. `setClockState(false)` also resets the start time to now. */
export async function setClockState(stopClock: boolean): Promise<void> {
    const tabId = await getActiveTabId();

    const timestamp = stopClock ? '' : new Date().getTime().toString();
    // update all frames, matching how the date is set
    const result = await injectFunction(tabId, inject.setTickStartTimestamp, [timestamp], 'ISOLATED', true);
    if (result !== true) {
        throw new Error('setClockState(): failed to store clock state');
    }
}

/** whether the user manually changed this tab's state, which suspends site rules
 * (see content-scripts/auto-apply.ts) */
export async function isManualOverrideActive(tabId: number): Promise<boolean> {
    return !!(await injectFunction(tabId, inject.isManualOverrideActive, [''], 'ISOLATED'));
}

/** clears the per-tab manual override, so site rules apply again on the next load
 * (used after adding a rule from the popup) */
export async function clearManualOverride(): Promise<void> {
    if (import.meta.env.DEV) {
        return;
    }

    const tabId = await getActiveTabId();
    await injectFunction(tabId, inject.clearManualOverride, [''], 'ISOLATED', true);
}

/** copies the top frame's active state into the given (sub)frame.
 *
 * Cross-origin child frames have their own per-origin sessionStorage, so state applied to the
 * top frame (by a site rule or the popup) does not reach them on its own. The worker calls
 * this when a subframe commits, so embedded pages see the same fake date/time zone.
 *
 * @returns true if a state was found and copied, false if the top frame has no active state
 */
export async function propagateStateToFrame(tabId: number, frameId: number): Promise<boolean> {
    const state = await getTopFrameState(tabId);
    if (state === null) {
        return false;
    }

    return applyStateToFrame(tabId, frameId, state);
}

/** copies the current top-frame state into every child frame that already exists.
 *
 * auto-apply calls the worker only after its asynchronous rule lookup has completed. Sweeping
 * here closes the race where a child committed before the top-frame state was ready. A child
 * that commits after this snapshot is covered by webNavigation.onCommitted instead.
 */
export async function propagateStateToChildFrames(tabId: number, readyState?: FrameState): Promise<boolean> {
    const state = readyState ?? (await getTopFrameState(tabId));
    if (state === null) {
        return false;
    }

    const frameIds = await getChildFrameIds(tabId);
    await Promise.allSettled(frameIds.map((frameId) => applyStateToFrame(tabId, frameId, state)));
    return true;
}

async function getTopFrameState(tabId: number): Promise<FrameState | null> {
    return (await injectFunction(tabId, inject.getFrameState, [''])) ?? null;
}

async function applyStateToFrame(tabId: number, frameId: number, state: FrameState): Promise<boolean> {
    const documentStart = await injectFunctionIntoFrame(
        tabId,
        frameId,
        inject.getDocumentStartFrameState,
        [''],
        'MAIN'
    );
    const reloadAfterApply =
        documentStart?.contentScriptActive === true && !frameStatesEqual(documentStart.state, state);

    return (
        (await injectFunctionIntoFrame(tabId, frameId, inject.applyFrameState, [
            state.fakeDate,
            state.timezone ?? '',
            state.tickStartTimestamp ?? '',
            reloadAfterApply,
        ])) === true
    );
}

function frameStatesEqual(left: FrameState | null, right: FrameState): boolean {
    return (
        left !== null &&
        left.fakeDate === right.fakeDate &&
        left.timezone === right.timezone &&
        left.tickStartTimestamp === right.tickStartTimestamp
    );
}

export async function isContentScriptActive(tabId: number) {
    return !!(await injectFunction(tabId, inject.isContentScriptActive, ['']));
}

export async function getContentScriptState(tabId: number): Promise<ContentScriptState> {
    // read from the MAIN-world in-memory state (see util/inject.ts), which survives
    // the page clearing or blocking sessionStorage (issues #45/#54)
    const [contentScriptActive, fakeDate, tickStartTimestamp, timezone] = await Promise.all([
        isContentScriptActive(tabId),
        injectFunction(tabId, inject.getFakeDate, ['']),
        injectFunction(tabId, inject.getTickStartTimestamp, ['']),
        injectFunction(tabId, inject.getTimezone, ['']),
    ]);

    return {
        contentScriptActive,
        fakeDate,
        tickStartTimestamp: tickStartTimestamp,
        timezone,
        isClockStopped: contentScriptActive && !!fakeDate && !tickStartTimestamp,
        fakeDateActive: contentScriptActive && !!fakeDate,
    };
}
