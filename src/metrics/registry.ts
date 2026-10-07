import type {
  CounterSample,
  GaugeSample,
  HistogramSnapshot,
  MetricLabels,
  MetricsSnapshot,
  StatusLabelMode,
} from "../types.js";

function labelKey(labels: MetricLabels): string {
  return Object.keys(labels)
    .sort()
    .map((k) => `${k}=${String(labels[k] ?? "")}`)
    .join(",");
}

export function statusLabel(status: number, mode: StatusLabelMode): string {
  if (mode === "class") {
    const cls = Math.floor(status / 100);
    if (cls >= 1 && cls <= 5) return `${cls}xx`;
    return "unknown";
  }
  return String(status);
}

class Histogram {
  counts: number[];
  sum = 0;
  count = 0;

  constructor(
    readonly name: string,
    readonly help: string,
    readonly labels: MetricLabels,
    readonly buckets: number[],
  ) {
    this.counts = new Array(buckets.length + 1).fill(0);
  }

  observe(value: number): void {
    this.sum += value;
    this.count += 1;
    let placed = false;
    for (let i = 0; i < this.buckets.length; i++) {
      if (value <= this.buckets[i]!) {
        this.counts[i]! += 1;
        placed = true;
        break;
      }
    }
    if (!placed) this.counts[this.counts.length - 1]! += 1;
  }

  snapshot(): HistogramSnapshot {
    return {
      name: this.name,
      help: this.help,
      labels: this.labels,
      buckets: this.buckets,
      counts: [...this.counts],
      sum: this.sum,
      count: this.count,
    };
  }
}

export interface RegistryOptions {
  durationBuckets: number[];
  sizeBuckets: number[];
}

export class MetricsRegistry {
  private counters = new Map<string, { help: string; labels: MetricLabels; value: number }>();
  private gauges = new Map<string, { help: string; labels: MetricLabels; value: number }>();
  private histograms = new Map<string, Histogram>();
  private inflight = 0;
  private wsOpen = 0;
  private durationBuckets: number[];
  private sizeBuckets: number[];

  constructor(options: RegistryOptions | number[]) {
    if (Array.isArray(options)) {
      this.durationBuckets = options;
      this.sizeBuckets = [100, 1_000, 10_000, 100_000, 1_000_000, 10_000_000];
    } else {
      this.durationBuckets = options.durationBuckets;
      this.sizeBuckets = options.sizeBuckets;
    }
  }

  incInflight(delta: number): void {
    this.inflight = Math.max(0, this.inflight + delta);
    this.setGauge("http_requests_inflight", "In-flight HTTP requests", {}, this.inflight);
  }

  incAborted(): void {
    this.incCounter("http_aborts_total", "Aborted HTTP requests", {});
  }

  observeRequest(input: {
    method: string;
    route: string;
    status: number;
    statusMode?: StatusLabelMode;
    durationSeconds?: number;
    aborted?: boolean;
    recordDuration?: boolean;
    recordAbort?: boolean;
    extraLabels?: Record<string, string>;
  }): void {
    const status = statusLabel(input.status, input.statusMode ?? "code");
    const labels = {
      method: input.method,
      route: input.route,
      status,
      ...input.extraLabels,
    };
    this.incCounter("http_requests_total", "Total HTTP requests", labels);
    if (input.recordDuration !== false && input.durationSeconds != null) {
      this.observeHistogram(
        "http_request_duration_seconds",
        "HTTP request duration in seconds",
        { method: input.method, route: input.route, ...input.extraLabels },
        input.durationSeconds,
        this.durationBuckets,
      );
    }
    if (input.aborted && input.recordAbort !== false) this.incAborted();
  }

  observeDuration(input: {
    method: string;
    route: string;
    durationSeconds: number;
    extraLabels?: Record<string, string>;
  }): void {
    this.observeHistogram(
      "http_request_duration_seconds",
      "HTTP request duration in seconds",
      { method: input.method, route: input.route, ...input.extraLabels },
      input.durationSeconds,
      this.durationBuckets,
    );
  }

  observeError(input: {
    method: string;
    route: string;
    status: number;
    statusMode?: StatusLabelMode;
    unhandled: boolean;
    extraLabels?: Record<string, string>;
  }): void {
    this.incCounter("http_errors_total", "HTTP errors", {
      method: input.method,
      route: input.route,
      status: statusLabel(input.status, input.statusMode ?? "code"),
      unhandled: input.unhandled ? "true" : "false",
      ...input.extraLabels,
    });
  }

