import { afterEach, describe, expect, it } from "vitest";
import { H3, HTTPError, setServerTiming } from "h3";
import {
  DEFAULT_LATENCY_BUCKETS,
  MetricsRegistry,
  prometheusPlugin,
  toPrometheusText,
} from "../src/index.ts";

async function scrape(app: H3): Promise<string> {
  await new Promise((r) => setTimeout(r, 20));
  const res = await app.request("/metrics");
  expect(res.status).toBe(200);
  return res.text();
}

describe("MetricsRegistry", () => {
  it("records HTTP RED metrics in seconds", () => {
    const reg = new MetricsRegistry([...DEFAULT_LATENCY_BUCKETS]);
    reg.observeRequest({
      method: "GET",
      route: "GET /api/hello",
      status: 200,
      durationSeconds: 0.012,
    });
    reg.observeRequest({
      method: "GET",
      route: "GET /api/hello",
      status: 500,
      durationSeconds: 0.05,
      aborted: true,
    });

    const text = toPrometheusText(reg.snapshot());
    expect(text).toContain("# TYPE http_requests_total counter");
    expect(text).toContain("# TYPE http_request_duration_seconds histogram");
    expect(text).toContain("http_request_duration_seconds_bucket");
    expect(text).toContain('le="+Inf"');
    expect(text).toContain("http_aborts_total");
    expect(text).not.toContain("http_request_duration_ms");
  });

  it("records errors, sizes, and websocket series", () => {
    const reg = new MetricsRegistry({
      durationBuckets: [...DEFAULT_LATENCY_BUCKETS],
      sizeBuckets: [100, 1000],
    });
    reg.observeError({
      method: "GET",
      route: "GET /x",
      status: 500,
      unhandled: true,
    });
    reg.observeRequestSize({ method: "POST", route: "POST /x", bytes: 50 });
    reg.observeResponseSize({ method: "POST", route: "POST /x", bytes: 200 });
    reg.wsConnected("GET /ws");
    reg.wsMessage("in", "GET /ws");
    reg.wsDisconnected("GET /ws");

    const text = toPrometheusText(reg.snapshot());
    expect(text).toContain("http_errors_total");
    expect(text).toContain('unhandled="true"');
    expect(text).toContain("http_request_size_bytes");
    expect(text).toContain("http_response_size_bytes");
    expect(text).toContain("websocket_connections_open");
    expect(text).toContain("websocket_messages_total");
  });
});

