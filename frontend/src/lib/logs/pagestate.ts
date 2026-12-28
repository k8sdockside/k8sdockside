// How each page in the Logs section was left, per cluster: its filters, its
// order, its namespaces and how far back it looks.
//
// Written to the settings file, unlike what state/fields.ts keeps, so it is
// there after the tab has been closed and after a restart. One cluster is
// watched for its warnings and another for one team's errors, and setting that
// up again every morning is the cost of not writing it down. A stretch picked
// on a chart is left to fields.ts: tomorrow it would be an empty one.

import { SettingsService } from '../../../bindings/github.com/k8sdockside/k8sdockside/internal/services';
import type * as appconfig from '../../../bindings/github.com/k8sdockside/k8sdockside/internal/appconfig/models.js';
import { notices } from '../state/notices.svelte';

type State = Record<string, unknown>;

/** Every keystroke in a search is a change; one write a moment later will do. */
const SAVE_AFTER = 400;

/** Each page's state as JSON, which is also how it is saved. */
const kept = new Map<string, string>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();

const keyOf = (contextId: string, page: string) => `${contextId}\n${page}`;

function parse(text: string | undefined): State {
    try {
        const value: unknown = JSON.parse(text ?? '{}');
        return value && typeof value === 'object' ? (value as State) : {};
    } catch {
        // A hand-edited file. The page starts as new.
        return {};
    }
}

const shapeOf = (value: unknown) => (Array.isArray(value) ? 'array' : typeof value);

async function save(contextId: string, page: string, text: string): Promise<void> {
    try {
        await SettingsService.SetPageState(contextId, page, text);
    } catch (err) {
        notices.fail(`Could not save the filters: ${err instanceof Error ? err.message : String(err)}`);
    }
}

export const pageState = {
    /** Takes what was saved, as the app starts. */
    load(settings: appconfig.Settings): void {
        for (const [contextId, prefs] of Object.entries(settings.contexts ?? {})) {
            for (const [page, text] of Object.entries(prefs?.pages ?? {})) {
                if (text) kept.set(keyOf(contextId, page), text);
            }
        }
    },

    /** One of a page's controls as it was left, or the fallback. */
    recall<T>(contextId: string, page: string, name: string, fallback: T): T {
        const value = parse(kept.get(keyOf(contextId, page)))[name];
        // Something else than the control holds is not from this version.
        return value !== undefined && shapeOf(value) === shapeOf(fallback) ? (value as T) : fallback;
    },

    keep(contextId: string, page: string, state: State): void {
        const key = keyOf(contextId, page);
        const text = JSON.stringify(state);
        const before = kept.get(key);
        if (text === before) return;
        kept.set(key, text);
        // What a page starts with says nothing about what anybody wants.
        if (before === undefined) return;
        clearTimeout(timers.get(key));
        timers.set(
            key,
            setTimeout(() => {
                timers.delete(key);
                void save(contextId, page, text);
            }, SAVE_AFTER),
        );
    },

    /** One page of one cluster, for the page to hold on to. */
    of(contextId: string, page: string) {
        return {
            recall: <T>(name: string, fallback: T): T => pageState.recall(contextId, page, name, fallback),
            keep: (state: State): void => pageState.keep(contextId, page, state),
        };
    },

    /** Drops everything. For tests, which share this module across cases. */
    forgetAll(): void {
        for (const timer of timers.values()) clearTimeout(timer);
        timers.clear();
        kept.clear();
    },
};
