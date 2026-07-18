<script lang="ts">
    import { untrack } from 'svelte';
    import { m } from '../paraglide/messages';
    import type { InitialState } from '../popup/initial-state';
    import { openOptionsPage, reloadTab, withTabLoadingRetry } from '../util/browser';
    import { clearManualOverride, disableFakeDate, setClockState, setFakeDate } from '../util/content-script-state';
    import { parseDate } from '../util/date-utils';
    import { updateExtensionIcon } from '../util/icon';
    import { createRule, matchRule, saveRules } from '../util/rules';
    import { saveMostRecentTimezone, saveSetting } from '../util/settings';
    import Accordion from './Accordion.svelte';
    import Background from './Background.svelte';
    import DateTimePicker from './DateTimePicker.svelte';
    import ErrorModal from './ErrorModal.svelte';
    import LinkButton from './LinkButton.svelte';
    import ReloadModal from './ReloadModal.svelte';
    import TimezoneSelect from './TimezoneSelect.svelte';
    import Toggle from './Toggle.svelte';

    interface Props {
        initialState: InitialState;
    }
    const props: Props = $props();
    const initialState = untrack(() => props.initialState);

    let errorMsg = $state<string>();
    let showReloadModal = $state(false);
    let settings = $state(initialState.settings);
    let isEnabled = $state(initialState.isEnabled);
    let fakeDate = $state(initialState.fakeDate);
    let parsedDate = $derived(parseDate(fakeDate));
    let effectiveDate = $state(initialState.isEnabled ? new Date(initialState.fakeDate) : undefined);
    let rules = $state(initialState.rules);
    let rulesSuspended = $state(initialState.rulesSuspended);
    /** whether the user deliberately applied a date in this popup session; used to decide
     * if saving a site rule should pin the date or only capture the timezone */
    let dateManuallyApplied = $state(false);
    const currentUrl = initialState.currentUrl;
    const matchedRule = $derived(currentUrl !== null ? matchRule(rules, currentUrl) : null);
    /** matched rule, unless it is only the default rule (which shouldn't block site-specific actions) */
    const matchedSiteRule = $derived(matchedRule !== null && matchedRule.urlPrefix !== '' ? matchedRule : null);

    async function updateClockState() {
        try {
            await withTabLoadingRetry(async () => {
                await setClockState(settings.stopClock);
                await updateExtensionIcon();
                // Note: no need to reload the tab here, stop/resume applies immediately
            });
        } catch (e) {
            setError(m.error_toggle_clock_failed(), e);
        }
    }
    async function applyAndEnable(date: Date) {
        try {
            await withTabLoadingRetry(async () => {
                await setClockState(settings.stopClock);
                const needReload = await setFakeDate(date, settings.timezone);
                if (needReload && !settings.autoReload) {
                    showReloadModal = true;
                }
                await updateExtensionIcon();
                if (settings.autoReload) {
                    await reloadTab();
                }
            });
        } catch (e) {
            setError(m.error_setting_date_failed(), e);
        }
    }
    async function reset() {
        try {
            await withTabLoadingRetry(async () => {
                await disableFakeDate();
                await setClockState(true);
                await updateExtensionIcon();
                if (settings.autoReload) {
                    await reloadTab();
                }
            });
        } catch (e) {
            setError(m.error_reset_failed(), e);
        }
    }
    function setError(msg: string, err: unknown) {
        errorMsg = msg + (err instanceof Error ? err.message : '');
    }

    function onApply() {
        if (parsedDate.isReset) {
            isEnabled = false;
            effectiveDate = undefined;
            void reset();
        } else if (parsedDate.isValid) {
            isEnabled = true;
            dateManuallyApplied = true;
            effectiveDate = parsedDate.date;
            void applyAndEnable(effectiveDate);
        }
    }
    function onAdvancedSettingsToggle(open: boolean) {
        void saveSetting('advancedSettingsOpen', open);
    }
    function onClockToggle() {
        if (isEnabled) {
            void updateClockState();
        }
        void saveSetting('stopClock', settings.stopClock);
    }
    function onAutoReloadToggle() {
        void saveSetting('autoReload', settings.autoReload);
    }
    function onTimezoneChange(timezone: string) {
        settings.timezone = timezone;
        void saveSetting('timezone', timezone);
        void saveMostRecentTimezone(timezone);

        if (isEnabled && effectiveDate) {
            void applyAndEnable(effectiveDate);
        }
    }
    function onEnableToggle(enabled: boolean) {
        if (enabled && parsedDate.isValid) {
            dateManuallyApplied = true;
            effectiveDate = parsedDate.date;
            void applyAndEnable(effectiveDate);
        } else {
            effectiveDate = undefined;
            void reset();
        }
    }
    async function onSaveSiteRule() {
        if (currentUrl === null) {
            return;
        }
        try {
            // capture the popup's state as a rule for this site: update the matching site rule
            // if one exists, otherwise create a new rule for the site's origin. The date is only
            // pinned into the rule if the user deliberately applied one in this popup session -
            // otherwise only the timezone (and enabled state) is captured, since the displayed
            // date is just the current (possibly rule-faked) time.
            const pinDate = dateManuallyApplied && isEnabled;
            const state = {
                timezone: settings.timezone,
                enabled: true,
                ...(pinDate ? { fakeDate, stopClock: settings.stopClock } : {}),
            };
            if (matchedSiteRule !== null) {
                rules = rules.map((rule) => (rule.id === matchedSiteRule.id ? { ...rule, ...state } : rule));
            } else {
                const origin = new URL(currentUrl).origin;
                const rule = createRule({
                    // opaque origins (e.g. file://) are reported as "null"; use the full URL then
                    urlPrefix: origin && origin !== 'null' ? `${origin}/` : currentUrl,
                    fakeDate: '',
                    stopClock: false,
                    ...state,
                });
                rules = [...rules, rule];
            }
            await saveRules($state.snapshot(rules));
            // let the rule take effect even if the popup was used on this tab before
            await clearManualOverride();
            if (settings.autoReload) {
                await reloadTab();
            } else {
                showReloadModal = true;
            }
        } catch (e) {
            setError(m.error_rule_failed(), e);
        }
    }
    async function onResumeRules() {
        try {
            await clearManualOverride();
            rulesSuspended = false;
            if (settings.autoReload) {
                await reloadTab();
            } else {
                showReloadModal = true;
            }
        } catch (e) {
            setError(m.error_rule_failed(), e);
        }
    }
    async function onRemoveSiteRule() {
        if (matchedSiteRule === null) {
            return;
        }
        try {
            rules = rules.filter((rule) => rule.id !== matchedSiteRule.id);
            await saveRules($state.snapshot(rules));
            // auto-apply clears the state on the next page load; reload to make it immediate
            if (settings.autoReload) {
                await reloadTab();
            } else {
                showReloadModal = true;
            }
        } catch (e) {
            setError(m.error_rule_failed(), e);
        }
    }
    function isApplyButtonEnabled(): boolean {
        if (!parsedDate.isValid && !parsedDate.isReset) {
            return false;
        }
        if (parsedDate.isReset) {
            return isEnabled;
        }
        return parsedDate.date.getTime() !== effectiveDate?.getTime();
    }
