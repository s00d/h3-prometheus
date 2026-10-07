import { definePlugin, type H3, type H3Event } from "h3";
import { authorizeMetricsScrape } from "./metrics/auth.js";
import { PROMETHEUS_CONTENT_TYPE } from "./metrics/prometheus.js";
import { PrometheusEngine } from "./engine.js";
import { installObservation } from "./observe.js";
import { resolveOptions } from "./options.js";
import { installTracingMetrics } from "./tracing.js";
import type { PrometheusPluginOptions } from "./types.js";
import { bindWebSocketMetrics } from "./ws.js";

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

function mountScrape(app: H3, engine: PrometheusEngine): void {
  app.get(engine.options.path, async (event: H3Event) => {
    const ok = await authorizeMetricsScrape(event, engine.options.authorize);
    if (!ok) return json({ error: "unauthorized" }, 401);
    return new Response(engine.scrape(), {
      headers: {
        "content-type": PROMETHEUS_CONTENT_TYPE,
        "cache-control": "no-store",
      },
    });
  });
}

export const prometheusPlugin = definePlugin((h3: H3, options: PrometheusPluginOptions = {}) => {
  const resolved = resolveOptions(options);
  const engine = new PrometheusEngine(resolved);
  installObservation(h3, engine);
  if (resolved.collect.tracing) {
    installTracingMetrics(h3, engine);
  }
  if (resolved.collect.websocket) {
    bindWebSocketMetrics(engine.metrics);
  }
  mountScrape(h3, engine);
});
