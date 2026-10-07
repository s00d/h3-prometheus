# h3-prometheus

Prometheus metrics plugin for **H3 v2**. Observes the request lifecycle and exposes a scrape endpoint. Extra signals (sizes, errors, Server-Timing, tracing, WebSocket) are behind `collect` flags.

## Install

```bash
npm install h3-prometheus h3
```

## Usage

```ts
import { H3 } from "h3";
import { prometheusPlugin } from "h3-prometheus";

const app = new H3({
  plugins: [
    prometheusPlugin({
      path: "/metrics",
      // buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
      // sizeBuckets: [100, 1_000, 10_000, 100_000, 1_000_000, 10_000_000],
      labels: {
        status: "code", // or "class" → 2xx/3xx/…
        unmatchedRoute: "__unmatched__", // never raw pathname
        // custom: (event, ctx) => ({ tenant: "…" }), // you own cardinality
      },
      collect: {
        http: true,
        aborts: true,
        errors: true,
        requestSize: true,
        responseSize: true,
        durationMode: "headers", // or "body" (onDispose end-to-end)
        serverTiming: false,
        // serverTimingNames: ["db", "render"],
        tracing: false,
        websocket: false,
        runtime: { eventLoop: true, memory: true },
      },
    }),
  ],
});
```

Register **first** among plugins so `~request` wraps the full lifecycle.

### WebSocket

```ts
import { defineWebSocketHandler } from "h3";
import { instrumentWebSocketHooks, prometheusPlugin } from "h3-prometheus";

const app = new H3({
  plugins: [prometheusPlugin({ collect: { websocket: true } })],
});

app.get(
  "/ws",
  defineWebSocketHandler(
    instrumentWebSocketHooks(
      {
        open() {},
        message() {},
      },
      { route: "GET /ws" },
    ),
  ),
);
```

## Options

| Option | Default | Notes |
|--------|---------|--------|
| `path` | `/metrics` | Scrape path (always excluded from observation) |
| `authorize` | env token / non-prod open | Scrape gate |
| `buckets` | latency defaults (seconds) | Duration histograms |
| `sizeBuckets` | byte defaults | Size histograms |
| `exclude` | metrics + `/health*` + favicon | Skip observation |
| `labels.status` | `code` | `code` or `class` |
| `labels.unmatchedRoute` | `__unmatched__` | Used when no `matchedRoute` |
| `labels.custom` | — | Extra labels; **you own cardinality** |
| `collect.http` | `true` | RED + inflight |
| `collect.aborts` | `true` | `http_aborts_total` |
| `collect.errors` | `true` | `http_errors_total` + `unhandled` |
| `collect.requestSize` | `true` | From `Content-Length` |
| `collect.responseSize` | `true` | From response `Content-Length` |
| `collect.durationMode` | `headers` | `body` uses `onDispose` |
| `collect.serverTiming` | `false` | Needs `serverTimingNames` allowlist |
| `collect.tracing` | `false` | Enables `h3/tracing` + handler histogram |
| `collect.websocket` | `false` | Use `instrumentWebSocketHooks` |
| `collect.runtime` | Node on | heap / RSS / event-loop lag on scrape |
| `trustProxy` | `false` | Hint only if `labels.custom` uses IP/host |

**Cardinality:** default labels are `method`, `route` (matched pattern or `unmatchedRoute`), `status` / `status_class`, and optionally `unhandled` / Server-Timing `name`. Never put raw path, query, params, IP, UA, cookies, or error messages in labels unless you accept series explosion.

## Metrics

| Name | Type | Labels | When |
|------|------|--------|------|
| `http_requests_total` | counter | `method`, `route`, `status` | `collect.http` |
| `http_request_duration_seconds` | histogram | `method`, `route` | `collect.http` |
| `http_requests_inflight` | gauge | — | `collect.http` |
| `http_aborts_total` | counter | — | `collect.aborts` |
| `http_errors_total` | counter | `method`, `route`, `status`, `unhandled` | `collect.errors` |
| `http_request_size_bytes` | histogram | `method`, `route` | `collect.requestSize` |
| `http_response_size_bytes` | histogram | `method`, `route` | `collect.responseSize` |
| `http_server_timing_seconds` | histogram | `method`, `route`, `name` | `collect.serverTiming` |
| `h3_handler_duration_seconds` | histogram | `type` | `collect.tracing` |
| `websocket_connections_open` | gauge | — | `collect.websocket` |
| `websocket_connections_total` | counter | `route?` | `collect.websocket` |
| `websocket_disconnects_total` | counter | `route?` | `collect.websocket` |
| `websocket_messages_total` | counter | `direction`, `route?` | `collect.websocket` |
| `process_heap_bytes` | gauge | — | `collect.runtime.memory` |
| `process_rss_bytes` | gauge | — | `collect.runtime.memory` |
| `nodejs_eventloop_lag_seconds` | gauge | — | `collect.runtime.eventLoop` |

## Scrape auth

- Non-production: open by default
- Production: fail-closed unless `authorize` is set, or `H3_PROMETHEUS_TOKEN` matches `Authorization: Bearer …` / `?token=`

## Grafana & Prometheus

Ready-to-import assets live in [`grafana/`](./grafana/):

| File | Purpose |
|------|---------|
| [`grafana/prometheus.scrape.yml`](./grafana/prometheus.scrape.yml) | Prometheus `scrape_configs` snippet |
| [`grafana/dashboard.json`](./grafana/dashboard.json) | Grafana dashboard (RED + errors + sizes + runtime) |

### 1. Prometheus scrape

```yaml
scrape_configs:
  - job_name: h3
    metrics_path: /metrics
    scrape_interval: 15s
    static_configs:
      - targets: ["127.0.0.1:3005"]
        labels:
          service: h3
    # Production token:
    # authorization:
    #   type: Bearer
    #   credentials_file: /etc/prometheus/h3_token
```

### 2. Import the dashboard

1. Grafana → **Dashboards** → **New** → **Import**
2. Upload `grafana/dashboard.json` (or paste JSON)
3. Pick your Prometheus datasource → **Import**

Variables: **Datasource**, **Job**, **Route** (filter by matched pattern, including `__unmatched__`).

### 3. Useful PromQL

```promql
# Request rate
sum(rate(http_requests_total{job="h3"}[5m]))

# Error ratio (status = numeric code)
sum(rate(http_requests_total{job="h3",status=~"[45].."}[5m]))
  / sum(rate(http_requests_total{job="h3"}[5m]))

# Latency p99
histogram_quantile(
  0.99,
  sum by (le) (rate(http_request_duration_seconds_bucket{job="h3"}[5m]))
)

# Unhandled exceptions
sum(rate(http_errors_total{job="h3",unhandled="true"}[5m]))

# In-flight + runtime
http_requests_inflight{job="h3"}
process_heap_bytes{job="h3"}
nodejs_eventloop_lag_seconds{job="h3"}
```

If you use `labels.status: "class"`, change error filters to `status=~"[45]xx"`.

Dashboard panels cover: RPS / error % / p99 / inflight / heap / event-loop lag, traffic by status, latency percentiles, top routes, handled vs unhandled errors, aborts, request/response size p95, memory.

## Playground

```bash
npm install
npm run build
npm run dev:playground
```

- App: http://127.0.0.1:3005  
- Metrics: http://127.0.0.1:3005/metrics  

Demo traffic runs in the background. Stop with `H3_PROMETHEUS_TRAFFIC=0`. Interval: `H3_PROMETHEUS_TRAFFIC_MS=1500`.

## Scripts

- `npm run build`
- `npm test`
- `npm run typecheck`
- `npm run dev:playground`