</script>

<Background {effectiveDate} />
<main>
    <DateTimePicker bind:fakeDate onEnterKey={onApply} timezone={settings.timezone} />
    <div class="right-aligned">
        <button type="button" disabled={!isApplyButtonEnabled()} onclick={onApply}>{m.change_date_btn()}</button>
    </div>
    <hr />
    <Toggle
        bind:checked={isEnabled}
        disabled={!parsedDate.isValid && !isEnabled}
        onChange={onEnableToggle}
        label={m.enable_fake_date_toggle()}
    />
    <Accordion title={m.advanced_settings()} open={settings.advancedSettingsOpen} onToggle={onAdvancedSettingsToggle}>
        <Toggle
            bind:checked={settings.stopClock}
            disabled={!parsedDate.isValid}
            onChange={onClockToggle}
            label={m.stop_time_toggle()}
        />
        <Toggle bind:checked={settings.autoReload} onChange={onAutoReloadToggle} label={m.enable_auto_reload()} />
        <TimezoneSelect
            value={settings.timezone}
            onSelect={onTimezoneChange}
            recentTimezones={settings.recentTimezones}
        />
    </Accordion>
    <Accordion title={m.site_rules_section()}>
        {#if rulesSuspended}
            <p class="rule-status">{m.site_rules_suspended()}</p>
            <button type="button" onclick={onResumeRules}>{m.site_rule_resume_btn()}</button>
        {:else if matchedRule !== null}
            <p class="rule-status">
                {matchedRule.urlPrefix === ''
                    ? m.site_rule_default_active()
                    : m.site_rule_active({ prefix: matchedRule.urlPrefix })}
            </p>
        {/if}
        {#if currentUrl !== null}
            <button type="button" onclick={onSaveSiteRule}>
                {matchedSiteRule !== null ? m.site_rule_update_btn() : m.site_rule_add_btn()}
            </button>
            {#if matchedSiteRule !== null}
                <button type="button" onclick={onRemoveSiteRule}>{m.site_rule_remove_btn()}</button>
            {/if}
        {/if}
        <LinkButton onClick={openOptionsPage}>{m.site_rules_manage()}</LinkButton>
    </Accordion>
</main>

{#if showReloadModal}
    <ReloadModal />
{/if}
{#if errorMsg}
    <ErrorModal text={errorMsg} />
{/if}

<style>
    main {
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        gap: 10px;
        /* extra bottom padding: Chrome occasionally sizes the popup a few px short of the
                                               content after expanding an accordion; make sure only padding gets clipped */
        padding: 8px 15px 20px;
    }

    .right-aligned {
        display: flex;
        justify-content: flex-end;
    }

    hr {
        width: 90%;
        border: none;
        border-top: 1px solid var(--border-color);
        margin: 0 auto;
    }

    .rule-status {
        color: var(--secondary-text-color);
        word-break: break-all;
    }
</style>
