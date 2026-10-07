import type { H3Event } from "h3";

export type MetricLabels = Record<string, string | number | boolean | undefined>;

export interface CounterSample {
  name: string;
  help: string;
  labels: MetricLabels;
  value: number;
}

export interface GaugeSample {
  name: string;
  help: string;
  labels: MetricLabels;
  value: number;
}

export interface HistogramSnapshot {
  name: string;
  help: string;
  labels: MetricLabels;
  buckets: number[];
  counts: number[];
  sum: number;
  count: number;
}

export interface MetricsSnapshot {
  generatedAt: number;
  counters: CounterSample[];
  gauges: GaugeSample[];
  histograms: HistogramSnapshot[];
}

/** Default latency histogram buckets in seconds. */
export const DEFAULT_LATENCY_BUCKETS = [
  0.001, 0.002, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10,
] as const;

/** Default size histogram buckets in bytes. */
export const DEFAULT_SIZE_BUCKETS = [
  100, 1_000, 10_000, 100_000, 1_000_000, 10_000_000,
] as const;

export type StatusLabelMode = "code" | "class";
export type DurationMode = "headers" | "body";

export interface CustomLabelContext {
  method: string;
  route: string;
  status: number;
  durationSeconds: number;
  aborted: boolean;
  unhandled?: boolean;
}

export interface LabelsOptions {
  /** `code` = numeric status (default); `class` = 2xx/3xx/… */
  status?: StatusLabelMode;
  /** Route label when no matchedRoute. Never use raw pathname. Default: `__unmatched__`. */
  unmatchedRoute?: string;
  /**
   * Extra labels — cardinality is the caller's responsibility.
   * Do not put raw path, query, IP, UA, or cookies here unless you accept the risk.
   */
  custom?: (event: H3Event, ctx: CustomLabelContext) => Record<string, string>;
}

export interface CollectRuntimeOptions {
  eventLoop?: boolean;
  memory?: boolean;
}

export interface CollectOptions {
  /** RED + inflight. Default: true */
  http?: boolean;
  /** Abort counter. Default: true */
  aborts?: boolean;
  /** `http_errors_total` + unhandled label. Default: true */
  errors?: boolean;
  /** Request Content-Length histogram. Default: true */
  requestSize?: boolean;
  /** Response size histogram. Default: true */
  responseSize?: boolean;
  /** When to stop the duration timer. Default: `headers` */
  durationMode?: DurationMode;
  /** Server-Timing histogram (allowlisted names). Default: false */
  serverTiming?: boolean;
  /** Allowlist for `http_server_timing_seconds{name}`. Empty = record none. */
  serverTimingNames?: string[];
  /** h3/tracing handler histograms. Default: false */
  tracing?: boolean;
  /** WebSocket gauges/counters via instrumented hooks. Default: false */
  websocket?: boolean;
  /** Process / event-loop gauges on scrape. */
  runtime?: CollectRuntimeOptions;
}

export interface PrometheusPluginOptions {
  /** Scrape path. Default: `/metrics` */
  path?: string;
  /** Scrape auth. Default: allow non-prod, or `H3_PROMETHEUS_TOKEN` bearer/query. */
  authorize?: (event: H3Event) => boolean | Promise<boolean>;
  /** Latency histogram buckets in seconds. */
  buckets?: number[];
  /** Size histogram buckets in bytes. */
  sizeBuckets?: number[];
  /** Skip observation for some requests (metrics path is always skipped). */
  exclude?: (event: H3Event) => boolean;
  labels?: LabelsOptions;
  collect?: CollectOptions;
  /**
   * Hint that proxies are trusted when you use `labels.custom` with IP/host.
   * Does not add IP/host labels by itself.
   */
  trustProxy?: boolean;
  /** @deprecated Prefer `collect.runtime`. */
  runtime?: CollectRuntimeOptions;
}

export interface ResolvedCollect {
  http: boolean;
  aborts: boolean;
  errors: boolean;
  requestSize: boolean;
  responseSize: boolean;
  durationMode: DurationMode;
  serverTiming: boolean;
  serverTimingNames: string[];
  tracing: boolean;
  websocket: boolean;
  runtimeEventLoop: boolean;
  runtimeMemory: boolean;
}

export interface ResolvedLabels {
  status: StatusLabelMode;
  unmatchedRoute: string;
  custom?: LabelsOptions["custom"];
}

export interface ResolvedOptions {
  path: string;
  authorize?: (event: H3Event) => boolean | Promise<boolean>;
  buckets: number[];
  sizeBuckets: number[];
  exclude: (event: H3Event) => boolean;
  labels: ResolvedLabels;
  collect: ResolvedCollect;
  trustProxy: boolean;
  /** @deprecated Use `collect.runtimeEventLoop` */
  runtimeEventLoop: boolean;
  /** @deprecated Use `collect.runtimeMemory` */
  runtimeMemory: boolean;
}
