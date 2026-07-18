import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkerMessage } from '../types/ActivationMessage';
import { getBrowserSessionNonce } from '../util/browser';
import { propagateStateToChildFrames, propagateStateToFrame } from '../util/content-script-state';
import { setIconBadgeAndTitle } from '../util/icon';

vi.mock('../util/browser');
vi.mock('../util/content-script-state');
vi.mock('../util/icon');
vi.mock('../util/log');

let committedListener: (details: { tabId: number; frameId: number }) => void;
let messageListener: (
    message: WorkerMessage,
    sender: chrome.runtime.MessageSender,
    sendResponse: (response?: unknown) => void
) => boolean | undefined;

const chromeMock = {
    runtime: {
        onInstalled: { addListener: vi.fn() },
        onMessage: {
            addListener: vi.fn((listener) => {
                messageListener = listener;
            }),
        },
    },
    scripting: {
        getRegisteredContentScripts: vi.fn(),
        unregisterContentScripts: vi.fn(),
    },
    tabs: {
        onActivated: { addListener: vi.fn() },
        onUpdated: { addListener: vi.fn() },
    },
    webNavigation: {
        onCommitted: {
            addListener: vi.fn((listener) => {
                committedListener = listener;
            }),
        },
    },
};

beforeAll(async () => {
    vi.stubGlobal('chrome', chromeMock);
    await import('../worker');
});

afterAll(() => {
    vi.unstubAllGlobals();
});

beforeEach(() => {
    vi.clearAllMocks();
});

describe('worker frame propagation', () => {
    it('tries a newly committed child immediately but ignores top-frame commits', async () => {
        vi.mocked(propagateStateToFrame).mockResolvedValue(false);

        committedListener({ tabId: 123, frameId: 0 });
        committedListener({ tabId: 123, frameId: 42 });

        await vi.waitFor(() => expect(propagateStateToFrame).toHaveBeenCalledWith(123, 42));
        expect(propagateStateToFrame).toHaveBeenCalledOnce();
    });

    it('sweeps already-committed children when the top frame reports active state', async () => {
        vi.mocked(propagateStateToChildFrames).mockResolvedValue(true);
        vi.mocked(setIconBadgeAndTitle).mockResolvedValue(undefined);

        messageListener(
            {
                msg: 'active',
                fakeDate: '2030-01-01T00:00:00.000Z',
                timezone: 'America/Los_Angeles',
                tickStartTimestamp: null,
                isClockStopped: true,
            },
            { tab: { id: 123 } as chrome.tabs.Tab },
            vi.fn()
        );

        await vi.waitFor(() =>
            expect(propagateStateToChildFrames).toHaveBeenCalledWith(123, {
                fakeDate: '2030-01-01T00:00:00.000Z',
                timezone: 'America/Los_Angeles',
                tickStartTimestamp: null,
            })
        );
        expect(setIconBadgeAndTitle).toHaveBeenCalledWith(
            123,
            expect.objectContaining({ fakeDateActive: true, timezone: 'America/Los_Angeles' })
        );
    });

    it('keeps the service worker alive for the asynchronous session-nonce response', async () => {
        vi.mocked(getBrowserSessionNonce).mockResolvedValue('nonce-1');
        const sendResponse = vi.fn();

        const keepAlive = messageListener({ msg: 'getSessionNonce' }, {}, sendResponse);

        expect(keepAlive).toBe(true);
        await vi.waitFor(() => expect(sendResponse).toHaveBeenCalledWith('nonce-1'));
    });
});
