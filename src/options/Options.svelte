<script lang="ts">
    import RuleEditor from '../components/RuleEditor.svelte';
    import Toggle from '../components/Toggle.svelte';
    import { m } from '../paraglide/messages';
    import type { SiteRule } from '../types/SiteRule';
    import { createRule, loadRules, saveRules } from '../util/rules';
    import { loadSettings } from '../util/settings';

    let rules = $state<SiteRule[]>([]);
    let recentTimezones = $state<string[]>([]);
    let loaded = $state(false);
    let expandedId = $state<string | null>(null);

    void (async () => {
        if (import.meta.env.DEV) {
            // dummy rules for testing the page outside the extension (pnpm dev server)
            rules = [
                createRule({ urlPrefix: '', timezone: 'America/New_York' }),
                createRule({ urlPrefix: 'https://example.com/', timezone: 'Asia/Tokyo', fakeDate: '2030-01-01 12:00' }),
                createRule({ urlPrefix: 'https://test.example.org/app/', enabled: false }),
            ];
            recentTimezones = ['Europe/London', 'Asia/Tokyo'];
            loaded = true;
            return;
        }
        const [loadedRules, settings] = await Promise.all([loadRules(), loadSettings()]);
        rules = loadedRules;
        recentTimezones = settings.recentTimezones;
        loaded = true;
    })();

    // default rule (if any) first, then site rules in stored order
    const orderedRules = $derived([
        ...rules.filter((rule) => rule.urlPrefix === ''),
        ...rules.filter((rule) => rule.urlPrefix !== ''),
    ]);
    const hasDefaultRule = $derived(rules.some((rule) => rule.urlPrefix === ''));

    function persist() {
        void saveRules($state.snapshot(rules));
    }
    function toggleExpand(rule: SiteRule) {
        expandedId = expandedId === rule.id ? null : rule.id;
    }
    function addRule() {
        // start disabled so a half-configured prefix does not match anything yet
        const rule = createRule({ urlPrefix: 'https://', enabled: false });
        rules.push(rule);
        expandedId = rule.id;
        persist();
    }
    function addDefaultRule() {
        const rule = createRule({ urlPrefix: '' });
        rules.push(rule);
        expandedId = rule.id;
        persist();
    }
    function deleteRule(rule: SiteRule) {
        rules = rules.filter((other) => other.id !== rule.id);
        persist();
    }
</script>