  observeRequestSize(input: {
    method: string;
    route: string;
    bytes: number;
    extraLabels?: Record<string, string>;
  }): void {
    this.observeHistogram(
      "http_request_size_bytes",
      "HTTP request size in bytes",
      { method: input.method, route: input.route, ...input.extraLabels },
      input.bytes,
      this.sizeBuckets,
    );
  }

  observeResponseSize(input: {
    method: string;
    route: string;
    bytes: number;
    extraLabels?: Record<string, string>;
  }): void {
    this.observeHistogram(
      "http_response_size_bytes",
      "HTTP response size in bytes",
      { method: input.method, route: input.route, ...input.extraLabels },
      input.bytes,
      this.sizeBuckets,
    );
  }

  observeServerTiming(input: {
    method: string;
    route: string;
    name: string;
    durationSeconds: number;
    extraLabels?: Record<string, string>;
  }): void {
    this.observeHistogram(
      "http_server_timing_seconds",
      "Server-Timing durations in seconds",
      {
        method: input.method,
        route: input.route,
        name: input.name,
        ...input.extraLabels,
      },
      input.durationSeconds,
      this.durationBuckets,
    );
  }

  observeHandlerDuration(input: {
    type: "middleware" | "route";
    durationSeconds: number;
  }): void {
    this.observeHistogram(
      "h3_handler_duration_seconds",
      "H3 handler duration in seconds",
      { type: input.type },
      input.durationSeconds,
      this.durationBuckets,
    );
  }

  wsConnected(route?: string): void {
    this.wsOpen += 1;
    this.setGauge("websocket_connections_open", "Open WebSocket connections", {}, this.wsOpen);
    this.incCounter("websocket_connections_total", "WebSocket connections opened", {
      ...(route ? { route } : {}),
    });
  }

  wsDisconnected(route?: string): void {
    this.wsOpen = Math.max(0, this.wsOpen - 1);
    this.setGauge("websocket_connections_open", "Open WebSocket connections", {}, this.wsOpen);
    this.incCounter("websocket_disconnects_total", "WebSocket disconnects", {
      ...(route ? { route } : {}),
    });
  }

  wsMessage(direction: "in" | "out", route?: string): void {
    this.incCounter("websocket_messages_total", "WebSocket messages", {
      direction,
      ...(route ? { route } : {}),
    });
  }

  setGauge(name: string, help: string, labels: MetricLabels, value: number): void {
    this.gauges.set(`${name}|${labelKey(labels)}`, { help, labels, value });
  }

  snapshot(): MetricsSnapshot {
    const counters: CounterSample[] = [];
    for (const [key, v] of this.counters) {
      counters.push({
        name: key.split("|")[0]!,
        help: v.help,
        labels: v.labels,
        value: v.value,
      });
    }
    const gauges: GaugeSample[] = [];
    for (const [key, v] of this.gauges) {
      gauges.push({
        name: key.split("|")[0]!,
        help: v.help,
        labels: v.labels,
        value: v.value,
      });
    }
    return {
      generatedAt: Date.now(),
      counters,
      gauges,
      histograms: [...this.histograms.values()].map((h) => h.snapshot()),
    };
  }

  clear(): void {
    this.counters.clear();
    this.gauges.clear();
    this.histograms.clear();
    this.setGauge("http_requests_inflight", "In-flight HTTP requests", {}, this.inflight);
    this.setGauge("websocket_connections_open", "Open WebSocket connections", {}, this.wsOpen);
  }

  private incCounter(name: string, help: string, labels: MetricLabels, by = 1): void {
    const key = `${name}|${labelKey(labels)}`;
    const cur = this.counters.get(key);
    if (cur) cur.value += by;
    else this.counters.set(key, { help, labels, value: by });
  }

  private observeHistogram(
    name: string,
    help: string,
    labels: MetricLabels,
    value: number,
    buckets: number[],
  ): void {
    const key = `${name}|${labelKey(labels)}`;
    let h = this.histograms.get(key);
    if (!h) {
      h = new Histogram(name, help, labels, buckets);
      this.histograms.set(key, h);
    }
    h.observe(value);
  }
}
