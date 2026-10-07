import { H3, serve } from "h3";

const { prometheusPlugin } = await import("../dist/index.js");

const PORT = 3005;
const HOST = "127.0.0.1";
const BASE = `http://${HOST}:${PORT}`;

const app = new H3({
  plugins: [prometheusPlugin()],
});

app.use(async (event, next) => {
  if (event.url.pathname === "/api/slow") {
    await new Promise((r) => setTimeout(r, 120));
  }
  return next();
});

app.get("/", () => ({ ok: true, metrics: "/metrics" }));

app.get("/api/hello", () => ({ message: "hello", at: Date.now() }));

app.get("/api/slow", async () => {
  await new Promise((r) => setTimeout(r, 80));
  return { slow: true };
});

app.get("/api/error", () => {
  throw new Error("Boom from playground");
});

app.post("/api/echo", async (event) => {
  const body = await event.req.json().catch(() => ({}));
  return { echo: body };
});

app.get("/api/stream", () => {
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode("chunk-1\n"));
      controller.enqueue(new TextEncoder().encode("chunk-2\n"));
      controller.close();
    },
  });
  return new Response(stream, {
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
});

app.get("/api/users/:id", (event) => {
  return { id: event.context.params?.id, name: "Ada" };
});

serve(app, { port: PORT, hostname: HOST });
console.log(`Playground http://${HOST}:${PORT}`);
console.log(`Metrics    http://${HOST}:${PORT}/metrics`);

function startDemoTraffic() {
  if (process.env.H3_PROMETHEUS_TRAFFIC === "0") {
    console.log("Demo traffic disabled (H3_PROMETHEUS_TRAFFIC=0)");
    return;
  }

  const intervalMs = Number(process.env.H3_PROMETHEUS_TRAFFIC_MS) || 1500;
  let tick = 0;

  const fire = async () => {
    tick += 1;
    const jobs = [
      fetch(`${BASE}/`),
      fetch(`${BASE}/api/hello`),
      fetch(`${BASE}/api/users/${(tick % 5) + 1}`),
    ];
    if (tick % 3 === 0) jobs.push(fetch(`${BASE}/api/slow`));
    if (tick % 5 === 0) jobs.push(fetch(`${BASE}/api/error`));
    if (tick % 4 === 0) {
      jobs.push(
        fetch(`${BASE}/api/echo`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ tick, ok: true }),
        }),
      );
    }
    if (tick % 6 === 0) jobs.push(fetch(`${BASE}/api/stream`));

    await Promise.allSettled(
      jobs.map(async (p) => {
        const res = await p;
        await res.arrayBuffer().catch(() => {});
      }),
    );
  };

  setTimeout(() => {
    void fire();
    setInterval(() => {
      void fire();
    }, intervalMs);
    console.log(`Demo traffic every ${intervalMs}ms (set H3_PROMETHEUS_TRAFFIC=0 to stop)`);
  }, 400);
}

startDemoTraffic();