<main>
    <header>
        <span class="title-icon" aria-hidden="true"></span>
        <h1>{m.site_rules_section()}</h1>
    </header>
    <p class="description">{m.options_intro()}</p>
    <p class="description">{m.options_reload_note()}</p>

    {#if loaded}
        {#if rules.length === 0}
            <p class="description">{m.rule_no_rules()}</p>
        {:else}
            <div class="table-card">
                <table>
                    <thead>
                        <tr>
                            <th class="col-toggle">{m.rule_enabled_toggle()}</th>
                            <th>{m.rule_url_prefix_label()}</th>
                            <th>{m.rule_col_timezone()}</th>
                            <th>{m.rule_col_datetime()}</th>
                            <th class="col-chevron"><span class="visually-hidden">{m.advanced_settings()}</span></th>
                        </tr>
                    </thead>
                    <tbody>
                        {#each orderedRules as rule (rule.id)}
                            {@const isDefault = rule.urlPrefix === ''}
                            {@const expanded = expandedId === rule.id}
                            <!-- svelte-ignore a11y_click_events_have_key_events -->
                            <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
                            <tr class={['rule-row', { off: !rule.enabled }]} onclick={() => toggleExpand(rule)}>
                                <td class="col-toggle" onclick={(event) => event.stopPropagation()}>
                                    <Toggle bind:checked={rule.enabled} onChange={persist} />
                                </td>
                                <td class="prefix">
                                    {isDefault ? m.rule_default_title() : rule.urlPrefix}
                                </td>
                                <td>{rule.timezone || m.rule_tz_browser_default()}</td>
                                <td>{rule.fakeDate || m.rule_summary_current_time()}</td>
                                <td class="col-chevron">
                                    <button
                                        type="button"
                                        class="chevron-btn"
                                        aria-expanded={expanded}
                                        aria-label={m.rule_toggle_details()}
                                        onclick={(event) => {
                                            event.stopPropagation();
                                            toggleExpand(rule);
                                        }}
                                    >
                                        <svg
                                            class={['chevron', { open: expanded }]}
                                            aria-hidden="true"
                                            width="16"
                                            height="16"
                                            viewBox="0 0 16 16"
                                        >
                                            <path
                                                d="M4 6l4 4 4-4"
                                                stroke="currentColor"
                                                stroke-width="1.5"
                                                fill="none"
                                            />
                                        </svg>
                                    </button>
                                </td>
                            </tr>
                            {#if expanded}
                                <tr class="editor-row">
                                    <td colspan="5">
                                        <RuleEditor
                                            {rule}
                                            {isDefault}
                                            {recentTimezones}
                                            onChange={persist}
                                            onDelete={() => deleteRule(rule)}
                                        />
                                    </td>
                                </tr>
                            {/if}
                        {/each}
                    </tbody>
                </table>
            </div>
        {/if}
        <div class="actions">
            <button type="button" onclick={addRule}>{m.rule_add_btn()}</button>
            {#if !hasDefaultRule}
                <button type="button" onclick={addDefaultRule}>{m.rule_add_default_btn()}</button>
            {/if}
        </div>
    {/if}
</main>

<style>
    :global(html),
    :global(body) {
        background-color: #f4f5f8;
    }
    main {
        display: flex;
        flex-direction: column;
        gap: 15px;
        max-width: 960px;
        margin: 0 auto;
        padding: 30px 25px 60px;
    }
    header {
        display: flex;
        align-items: center;
        gap: 10px;
    }
    .title-icon {
        width: 32px;
        height: 32px;
        background-image: url("../../images/icon-128.png");
        background-size: contain;
        background-repeat: no-repeat;
    }
    h1 {
        margin: 0;
        font-size: 1.5rem;
    }
    .description {
        color: var(--secondary-text-color);
        max-width: 75ch;
    }
    .visually-hidden {
        position: absolute;
        width: 1px;
        height: 1px;
        overflow: hidden;
        clip: rect(0 0 0 0);
    }

    .table-card {
        background: white;
        border: 1px solid var(--border-color);
        border-radius: 8px;
        box-shadow: 0 1px 3px rgba(0, 0, 0, 0.06);
        overflow: hidden;
    }
    table {
        width: 100%;
        border-collapse: collapse;
    }
    th {
        text-align: left;
        font-weight: 600;
        font-size: 1rem;
        color: var(--secondary-text-color);
        padding: 10px 12px;
        border-bottom: 1px solid var(--border-color);
        white-space: nowrap;
    }
    td {
        padding: 10px 12px;
        border-bottom: 1px solid var(--border-color);
        overflow-wrap: anywhere;
        vertical-align: middle;
    }
    tbody tr:last-child > td {
        border-bottom: none;
    }
    .rule-row {
        cursor: pointer;
    }
    .rule-row:hover > td {
        background: #fafaff;
    }
    .rule-row.off > td:not(.col-toggle) {
        opacity: 0.55;
    }
    .col-toggle {
        width: 60px;
    }
    /* the bare Toggle (no label) should sit at the cell start, aligned with its column header */
    .col-toggle :global(.toggle) {
        width: auto;
    }
    .col-toggle :global(.toggle .row) {
        justify-content: flex-start;
    }
    .col-chevron {
        width: 40px;
    }
    .prefix {
        font-weight: 600;
    }
    .chevron-btn {
        display: flex;
        align-items: center;
        justify-content: center;
        border: none;
        background: none;
        padding: 4px;
        cursor: pointer;
        color: var(--secondary-text-color);
    }
    .chevron-btn:not(:disabled):hover {
        filter: none;
        color: var(--primary-color);
    }
    .chevron {
        transition: transform 0.2s ease-in-out;
    }
    .chevron.open {
        transform: scaleY(-1);
    }
    .editor-row > td {
        padding: 0;
        background: #fafbfd;
    }
    .actions {
        display: flex;
        gap: 10px;
    }
    .actions button {
        background: white;
    }
</style>
