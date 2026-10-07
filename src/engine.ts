import { MetricsRegistry } from "./metrics/registry.js";
import { toPrometheusText } from "./metrics/prometheus.js";
import { RuntimeSamplers } from "./runtime.js";
import type { ResolvedOptions } from "./types.js";

export class PrometheusEngine {
  readonly metrics: MetricsRegistry;
  readonly runtime: RuntimeSamplers;

  constructor(readonly options: ResolvedOptions) {
    this.metrics = new MetricsRegistry({
      durationBuckets: options.buckets,
      sizeBuckets: options.sizeBuckets,
    });
    this.runtime = new RuntimeSamplers({
      eventLoop: options.collect.runtimeEventLoop,
      memory: options.collect.runtimeMemory,
    });
  }

  scrape(): string {
    const rt = this.runtime.collect();
    if (rt.heapUsed != null) {
      this.metrics.setGauge("process_heap_bytes", "Process heap used", {}, rt.heapUsed);
    }
    if (rt.rss != null) {
      this.metrics.setGauge("process_rss_bytes", "Process RSS", {}, rt.rss);
    }
    if (rt.lagP99Seconds != null) {
      this.metrics.setGauge(
        "nodejs_eventloop_lag_seconds",
        "Event loop lag p99 in seconds",
        {},
        rt.lagP99Seconds,
      );
    }
    return toPrometheusText(this.metrics.snapshot());
  }
}
