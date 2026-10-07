import type { MetricsSnapshot } from "../types.js";

export const PROMETHEUS_CONTENT_TYPE = "text/plain; version=0.0.4; charset=utf-8";

function escapeLabel(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/"/g, '\\"');
}

function formatLabels(labels: Record<string, string | number | boolean | undefined>): string {
  const parts = Object.entries(labels)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${k}="${escapeLabel(String(v))}"`);
  return parts.length ? `{${parts.join(",")}}` : "";
}

export function toPrometheusText(snapshot: MetricsSnapshot): string {
  const lines: string[] = [];
  const seenHelp = new Set<string>();

  for (const c of snapshot.counters) {
    if (!seenHelp.has(c.name)) {
      lines.push(`# HELP ${c.name} ${c.help}`);
      lines.push(`# TYPE ${c.name} counter`);
      seenHelp.add(c.name);
    }
    lines.push(`${c.name}${formatLabels(c.labels)} ${c.value}`);
  }

  for (const g of snapshot.gauges) {
    if (!seenHelp.has(g.name)) {
      lines.push(`# HELP ${g.name} ${g.help}`);
      lines.push(`# TYPE ${g.name} gauge`);
      seenHelp.add(g.name);
    }
    lines.push(`${g.name}${formatLabels(g.labels)} ${g.value}`);
  }

  for (const h of snapshot.histograms) {
    if (!seenHelp.has(h.name)) {
      lines.push(`# HELP ${h.name} ${h.help}`);
      lines.push(`# TYPE ${h.name} histogram`);
      seenHelp.add(h.name);
    }
    let cumulative = 0;
    for (let i = 0; i < h.buckets.length; i++) {
      cumulative += h.counts[i] ?? 0;
      lines.push(
        `${h.name}_bucket${formatLabels({ ...h.labels, le: String(h.buckets[i]) })} ${cumulative}`,
      );
    }
    cumulative += h.counts[h.buckets.length] ?? 0;
    lines.push(`${h.name}_bucket${formatLabels({ ...h.labels, le: "+Inf" })} ${cumulative}`);
    lines.push(`${h.name}_sum${formatLabels(h.labels)} ${h.sum}`);
    lines.push(`${h.name}_count${formatLabels(h.labels)} ${h.count}`);
  }

  lines.push("");
  return lines.join("\n");
}
