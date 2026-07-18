/**
 * @vitest-environment happy-dom
 * @vitest-environment-options {"url": "https://example.com/some/page"}
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runAutoApply } from '../../content-scripts/auto-apply/run';
import type { SiteRule } from '../../types/SiteRule';
import { loadRules, ruleSignature } from '../../util/rules';

vi.mock('../../util/rules', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../util/rules')>();
    return { ...actual, loadRules: vi.fn() };
});

const FAKE_DATE_KEY = 'timeTravelDate';
const TICK_START_KEY = 'timeTravelTickStartTimestamp';
const TIMEZONE_KEY = 'timeTravelTimezone';
const AUTO_APPLIED_KEY = 'timeTravelAutoApplied';
const MANUAL_OVERRIDE_KEY = 'timeTravelManualOverride';
const SESSION_NONCE_KEY = 'timeTravelSessionNonce';

function makeRule(overrides: Partial<SiteRule>): SiteRule {
    return {
        id: 'rule-1',
        urlPrefix: 'https://example.com/',
        timezone: 'Asia/Tokyo',
        fakeDate: '',
        stopClock: false,
        enabled: true,
        ...overrides,
    };
}

const reload = vi.fn();
const sendMessage = vi.fn();
/** worker's response to the 'getSessionNonce' message, set per test */
let sessionNonce: string | null;

beforeEach(() => {
    window.sessionStorage.clear();
    sessionNonce = null;
    vi.mocked(loadRules).mockResolvedValue([]);
    sendMessage.mockImplementation(async (message: { msg?: string }) =>
        message?.msg === 'getSessionNonce' ? sessionNonce : undefined
    );
    vi.stubGlobal('chrome', { runtime: { sendMessage } });
    // remove <script> elements a previous test may have added
    for (const script of Array.from(document.querySelectorAll('script'))) {
        script.remove();
    }
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
});

