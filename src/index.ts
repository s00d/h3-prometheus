export { prometheusPlugin } from "./plugin.js";
export { resolveOptions } from "./options.js";
export { toPrometheusText, PROMETHEUS_CONTENT_TYPE } from "./metrics/prometheus.js";
export { MetricsRegistry, statusLabel } from "./metrics/registry.js";
export { instrumentWebSocketHooks } from "./ws.js";
export type { WebSocketHooksLike, InstrumentWebSocketOptions } from "./ws.js";
export type {
  PrometheusPluginOptions,
  ResolvedOptions,
  CollectOptions,
  LabelsOptions,
  MetricsSnapshot,
  MetricLabels,
  StatusLabelMode,
  DurationMode,
} from "./types.js";
export { DEFAULT_LATENCY_BUCKETS, DEFAULT_SIZE_BUCKETS } from "./types.js";
