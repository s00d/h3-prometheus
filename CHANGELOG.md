# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-10-07

### Added

- `prometheusPlugin` for H3 v2 with Prometheus scrape endpoint (`/metrics` by default)
- RED metrics: request counters, duration histograms (seconds), in-flight gauge, abort counter
- Configurable collection: errors (`unhandled`), request/response sizes, Server-Timing allowlist, `h3/tracing`, WebSocket hooks, Node runtime gauges
- Safe route labels: matched route pattern or `labels.unmatchedRoute` (never raw pathname by default)
- Scrape auth: open in non-production; production fail-closed via `authorize` or `H3_PROMETHEUS_TOKEN`
- Grafana dashboard and Prometheus scrape snippet under `grafana/`
- Playground server with optional demo traffic

[0.1.0]: https://github.com/s00d/h3-prometheus/tree/v0.1.0
