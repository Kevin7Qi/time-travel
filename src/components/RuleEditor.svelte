<script lang="ts">
    import { untrack } from 'svelte';
    import { m } from '../paraglide/messages';
    import type { SiteRule } from '../types/SiteRule';
    import DateTimePicker from './DateTimePicker.svelte';
    import TimezoneSelect from './TimezoneSelect.svelte';
    import Toggle from './Toggle.svelte';

    interface Props {
        rule: SiteRule;
        isDefault?: boolean;
        recentTimezones: string[];
        onChange: () => void;
        onDelete: () => void;
    }
    const { rule, isDefault = false, recentTimezones, onChange, onDelete }: Props = $props();

    // the date is edited through a two-way binding, so persist changes debounced instead of
    // per keystroke (chrome.storage.sync has write rate limits). Capture the initial value only
    // (untrack) as the debounce baseline.
    let lastSavedFakeDate = untrack(() => rule.fakeDate);
    $effect(() => {
        const value = rule.fakeDate;
        if (value === lastSavedFakeDate) {
            return;
        }
        const id = setTimeout(() => {
            lastSavedFakeDate = value;
            onChange();
        }, 500);
        return () => clearTimeout(id);
    });

    function onTimezoneSelect(timezone: string) {
        rule.timezone = timezone;
        onChange();
    }
</script>

<div class="editor">
    <div class="date-col">
        <DateTimePicker
            bind:fakeDate={rule.fakeDate}
            timezone={rule.timezone}
            label={m.rule_fake_date_label()}
            focusOnMount={false}
        />
        <Toggle label={m.stop_time_toggle()} bind:checked={rule.stopClock} {onChange} />
    </div>
    <div class="settings-col">
        {#if !isDefault}
            <label>
                {m.rule_url_prefix_label()}
                <input
                    type="text"
                    class="prefix"
                    bind:value={rule.urlPrefix}
                    placeholder="https://example.com/"
                    spellcheck="false"
                    onchange={onChange}
                />
            </label>
        {/if}
        <TimezoneSelect value={rule.timezone} onSelect={onTimezoneSelect} {recentTimezones} />
        <div class="footer">
            <button type="button" onclick={onDelete}>{m.rule_delete_btn()}</button>
        </div>
    </div>
</div>

<style>
    .editor {
        display: flex;
        flex-wrap: wrap;
        gap: 10px 40px;
        padding: 15px 20px 20px;
    }
    .date-col {
        /* match the popup's width, so the calendar is not stretched */
        flex: 0 1 300px;
        display: flex;
        flex-direction: column;
        gap: 10px;
    }
    .settings-col {
        flex: 1 1 260px;
        min-width: 0;
        display: flex;
        flex-direction: column;
        gap: 10px;
    }
    .footer {
        display: flex;
        justify-content: flex-end;
        margin-top: auto;
        padding-top: 10px;
    }
    /* same label styling as DateTimePicker/the popup, for a consistent look */
    label {
        display: flex;
        flex-direction: column;
        gap: 5px;
    }
    input {
        padding: 5px 8px;
        border-radius: 3px;
        border: 1px solid var(--border-color);
        color: var(--text-color);
        font-family: var(--font-family);
    }
    input.prefix {
        font-weight: 600;
    }
</style>
