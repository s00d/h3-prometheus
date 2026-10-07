import type { MetricsRegistry } from "./metrics/registry.js";

/** Minimal crossws-compatible hooks shape (avoid hard dependency on crossws types). */
export type WebSocketHooksLike = {
  open?: (peer: unknown) => void | Promise<void>;
  close?: (peer: unknown, details?: unknown) => void | Promise<void>;
  message?: (peer: unknown, message: unknown) => void | Promise<void>;
  error?: (peer: unknown, error: unknown) => void | Promise<void>;
  upgrade?: (...args: unknown[]) => unknown;
  [key: string]: unknown;
};

export interface InstrumentWebSocketOptions {
  /** Optional low-cardinality route label, e.g. `GET /ws`. */
  route?: string;
  /** Explicit registry; defaults to the one from the last `prometheusPlugin` install. */
  metrics?: MetricsRegistry;
}

let boundMetrics: MetricsRegistry | undefined;

/** @internal Bound by prometheusPlugin when `collect.websocket` is on. */
export function bindWebSocketMetrics(metrics: MetricsRegistry | undefined): void {
  boundMetrics = metrics;
}

/**
 * Wrap WebSocket hooks with connection / message / disconnect counters.
 *
 * ```ts
 * prometheusPlugin({ collect: { websocket: true } })
 * app.get("/ws", defineWebSocketHandler(
 *   instrumentWebSocketHooks({ open() {}, message() {} }, { route: "GET /ws" })
 * ));
 * ```
 */
export function instrumentWebSocketHooks<T extends WebSocketHooksLike>(
  hooks: T,
  options: InstrumentWebSocketOptions = {},
): T {
  const metrics = options.metrics ?? boundMetrics;
  if (!metrics) {
    console.warn(
      "[h3-prometheus] instrumentWebSocketHooks: no metrics registry; enable collect.websocket",
    );
    return hooks;
  }

  const route = options.route;
  const originalOpen = hooks.open;
  const originalClose = hooks.close;
  const originalMessage = hooks.message;

  return {
    ...hooks,
    async open(peer) {
      metrics.wsConnected(route);
      return originalOpen?.(peer);
    },
    async close(peer, details) {
      metrics.wsDisconnected(route);
      return originalClose?.(peer, details);
    },
    async message(peer, message) {
      metrics.wsMessage("in", route);
      return originalMessage?.(peer, message);
    },
  } as T;
}
