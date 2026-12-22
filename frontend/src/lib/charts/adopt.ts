// The boundary between the metrics bindings and the charts, matching the other
// adopt modules: nullable everywhere a Go slice could be nil, resolved once here.

import type * as bindings from '../../../bindings/github.com/k8sdockside/k8sdockside/internal/services/models.js';

export interface ChartSeries {
    name: string;
    points: { t: number; v: number }[];
}

export interface ChartData {
    pluginId: string;
    pluginName: string;
    id: string;
    label: string;
    unit: string;
    description: string;
    series: ChartSeries[];
    error: string;
}

export interface MetricsSource {
    endpoint: { namespace: string; service: string; port: string; path: string; url: string; source: string };
    configured: string;
    available: boolean;
    error: string;
    /** The endpoint written for a person, matching metrics.Endpoint.Describe. */
    describe: string;
}

/** What answers PromQL somewhere in the cluster, as the settings row offers it. */
export interface MetricsChoice {
    /** The address, in the form the override takes. */
    describe: string;
    /** "Prometheus" or "VictoriaMetrics"; empty for an address somebody typed. */
    product: string;
}

/** A source with what else there is to choose from, for the settings row. */
export interface MetricsSourceChoice extends MetricsSource {
    product: string;
    /** Everything discovery found, best first: the first is used unless another is picked. */
    found: MetricsChoice[];
}

function describeEndpoint(e: { namespace?: string; service?: string; port?: string; path?: string; url?: string }): string {
    return e.url || (e.service ? `${e.namespace ?? ''}/${e.service}:${e.port ?? ''}${e.path ?? ''}` : '');
}

export function adoptSourceChoice(source: bindings.Source): MetricsSourceChoice {
    return {
        ...adoptSource(source),
        product: source.endpoint?.product ?? '',
        found: (source.found ?? []).map((e) => ({ describe: describeEndpoint(e), product: e.product ?? '' })),
    };
}

export function adoptSource(source: bindings.Source): MetricsSource {
    const endpoint = {
        namespace: source.endpoint?.namespace ?? '',
        service: source.endpoint?.service ?? '',
        port: source.endpoint?.port ?? '',
        // Set for a service serving the API below its root, as a VictoriaMetrics vmselect does.
        path: source.endpoint?.path ?? '',
        url: source.endpoint?.url ?? '',
        source: source.endpoint?.source ?? '',
    };
    return {
        endpoint,
        configured: source.configured ?? '',
        available: source.available ?? false,
        error: source.error ?? '',
        describe: describeEndpoint(endpoint),
    };
}

export interface MetricsPanelData {
    /** Whether any installed plugin draws on this surface at all. */
    attached: boolean;
    source: MetricsSource;
    charts: ChartData[];
    range: number;
}

export function adoptPanel(panel: bindings.Panel): MetricsPanelData {
    return {
        attached: panel.attached,
        source: adoptSource(panel.source),
        charts: (panel.charts ?? []).map((chart) => ({
            pluginId: chart.pluginId,
            pluginName: chart.pluginName,
            id: chart.id,
            label: chart.label,
            unit: chart.unit ?? '',
            description: chart.description ?? '',
            series: (chart.series ?? []).map((s) => ({
                name: s.name ?? '',
                points: (s.points ?? []).map((p) => ({ t: p.t, v: p.v })),
            })),
            error: chart.error ?? '',
        })),
        range: panel.range,
    };
}