describe("prometheusPlugin", () => {
  const prev = { ...process.env };

  afterEach(() => {
    process.env.NODE_ENV = prev.NODE_ENV;
    if (prev.H3_PROMETHEUS_TOKEN === undefined) delete process.env.H3_PROMETHEUS_TOKEN;
    else process.env.H3_PROMETHEUS_TOKEN = prev.H3_PROMETHEUS_TOKEN;
  });

  it("observes requests and serves /metrics", async () => {
    process.env.NODE_ENV = "development";
    delete process.env.H3_PROMETHEUS_TOKEN;

    const app = new H3({
      plugins: [prometheusPlugin()],
    });
    app.get("/ping", () => "ok");

    await app.request("/ping");
    const body = await scrape(app);
    expect(body).toContain("http_requests_total");
    expect(body).toContain('route="GET /ping"');
    expect(body).toContain("process_heap_bytes");
  });

  it("uses unmatchedRoute label instead of raw pathname", async () => {
    process.env.NODE_ENV = "development";
    delete process.env.H3_PROMETHEUS_TOKEN;

    const app = new H3({
      plugins: [prometheusPlugin()],
    });
    app.get("/exists", () => "ok");

    await app.request("/no-such-route-abc123");
    const body = await scrape(app);
    expect(body).toContain('route="GET __unmatched__"');
    expect(body).not.toContain("no-such-route-abc123");
  });

  it("records http_errors_total for error responses", async () => {
    process.env.NODE_ENV = "development";
    delete process.env.H3_PROMETHEUS_TOKEN;

    const app = new H3({
      plugins: [prometheusPlugin()],
      silent: true,
    });
    app.get("/boom", () => {
      throw HTTPError.status(500, "fail");
    });
    app.get("/unhandled", () => {
      throw new Error("surprise");
    });

    await app.request("/boom");
    await app.request("/unhandled");
    const body = await scrape(app);
    expect(body).toContain("http_errors_total");
    expect(body).toContain('route="GET /boom"');
    expect(body).toContain('unhandled="false"');
    expect(body).toContain('route="GET /unhandled"');
    expect(body).toContain('unhandled="true"');
  });

  it("records request size from Content-Length", async () => {
    process.env.NODE_ENV = "development";
    delete process.env.H3_PROMETHEUS_TOKEN;

    const app = new H3({
      plugins: [prometheusPlugin()],
    });
    app.post("/echo", () => "ok");

    await app.request("/echo", {
      method: "POST",
      headers: { "content-length": "12", "content-type": "text/plain" },
      body: "hello world!",
    });
    const body = await scrape(app);
    expect(body).toContain("http_request_size_bytes");
    expect(body).toContain('route="POST /echo"');
  });

  it("records allowlisted server-timing when enabled", async () => {
    process.env.NODE_ENV = "development";
    delete process.env.H3_PROMETHEUS_TOKEN;

    const app = new H3({
      plugins: [
        prometheusPlugin({
          collect: { serverTiming: true, serverTimingNames: ["db"] },
        }),
      ],
    });
    app.get("/timed", (event) => {
      setServerTiming(event, "db", { dur: 12 });
      setServerTiming(event, "secret", { dur: 99 });
      return "ok";
    });

    await app.request("/timed");
    const body = await scrape(app);
    expect(body).toContain("http_server_timing_seconds");
    expect(body).toContain('name="db"');
    expect(body).not.toContain('name="secret"');
  });

  it("omits optional series when collect flags are off", async () => {
    process.env.NODE_ENV = "development";
    delete process.env.H3_PROMETHEUS_TOKEN;

    const app = new H3({
      plugins: [
        prometheusPlugin({
          collect: {
            errors: false,
            requestSize: false,
            responseSize: false,
            serverTiming: false,
            runtime: { eventLoop: false, memory: false },
          },
        }),
      ],
    });
    app.get("/ping", () => "ok");
    app.get("/boom", () => {
      throw HTTPError.status(500, "fail");
    });

    await app.request("/ping");
    await app.request("/boom");
    const body = await scrape(app);
    expect(body).toContain("http_requests_total");
    expect(body).not.toContain("http_errors_total");
    expect(body).not.toContain("http_request_size_bytes");
    expect(body).not.toContain("http_server_timing_seconds");
    expect(body).not.toContain("process_heap_bytes");
  });

  it("supports status class labels", async () => {
    process.env.NODE_ENV = "development";
    delete process.env.H3_PROMETHEUS_TOKEN;

    const app = new H3({
      plugins: [prometheusPlugin({ labels: { status: "class" } })],
    });
    app.get("/ping", () => "ok");

    await app.request("/ping");
    const body = await scrape(app);
    expect(body).toContain('status="2xx"');
    expect(body).not.toContain('status="200"');
  });

  it("fail-closes scrape in production without token", async () => {
    process.env.NODE_ENV = "production";
    delete process.env.H3_PROMETHEUS_TOKEN;

    const app = new H3({
      plugins: [prometheusPlugin()],
    });

    expect((await app.request("/metrics")).status).toBe(401);
  });

  it("allows scrape with H3_PROMETHEUS_TOKEN", async () => {
    process.env.NODE_ENV = "production";
    process.env.H3_PROMETHEUS_TOKEN = "secret";

    const app = new H3({
      plugins: [prometheusPlugin()],
    });

    expect((await app.request("/metrics")).status).toBe(401);
    const ok = await app.request("/metrics", {
      headers: { authorization: "Bearer secret" },
    });
    expect(ok.status).toBe(200);
    expect(await ok.text()).toContain("# TYPE");
  });
});
