import type { H3Event } from "h3";
import {
  DEFAULT_LATENCY_BUCKETS,
  DEFAULT_SIZE_BUCKETS,
  type CollectOptions,
  type LabelsOptions,
  type PrometheusPluginOptions,
  type ResolvedCollect,
  type ResolvedLabels,
  type ResolvedOptions,
} from "./types.js";

function isNode(): boolean {
  return typeof globalThis.process?.versions?.node === "string";
}

function defaultExclude(event: H3Event, metricsPath: string): boolean {
  const path = event.url.pathname;
  if (path === metricsPath) return true;
  if (path === "/favicon.ico" || path === "/health" || path === "/healthz") return true;
  return false;
}

function resolveLabels(labels: LabelsOptions = {}): ResolvedLabels {
  return {
    status: labels.status === "class" ? "class" : "code",
    unmatchedRoute: labels.unmatchedRoute ?? "__unmatched__",
    custom: labels.custom,
  };
}

function resolveCollect(
  collect: CollectOptions = {},
  legacyRuntime: PrometheusPluginOptions["runtime"],
): ResolvedCollect {
  const node = isNode();
  const runtime = collect.runtime ?? legacyRuntime ?? {};
  return {
    http: collect.http ?? true,
    aborts: collect.aborts ?? true,
    errors: collect.errors ?? true,
    requestSize: collect.requestSize ?? true,
    responseSize: collect.responseSize ?? true,
    durationMode: collect.durationMode === "body" ? "body" : "headers",
    serverTiming: collect.serverTiming ?? false,
    serverTimingNames: collect.serverTimingNames ? [...collect.serverTimingNames] : [],
    tracing: collect.tracing ?? false,
    websocket: collect.websocket ?? false,
    runtimeEventLoop: runtime.eventLoop ?? node,
    runtimeMemory: runtime.memory ?? node,
  };
}

export function resolveOptions(opts: PrometheusPluginOptions = {}): ResolvedOptions {
  const path = opts.path ?? "/metrics";
  const collect = resolveCollect(opts.collect, opts.runtime);

  return {
    path,
    authorize: opts.authorize,
    buckets: opts.buckets ?? [...DEFAULT_LATENCY_BUCKETS],
    sizeBuckets: opts.sizeBuckets ?? [...DEFAULT_SIZE_BUCKETS],
    exclude: opts.exclude ?? ((event) => defaultExclude(event, path)),
    labels: resolveLabels(opts.labels),
    collect,
    trustProxy: opts.trustProxy ?? false,
    runtimeEventLoop: collect.runtimeEventLoop,
    runtimeMemory: collect.runtimeMemory,
  };
}
