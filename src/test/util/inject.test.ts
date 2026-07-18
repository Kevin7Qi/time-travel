import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyFrameState, clearManualOverride, setFakeDate, setTickStartTimestamp } from '../../util/inject';

describe('inject writers', () => {
    afterEach(() => {
        vi.restoreAllMocks();
        window.sessionStorage.clear();
        delete window.__timeTravelFrameReloadRequested;
    });

    describe('setFakeDate', () => {
        it('stores date and timezone and dispatches a state update', () => {
            const dispatch = vi.spyOn(document, 'dispatchEvent');

            expect(setFakeDate('2025-01-01T00:00:00.000Z', 'Europe/Berlin')).toBe(true);

            expect(window.sessionStorage.getItem('timeTravelDate')).toBe('2025-01-01T00:00:00.000Z');
            expect(window.sessionStorage.getItem('timeTravelTimezone')).toBe('Europe/Berlin');
            expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'timeTravelStateUpdate' }));
        });

        it('clears stored values for an empty date', () => {
            window.sessionStorage.setItem('timeTravelDate', 'x');
            window.sessionStorage.setItem('timeTravelTimezone', 'Europe/Berlin');

            expect(setFakeDate('', '')).toBe(true);

            expect(window.sessionStorage.getItem('timeTravelDate')).toBeNull();
            expect(window.sessionStorage.getItem('timeTravelTimezone')).toBeNull();
        });

        it('marks the tab as manually overridden and clears the auto-apply marker', () => {
            window.sessionStorage.setItem('timeTravelAutoApplied', 'some-signature');

            setFakeDate('2025-01-01T00:00:00.000Z');

            expect(window.sessionStorage.getItem('timeTravelManualOverride')).toBe('1');
            expect(window.sessionStorage.getItem('timeTravelAutoApplied')).toBeNull();
        });

        it('returns false without dispatching when sessionStorage is blocked (sandboxed frame)', () => {
            const setItem = vi.spyOn(window.sessionStorage, 'setItem').mockImplementation(() => {
                throw new Error('blocked');
            });
            const dispatch = vi.spyOn(document, 'dispatchEvent');

            try {
                expect(setFakeDate('2025-01-01T00:00:00.000Z')).toBe(false);
                expect(dispatch).not.toHaveBeenCalled();
            } finally {
                setItem.mockRestore();
            }
        });
    });

    describe('setTickStartTimestamp', () => {
        it('stores the timestamp and dispatches a tick update', () => {
            const dispatch = vi.spyOn(document, 'dispatchEvent');

            expect(setTickStartTimestamp('1700000000000')).toBe(true);

            expect(window.sessionStorage.getItem('timeTravelTickStartTimestamp')).toBe('1700000000000');
            expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'timeTravelTickUpdate' }));
        });

        it('returns false without dispatching when sessionStorage is blocked (sandboxed frame)', () => {
            const setItem = vi.spyOn(window.sessionStorage, 'setItem').mockImplementation(() => {
                throw new Error('blocked');
            });
            const dispatch = vi.spyOn(document, 'dispatchEvent');

            try {
                expect(setTickStartTimestamp('1700000000000')).toBe(false);
                expect(dispatch).not.toHaveBeenCalled();
            } finally {
                setItem.mockRestore();
            }
        });
    });

    describe('applyFrameState', () => {
        let reload: ReturnType<typeof vi.spyOn>;

        beforeEach(() => {
            reload = vi.spyOn(window.location, 'reload').mockImplementation(() => {});
        });

        it('stores the full state and dispatches a state update, without setting markers', () => {
            const dispatch = vi.spyOn(document, 'dispatchEvent');

            expect(applyFrameState('2025-01-01T00:00:00.000Z', 'Europe/Berlin', '1700000000000')).toBe(true);

            expect(window.sessionStorage.getItem('timeTravelDate')).toBe('2025-01-01T00:00:00.000Z');
            expect(window.sessionStorage.getItem('timeTravelTimezone')).toBe('Europe/Berlin');
            expect(window.sessionStorage.getItem('timeTravelTickStartTimestamp')).toBe('1700000000000');
            expect(window.sessionStorage.getItem('timeTravelManualOverride')).toBeNull();
            expect(window.sessionStorage.getItem('timeTravelAutoApplied')).toBeNull();
            expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'timeTravelStateUpdate' }));
            expect(reload).toHaveBeenCalledOnce();
        });

        it('removes timezone and tick start when empty', () => {
            window.sessionStorage.setItem('timeTravelTimezone', 'Europe/Berlin');
            window.sessionStorage.setItem('timeTravelTickStartTimestamp', '1700000000000');

            expect(applyFrameState('2025-01-01T00:00:00.000Z', '', '')).toBe(true);

            expect(window.sessionStorage.getItem('timeTravelTimezone')).toBeNull();
            expect(window.sessionStorage.getItem('timeTravelTickStartTimestamp')).toBeNull();
        });

        it('returns false without dispatching when sessionStorage is blocked (sandboxed frame)', () => {
            const setItem = vi.spyOn(window.sessionStorage, 'setItem').mockImplementation(() => {
                throw new Error('blocked');
            });
            const dispatch = vi.spyOn(document, 'dispatchEvent');

            try {
                expect(applyFrameState('2025-01-01T00:00:00.000Z', '', '')).toBe(false);
                expect(dispatch).not.toHaveBeenCalled();
                expect(window.sessionStorage.getItem('timeTravelFrameStateApplied')).toBeNull();
                expect(reload).not.toHaveBeenCalled();
            } finally {
                setItem.mockRestore();
            }
        });

        it('reloads on the first application even before the parser reaches a script, then not again', () => {
            expect(document.querySelector('script')).toBeNull();

            expect(applyFrameState('2025-01-01T00:00:00.000Z', '', '')).toBe(true);
            expect(reload).toHaveBeenCalledTimes(1);

            // A concurrent propagation in the same document must not request a second reload.
            expect(applyFrameState('2025-01-01T00:00:00.000Z', '', '')).toBe(true);
            expect(reload).toHaveBeenCalledTimes(1);
        });

        it('restores cleared storage without reloading when this frame started with the requested state', () => {
            // The per-document MAIN-world snapshot remains valid even if page code clears the
            // origin-shared storage after document_start.
            window.sessionStorage.clear();

            expect(applyFrameState('2025-01-01T00:00:00.000Z', '', '', false)).toBe(true);

            expect(window.sessionStorage.getItem('timeTravelDate')).toBe('2025-01-01T00:00:00.000Z');
            expect(reload).not.toHaveBeenCalled();
        });

        it('reloads once more when the propagated state changes', () => {
            expect(applyFrameState('2025-01-01T00:00:00.000Z', '', '')).toBe(true);
            expect(applyFrameState('2025-01-02T00:00:00.000Z', 'Europe/Berlin', '')).toBe(true);

            expect(reload).toHaveBeenCalledTimes(2);
        });

        it('does not let a partial failed write suppress the reload on a later success', () => {
            const originalSetItem = window.sessionStorage.setItem.bind(window.sessionStorage);
            const setItem = vi.spyOn(window.sessionStorage, 'setItem').mockImplementation((key, value) => {
                if (key === 'timeTravelTimezone') {
                    throw new Error('blocked');
                }
                originalSetItem(key, value);
            });

            expect(applyFrameState('2025-01-01T00:00:00.000Z', 'Europe/Berlin', '')).toBe(false);
            expect(window.sessionStorage.getItem('timeTravelFrameStateApplied')).toBeNull();
            expect(reload).not.toHaveBeenCalled();

            setItem.mockRestore();
            expect(applyFrameState('2025-01-01T00:00:00.000Z', 'Europe/Berlin', '')).toBe(true);
            expect(reload).toHaveBeenCalledOnce();
        });
    });

    describe('clearManualOverride', () => {
        it('removes the manual-override marker', () => {
            window.sessionStorage.setItem('timeTravelManualOverride', '1');

            expect(clearManualOverride()).toBe(true);

            expect(window.sessionStorage.getItem('timeTravelManualOverride')).toBeNull();
        });
    });
});
