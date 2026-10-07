interface DelayHistogram {
  enable: () => void;
  disable: () => void;
  percentile: (p: number) => number;
}

interface PerfHooksMod {
  monitorEventLoopDelay?: (opts: { resolution: number }) => DelayHistogram;
}

function loadPerfHooks(): PerfHooksMod | undefined {
  try {
    const proc = globalThis.process as
      | { getBuiltinModule?: (name: string) => unknown }
      | undefined;
    return proc?.getBuiltinModule?.("node:perf_hooks") as PerfHooksMod | undefined;
  } catch {
    return undefined;
  }
}

export class RuntimeSamplers {
  private delay?: DelayHistogram;
  private opts: { eventLoop: boolean; memory: boolean };

  constructor(opts: { eventLoop: boolean; memory: boolean }) {
    this.opts = opts;
    this.start();
  }

  private start(): void {
    if (!this.opts.eventLoop) return;
    const perf = loadPerfHooks();
    try {
      if (perf?.monitorEventLoopDelay) {
        this.delay = perf.monitorEventLoopDelay({ resolution: 20 });
        this.delay.enable();
      }
    } catch {
      /* optional */
    }
  }

  collect(): {
    heapUsed?: number;
    rss?: number;
    lagP99Seconds?: number;
  } {
    const out: {
      heapUsed?: number;
      rss?: number;
      lagP99Seconds?: number;
    } = {};

    const proc = globalThis.process as
      | { memoryUsage?: () => { rss: number; heapUsed: number } }
      | undefined;

    if (this.opts.memory && proc?.memoryUsage) {
      const mem = proc.memoryUsage();
      out.heapUsed = mem.heapUsed;
      out.rss = mem.rss;
    }

    if (this.delay) {
      out.lagP99Seconds = this.delay.percentile(99) / 1e9;
    }

    return out;
  }

  stop(): void {
    try {
      this.delay?.disable();
    } catch {
      /* ignore */
    }
  }
}
