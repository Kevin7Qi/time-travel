import type { SiteRule } from '../types/SiteRule';
import { getSettingsStorage } from './browser';

const RULES_STORAGE_KEY = 'siteRules';

/** load all site rules from extension storage */
export async function loadRules(): Promise<SiteRule[]> {
    const storage = getSettingsStorage();
    if (!storage) {
        return [];
    }

    try {
        const result = await storage.get<{ siteRules?: SiteRule[] }>([RULES_STORAGE_KEY]);
        const rules = result[RULES_STORAGE_KEY];
        return Array.isArray(rules) ? rules : [];
    } catch (error) {
        console.error('Error loading site rules:', error);
        return [];
    }
}

/** save all site rules to extension storage */
export async function saveRules(rules: SiteRule[]): Promise<void> {
    try {
        await getSettingsStorage()?.set({ [RULES_STORAGE_KEY]: rules });
    } catch (error) {
        console.error('Error saving site rules:', error);
    }
}

/** create a new rule with a fresh id; missing fields get defaults */
export function createRule(rule: Partial<Omit<SiteRule, 'id'>>): SiteRule {
    return {
        id: crypto.randomUUID(),
        urlPrefix: '',
        timezone: '',
        fakeDate: '',
        stopClock: false,
        enabled: true,
        ...rule,
    };
}

/** return the rule to apply for the given URL, or null.
 *
 * The enabled rule with the longest matching URL prefix wins. The default rule ('' prefix)
 * applies to any http(s)/file page that no other rule matches.
 */
export function matchRule(rules: SiteRule[], url: string): SiteRule | null {
    let match: SiteRule | null = null;
    for (const rule of rules) {
        if (!rule.enabled || rule.urlPrefix === '') {
            continue;
        }
        if (url.startsWith(rule.urlPrefix) && (match === null || rule.urlPrefix.length > match.urlPrefix.length)) {
            match = rule;
        }
    }

    if (match === null && /^(https?|file):/.test(url)) {
        match = rules.find((rule) => rule.enabled && rule.urlPrefix === '') ?? null;
    }
    return match;
}

/** signature of the fields that affect the applied state; stored in the page's sessionStorage
 * so auto-apply can tell whether the current state still corresponds to the rule */
export function ruleSignature(rule: SiteRule): string {
    return JSON.stringify([rule.id, rule.urlPrefix, rule.timezone, rule.fakeDate, rule.stopClock]);
}
