<!--
  The dashboard's newest events. They arrive with the rest of the overview; a
  row opens the event where it belongs, among the others on the Events page.
-->
<script lang="ts">
    import { untrack } from 'svelte';
    import { DASHBOARD, EVENTS } from '../catalogue';
    import type { Table } from '../state/adopt';
    import { fields } from '../state/fields';
    import { resourceTabId } from '../state/panes';
    import { workspace } from '../state/workspace.svelte';
    import RecentList, { STEP } from './RecentList.svelte';

    interface Props {
        contextId: string;
        table: Table;
    }

    let { contextId, table }: Props = $props();

    type Choice = 'all' | 'Warning' | 'Normal';
    const CHOICES: { value: Choice; label: string }[] = [
        { value: 'all', label: 'All' },
        { value: 'Warning', label: 'Warnings' },
        { value: 'Normal', label: 'Normal' },
    ];
    /** How many the backend sends at most; see dashboardEvents in live.go. */
    const MOST = 500;

    const tab = untrack(() => resourceTabId(contextId, DASHBOARD));
    let chosen = $state<Choice>(fields.recall(tab, 'recent events', 'all'));
    $effect(() => fields.keep(tab, 'recent events', chosen));

    let count = $state(STEP);
    /** The events as they were when more were asked for, so that they do not move under the reader. */
    let held = $state.raw<Table | null>(null);

    let source = $derived(held ?? table);
    let matching = $derived.by(() => {
        if (chosen === 'all') return source.rows;
        const type = source.columns.indexOf('Type');
        return source.rows.filter((row) => row.cells[type]?.text === chosen);
    });
    let more = $derived(matching.length > count);

    function latest(): void {
        held = null;
        count = STEP;
    }
</script>

<RecentList
    title="Recent events"
    hint="Open every event"
    onopen={() => workspace.openTab(contextId, EVENTS)}
    choices={CHOICES}
    {chosen}
    onchoose={(next) => {
        chosen = next;
        latest();
    }}
    columns={source.columns}
    rows={matching.slice(0, count)}
    empty={chosen === 'all' ? 'Nothing to report.' : 'No events of this type.'}
    onselect={(row) => workspace.openEvent(contextId, row)}
    {more}
    onmore={() => {
        held ??= table;
        count += STEP;
    }}
    held={held !== null}
    onlatest={latest}
    waiting={table.error}
    notes={!more && source.rows.length >= MOST ? [`Only the newest ${MOST} events are looked through here. The Events page has them all.`] : []}
/>
