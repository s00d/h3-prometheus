import { tracingPlugin } from "h3/tracing";
import type { H3 } from "h3";
import type { PrometheusEngine } from "./engine.js";

type TraceContext = {
  type?: "middleware" | "route";
  __h3PrometheusStart?: number;
};

/**
 * Enable h3/tracing wraps and record `h3_handler_duration_seconds`.
 * No-op when `diagnostics_channel.tracingChannel` is unavailable.
 */
export function installTracingMetrics(app: H3, engine: PrometheusEngine): void {
  try {
    tracingPlugin()(app);
  } catch {
    /* tracing plugin optional */
  }

  const diagnostics = globalThis.process?.getBuiltinModule?.("diagnostics_channel") as
    | {
        tracingChannel?: (name: string) => {
          subscribe: (subs: {
            start?: (message: TraceContext) => void;
            asyncEnd?: (message: TraceContext) => void;
            end?: (message: TraceContext) => void;
          }) => void;
        };
      }
    | undefined;

  const tracingChannel = diagnostics?.tracingChannel;
  if (!tracingChannel) return;

  try {
    const channel = tracingChannel("h3.request");
    channel.subscribe({
      start(message) {
        message.__h3PrometheusStart = performance.now();
      },
      asyncEnd(message) {
        record(engine, message);
      },
      end(message) {
        // sync handlers may only emit end
        if (message.__h3PrometheusStart != null) record(engine, message);
      },
    });
  } catch {
    /* ignore */
  }
}

function record(engine: PrometheusEngine, message: TraceContext): void {
  const start = message.__h3PrometheusStart;
  if (start == null) return;
  message.__h3PrometheusStart = undefined;
  const type = message.type === "middleware" || message.type === "route" ? message.type : undefined;
  if (!type) return;
  try {
    engine.metrics.observeHandlerDuration({
      type,
      durationSeconds: (performance.now() - start) / 1000,
    });
  } catch {
    /* ignore */
  }
}