describe('runAutoApply', () => {
    it('does nothing when no rule matches', async () => {
        await runAutoApply({ reload });

        expect(window.sessionStorage.getItem(FAKE_DATE_KEY)).toBeNull();
        expect(reload).not.toHaveBeenCalled();
    });

    it('applies a matching rule and dispatches the update event', async () => {
        const rule = makeRule({});
        vi.mocked(loadRules).mockResolvedValue([rule]);
        const listener = vi.fn();
        document.addEventListener('timeTravelStateUpdate', listener);

        await runAutoApply({ reload });
        document.removeEventListener('timeTravelStateUpdate', listener);

        expect(window.sessionStorage.getItem(FAKE_DATE_KEY)).not.toBeNull();
        expect(window.sessionStorage.getItem(TIMEZONE_KEY)).toBe('Asia/Tokyo');
        expect(window.sessionStorage.getItem(TICK_START_KEY)).not.toBeNull();
        expect(window.sessionStorage.getItem(AUTO_APPLIED_KEY)).toBe(ruleSignature(rule));
        expect(listener).toHaveBeenCalled();
        expect(reload).not.toHaveBeenCalled();
        expect(sendMessage).toHaveBeenCalledWith(expect.objectContaining({ msg: 'active', timezone: 'Asia/Tokyo' }));
    });

    it('applies a fixed fake date with a stopped clock', async () => {
        const rule = makeRule({ fakeDate: '2030-01-01 12:00', stopClock: true });
        vi.mocked(loadRules).mockResolvedValue([rule]);

        await runAutoApply({ reload });

        expect(window.sessionStorage.getItem(FAKE_DATE_KEY)).toBe(new Date('2030-01-01 12:00').toISOString());
        expect(window.sessionStorage.getItem(TICK_START_KEY)).toBeNull();
    });

    it('ignores a rule with an invalid date', async () => {
        vi.mocked(loadRules).mockResolvedValue([makeRule({ fakeDate: 'not a date' })]);

        await runAutoApply({ reload });

        expect(window.sessionStorage.getItem(FAKE_DATE_KEY)).toBeNull();
        expect(window.sessionStorage.getItem(AUTO_APPLIED_KEY)).toBeNull();
    });

    it('does nothing when the user changed the state via the popup', async () => {
        window.sessionStorage.setItem(MANUAL_OVERRIDE_KEY, '1');
        vi.mocked(loadRules).mockResolvedValue([makeRule({})]);

        await runAutoApply({ reload });

        expect(loadRules).not.toHaveBeenCalled();
        expect(window.sessionStorage.getItem(FAKE_DATE_KEY)).toBeNull();
    });

    it('does not re-apply an unchanged rule', async () => {
        const rule = makeRule({});
        vi.mocked(loadRules).mockResolvedValue([rule]);
        window.sessionStorage.setItem(FAKE_DATE_KEY, '2020-01-01T00:00:00.000Z');
        window.sessionStorage.setItem(AUTO_APPLIED_KEY, ruleSignature(rule));

        await runAutoApply({ reload });

        expect(window.sessionStorage.getItem(FAKE_DATE_KEY)).toBe('2020-01-01T00:00:00.000Z');
        expect(sendMessage).not.toHaveBeenCalledWith(expect.objectContaining({ msg: 'active' }));
    });

    it('re-applies when the rule changed', async () => {
        const oldRule = makeRule({});
        const newRule = makeRule({ timezone: 'Europe/Berlin' });
        vi.mocked(loadRules).mockResolvedValue([newRule]);
        window.sessionStorage.setItem(FAKE_DATE_KEY, '2020-01-01T00:00:00.000Z');
        window.sessionStorage.setItem(AUTO_APPLIED_KEY, ruleSignature(oldRule));

        await runAutoApply({ reload });

        expect(window.sessionStorage.getItem(TIMEZONE_KEY)).toBe('Europe/Berlin');
        expect(window.sessionStorage.getItem(AUTO_APPLIED_KEY)).toBe(ruleSignature(newRule));
    });

    it('clears a previously applied state when the rule no longer matches', async () => {
        window.sessionStorage.setItem(FAKE_DATE_KEY, '2020-01-01T00:00:00.000Z');
        window.sessionStorage.setItem(TIMEZONE_KEY, 'Asia/Tokyo');
        window.sessionStorage.setItem(TICK_START_KEY, '123');
        window.sessionStorage.setItem(AUTO_APPLIED_KEY, ruleSignature(makeRule({})));
        const listener = vi.fn();
        document.addEventListener('timeTravelStateUpdate', listener);

        await runAutoApply({ reload });
        document.removeEventListener('timeTravelStateUpdate', listener);

        expect(window.sessionStorage.getItem(FAKE_DATE_KEY)).toBeNull();
        expect(window.sessionStorage.getItem(TIMEZONE_KEY)).toBeNull();
        expect(window.sessionStorage.getItem(TICK_START_KEY)).toBeNull();
        expect(window.sessionStorage.getItem(AUTO_APPLIED_KEY)).toBeNull();
        expect(listener).toHaveBeenCalled();
    });

    it('does not touch a manually set state without auto-apply marker', async () => {
        window.sessionStorage.setItem(FAKE_DATE_KEY, '2020-01-01T00:00:00.000Z');

        await runAutoApply({ reload });

        expect(window.sessionStorage.getItem(FAKE_DATE_KEY)).toBe('2020-01-01T00:00:00.000Z');
    });

    it('clears a stale manual override from a previous browser session and applies the rule', async () => {
        const rule = makeRule({});
        vi.mocked(loadRules).mockResolvedValue([rule]);
        sessionNonce = 'session-b';
        window.sessionStorage.setItem(MANUAL_OVERRIDE_KEY, '1');
        window.sessionStorage.setItem(SESSION_NONCE_KEY, 'session-a');

        await runAutoApply({ reload });

        expect(window.sessionStorage.getItem(MANUAL_OVERRIDE_KEY)).toBeNull();
        expect(window.sessionStorage.getItem(SESSION_NONCE_KEY)).toBe('session-b');
        expect(window.sessionStorage.getItem(FAKE_DATE_KEY)).not.toBeNull();
    });

    it('keeps the manual override within the same browser session', async () => {
        vi.mocked(loadRules).mockResolvedValue([makeRule({})]);
        sessionNonce = 'session-a';
        window.sessionStorage.setItem(MANUAL_OVERRIDE_KEY, '1');
        window.sessionStorage.setItem(SESSION_NONCE_KEY, 'session-a');

        await runAutoApply({ reload });

        expect(window.sessionStorage.getItem(MANUAL_OVERRIDE_KEY)).toBe('1');
        expect(window.sessionStorage.getItem(FAKE_DATE_KEY)).toBeNull();
    });

    it('reloads the page when page scripts already started', async () => {
        vi.mocked(loadRules).mockResolvedValue([makeRule({})]);
        document.body.appendChild(document.createElement('script'));

        await runAutoApply({ reload });

        expect(window.sessionStorage.getItem(FAKE_DATE_KEY)).not.toBeNull();
        expect(reload).toHaveBeenCalled();
        expect(sendMessage).not.toHaveBeenCalledWith(expect.objectContaining({ msg: 'active' }));
    });
});
