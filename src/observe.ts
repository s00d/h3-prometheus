import { HTTPError, onDispose, type H3, type H3Event } from "h3";
import type { PrometheusEngine } from "./engine.js";
import type { CustomLabelContext } from "./types.js";

function isWebSocketUpgrade(request: Request): boolean {
  const upgrade = request.headers.get("upgrade");
  return !!upgrade && upgrade.toLowerCase() === "websocket";
}

function resolveRoute(event: H3Event, unmatchedRoute: string): string {
  const matched = event.context.matchedRoute as { route?: string; method?: string } | undefined;
  if (matched?.route) {
    return `${matched.method ?? event.req.method} ${matched.route}`;
  }
  return `${event.req.method} ${unmatchedRoute}`;
}

function parseContentLength(headers: Headers): number | undefined {
  const raw = headers.get("content-length");
  if (raw == null || raw === "") return undefined;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

function responseBodyBytes(response: Response): number | undefined {
  const fromHeader = parseContentLength(response.headers);
  if (fromHeader != null) return fromHeader;
  return undefined;
}

function isErrorStatus(status: number): boolean {
  return status >= 400;
}

function readUnhandled(error: unknown): boolean {
  if (HTTPError.isError(error)) return !!error.unhandled;
  return true;
}

function errorStatus(error: unknown): number {
  if (
    typeof error === "object" &&
    error &&
    "status" in error &&
    typeof (error as { status: unknown }).status === "number"
  ) {
    return (error as { status: number }).status;
  }
  return 500;
}

interface Obs {
  startMs: number;
  aborted: boolean;
  route?: string;
  method: string;
  pathname: string;
  event?: H3Event;
  requestBytes?: number;
  durationRecorded: boolean;
  finalized: boolean;
  /** Captured from thrown HTTPError before H3 converts it to a Response. */
  unhandled?: boolean;
}

export function installObservation(app: H3, engine: PrometheusEngine): void {
  const options = engine.options;
  const collect = options.collect;
  const needsObservation =
    collect.http ||
    collect.aborts ||
    collect.errors ||
    collect.requestSize ||
    collect.responseSize ||
    collect.serverTiming;

  if (!needsObservation) return;

  const appInternals = app as unknown as {
    "~request"?: (request: Request, context?: Record<string, unknown>) => Response | Promise<Response>;
  };
  const original = appInternals["~request"];
  if (typeof original !== "function") {
    console.warn("[h3-prometheus] H3 ~request dispatcher unavailable; observation disabled");
    return;
  }

  const observations = new WeakMap<object, Obs>();

  appInternals["~request"] = function wrappedRequest(this: H3, request, requestContext) {
    if (isWebSocketUpgrade(request)) {
      return original.call(this, request, requestContext);
    }

    const pathname = new URL(request.url).pathname;
    if (pathname === options.path) {
      return original.call(this, request, requestContext);
    }

    let obs: Obs | undefined;
    try {
      obs = {
        startMs: performance.now(),
        aborted: false,
        method: request.method,
        pathname,
        requestBytes: parseContentLength(request.headers),
        durationRecorded: false,
        finalized: false,
      };
      observations.set(request, obs);
      if (collect.http) engine.metrics.incInflight(1);
      request.signal?.addEventListener?.(
        "abort",
        () => {
          obs!.aborted = true;
        },
        { once: true },
      );
    } catch {
      return original.call(this, request, requestContext);
    }

    try {
      const result = original.call(this, request, requestContext);
      if (typeof (result as PromiseLike<Response>)?.then === "function") {
        return Promise.resolve(result).then(
          (response) => finalize(engine, observations, request, response),
          (error: unknown) => {
            finalizeError(engine, observations, request, error);
            throw error;
          },
        );
      }
      return finalize(engine, observations, request, result as Response);
    } catch (error) {
      finalizeError(engine, observations, request, error);
      throw error;
    }
  };

  app.use((event, next) => {
    const obs = observations.get(event.req);
    if (!obs) return next();
    if (options.exclude(event)) {
      observations.delete(event.req);
      if (collect.http) engine.metrics.incInflight(-1);
      return next();
    }
    obs.event = event;
    // H3 sets matchedRoute before middleware runs; capture early so sync throws
    // from handlers still get the pattern (not unmatched fallback).
    captureRoute(obs, event, options.labels.unmatchedRoute);
    try {
      const result = next();
      if (typeof (result as PromiseLike<unknown>)?.then === "function") {
        return Promise.resolve(result).catch((error: unknown) => {
          obs.unhandled = readUnhandled(error);
          throw error;
        });
      }
      return result;
    } catch (error) {
      obs.unhandled = readUnhandled(error);
      throw error;
    }
  });
}

function captureRoute(obs: Obs, event: H3Event, unmatchedRoute: string): void {
  try {
    obs.route = resolveRoute(event, unmatchedRoute);
  } catch {
    /* ignore */
  }
}

function customLabels(
  engine: PrometheusEngine,
  obs: Obs,
  ctx: CustomLabelContext,
): Record<string, string> | undefined {
  const fn = engine.options.labels.custom;
  if (!fn || !obs.event) return undefined;
  try {
    return fn(obs.event, ctx);
  } catch {
    return undefined;
  }
}

function recordServerTiming(engine: PrometheusEngine, obs: Obs, route: string, extra?: Record<string, string>): void {
  const names = engine.options.collect.serverTimingNames;
  if (!engine.options.collect.serverTiming || names.length === 0 || !obs.event) return;
  const allow = new Set(names);
  const timings = obs.event.context.timing;
  if (!Array.isArray(timings)) return;
  for (const entry of timings) {
    if (!entry || typeof entry.name !== "string" || !allow.has(entry.name)) continue;
    const durMs = typeof entry.dur === "number" ? entry.dur : undefined;
    if (durMs == null || !Number.isFinite(durMs)) continue;
    engine.metrics.observeServerTiming({
      method: obs.method,
      route,
      name: entry.name,
      durationSeconds: durMs / 1000,
      extraLabels: extra,
    });
  }
}

function finalize(
  engine: PrometheusEngine,
  observations: WeakMap<object, Obs>,
  request: Request,
  response: Response,
): Response {
  const obs = observations.get(request);
  if (!obs || obs.finalized) return response;
  obs.finalized = true;
  observations.delete(request);

  const collect = engine.options.collect;
  if (collect.http) engine.metrics.incInflight(-1);

  const route = obs.route ?? `${obs.method} ${engine.options.labels.unmatchedRoute}`;
  const status = response.status;
  const durationSeconds = (performance.now() - obs.startMs) / 1000;
  const bodyMode = collect.durationMode === "body";

  try {
    const unhandled = obs.unhandled ?? false;
    const ctx: CustomLabelContext = {
      method: obs.method,
      route,
      status,
      durationSeconds,
      aborted: obs.aborted,
      unhandled,
    };
    const extra = customLabels(engine, obs, ctx);

    if (collect.http) {
      engine.metrics.observeRequest({
        method: obs.method,
        route,
        status,
        statusMode: engine.options.labels.status,
        durationSeconds: bodyMode ? undefined : durationSeconds,
        recordDuration: !bodyMode,
        aborted: obs.aborted,
        recordAbort: collect.aborts,
        extraLabels: extra,
      });
    } else if (obs.aborted && collect.aborts) {
      engine.metrics.incAborted();
    }

    if (collect.errors && isErrorStatus(status)) {
      engine.metrics.observeError({
        method: obs.method,
        route,
        status,
        statusMode: engine.options.labels.status,
        unhandled,
        extraLabels: extra,
      });
    }

    if (collect.requestSize && obs.requestBytes != null) {
      engine.metrics.observeRequestSize({
        method: obs.method,
        route,
        bytes: obs.requestBytes,
        extraLabels: extra,
      });
    }

    if (collect.responseSize) {
      const bytes = responseBodyBytes(response);
      if (bytes != null) {
        engine.metrics.observeResponseSize({
          method: obs.method,
          route,
          bytes,
          extraLabels: extra,
        });
      }
    }

    recordServerTiming(engine, obs, route, extra);

    if (bodyMode && collect.http && obs.event && !obs.durationRecorded) {
      const event = obs.event;
      const method = obs.method;
      const startMs = obs.startMs;
      const extraLabels = extra;
      onDispose(event, () => {
        if (obs.durationRecorded) return;
        obs.durationRecorded = true;
        try {
          engine.metrics.observeDuration({
            method,
            route,
            durationSeconds: (performance.now() - startMs) / 1000,
            extraLabels,
          });
        } catch {
          /* ignore */
        }
      });
    }
  } catch {
    /* never break the response */
  }
  return response;
}

function finalizeError(
  engine: PrometheusEngine,
  observations: WeakMap<object, Obs>,
  request: Request,
  error: unknown,
): void {
  const obs = observations.get(request);
  if (!obs || obs.finalized) return;
  obs.finalized = true;
  observations.delete(request);

  const collect = engine.options.collect;
  if (collect.http) engine.metrics.incInflight(-1);

  const route = obs.route ?? `${obs.method} ${engine.options.labels.unmatchedRoute}`;
  const status = errorStatus(error);
  const unhandled = readUnhandled(error);
  const durationSeconds = (performance.now() - obs.startMs) / 1000;

  try {
    const ctx: CustomLabelContext = {
      method: obs.method,
      route,
      status,
      durationSeconds,
      aborted: obs.aborted,
      unhandled,
    };
    const extra = customLabels(engine, obs, ctx);

    if (collect.http) {
      engine.metrics.observeRequest({
        method: obs.method,
        route,
        status,
        statusMode: engine.options.labels.status,
        durationSeconds,
        aborted: obs.aborted,
        recordAbort: collect.aborts,
        extraLabels: extra,
      });
    } else if (obs.aborted && collect.aborts) {
      engine.metrics.incAborted();
    }

    if (collect.errors) {
      engine.metrics.observeError({
        method: obs.method,
        route,
        status,
        statusMode: engine.options.labels.status,
        unhandled,
        extraLabels: extra,
      });
    }

    if (collect.requestSize && obs.requestBytes != null) {
      engine.metrics.observeRequestSize({
        method: obs.method,
        route,
        bytes: obs.requestBytes,
        extraLabels: extra,
      });
    }
  } catch {
    /* ignore */
  }
}
