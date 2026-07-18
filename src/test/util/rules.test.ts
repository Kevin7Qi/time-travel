import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SiteRule } from '../../types/SiteRule';
import * as browser from '../../util/browser';
import { createRule, loadRules, matchRule, ruleSignature, saveRules } from '../../util/rules';

vi.mock('../../util/browser');

/** minimal in-memory stand-in for chrome.storage.StorageArea */
function createMockStorage() {
    const data: Record<string, unknown> = {};
    return {
        data,
        set: vi.fn(async (items: Record<string, unknown>) => {
            Object.assign(data, items);
        }),
        get: vi.fn(async (keys: string[]) => {
            const result: Record<string, unknown> = {};
            for (const key of keys) {
                if (key in data) {
                    result[key] = data[key];
                }
            }
            return result;
        }),
    };
}

function makeRule(overrides: Partial<SiteRule>): SiteRule {
    return {
        id: `id-${Math.random()}`,
        urlPrefix: '',
        timezone: '',
        fakeDate: '',
        stopClock: false,
        enabled: true,
        ...overrides,
    };
}

let mockStorage: ReturnType<typeof createMockStorage>;

beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mockStorage = createMockStorage();
    vi.mocked(browser).getSettingsStorage.mockReturnValue(mockStorage as unknown as chrome.storage.StorageArea);
});

describe('loadRules', () => {
    it('returns an empty list when storage is empty', async () => {
        await expect(loadRules()).resolves.toEqual([]);
    });

    it('returns stored rules', async () => {
        const rules = [makeRule({ urlPrefix: 'https://example.com/' })];
        mockStorage.data.siteRules = rules;

        await expect(loadRules()).resolves.toEqual(rules);
    });

    it('returns an empty list when no storage is available', async () => {
        vi.mocked(browser).getSettingsStorage.mockReturnValue(undefined);

        await expect(loadRules()).resolves.toEqual([]);
    });

    it('returns an empty list for corrupted (non-array) data', async () => {
        mockStorage.data.siteRules = { not: 'an array' };

        await expect(loadRules()).resolves.toEqual([]);
    });

    it('returns an empty list when storage throws', async () => {
        mockStorage.get.mockRejectedValue(new Error('boom'));

        await expect(loadRules()).resolves.toEqual([]);
        expect(console.error).toHaveBeenCalled();
    });
});

describe('saveRules', () => {
    it('writes the rules to storage', async () => {
        const rules = [makeRule({ urlPrefix: 'https://example.com/' })];

        await saveRules(rules);

        expect(mockStorage.data.siteRules).toEqual(rules);
    });

    it('swallows errors from storage', async () => {
        mockStorage.set.mockRejectedValue(new Error('rate limit'));

        await expect(saveRules([])).resolves.toBeUndefined();
        expect(console.error).toHaveBeenCalled();
    });
});

describe('createRule', () => {
    it('fills defaults and generates unique ids', () => {
        const a = createRule({ urlPrefix: 'https://example.com/' });
        const b = createRule({});

        expect(a).toMatchObject({
            urlPrefix: 'https://example.com/',
            timezone: '',
            fakeDate: '',
            stopClock: false,
            enabled: true,
        });
        expect(a.id).not.toBe(b.id);
    });
});

describe('matchRule', () => {
    it('returns null without rules', () => {
        expect(matchRule([], 'https://example.com/')).toBeNull();
    });

    it('matches by URL prefix', () => {
        const rule = makeRule({ urlPrefix: 'https://example.com/' });

        expect(matchRule([rule], 'https://example.com/some/page')).toBe(rule);
        expect(matchRule([rule], 'https://other.com/')).toBeNull();
    });

    it('prefers the longest matching prefix', () => {
        const generic = makeRule({ urlPrefix: 'https://example.com/' });
        const specific = makeRule({ urlPrefix: 'https://example.com/app/' });

        expect(matchRule([generic, specific], 'https://example.com/app/page')).toBe(specific);
        expect(matchRule([specific, generic], 'https://example.com/app/page')).toBe(specific);
        expect(matchRule([generic, specific], 'https://example.com/other')).toBe(generic);
    });

    it('skips disabled rules', () => {
        const rule = makeRule({ urlPrefix: 'https://example.com/', enabled: false });

        expect(matchRule([rule], 'https://example.com/')).toBeNull();
    });

    it('falls back to the default rule for http(s)/file URLs', () => {
        const defaultRule = makeRule({ urlPrefix: '' });
        const site = makeRule({ urlPrefix: 'https://example.com/' });

        expect(matchRule([defaultRule, site], 'https://other.com/')).toBe(defaultRule);
        expect(matchRule([defaultRule, site], 'https://example.com/')).toBe(site);
        expect(matchRule([defaultRule], 'file:///tmp/test.html')).toBe(defaultRule);
    });

    it('does not apply the default rule to other schemes', () => {
        const defaultRule = makeRule({ urlPrefix: '' });

        expect(matchRule([defaultRule], 'about:blank')).toBeNull();
        expect(matchRule([defaultRule], 'chrome://extensions/')).toBeNull();
    });
});

describe('ruleSignature', () => {
    it('is stable for the same rule', () => {
        const rule = makeRule({ urlPrefix: 'https://example.com/' });

        expect(ruleSignature(rule)).toBe(ruleSignature({ ...rule }));
    });

    it('changes when a relevant field changes', () => {
        const rule = makeRule({ urlPrefix: 'https://example.com/' });

        expect(ruleSignature({ ...rule, timezone: 'Asia/Tokyo' })).not.toBe(ruleSignature(rule));
        expect(ruleSignature({ ...rule, fakeDate: '2030-01-01' })).not.toBe(ruleSignature(rule));
        expect(ruleSignature({ ...rule, stopClock: true })).not.toBe(ruleSignature(rule));
    });
});
