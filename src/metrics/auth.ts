import type { H3Event } from "h3";

function isProd(): boolean {
  return globalThis.process?.env?.NODE_ENV === "production";
}

function metricsToken(): string | undefined {
  const t = globalThis.process?.env?.H3_PROMETHEUS_TOKEN;
  return t && t.length > 0 ? t : undefined;
}

/** Scrape auth: custom authorize, or bearer/query token, else allow only outside production. */
export async function authorizeMetricsScrape(
  event: H3Event,
  authorize?: (event: H3Event) => boolean | Promise<boolean>,
): Promise<boolean> {
  if (authorize) {
    try {
      return await authorize(event);
    } catch {
      return false;
    }
  }

  const token = metricsToken();
  if (token) {
    const header = event.req.headers.get("authorization") ?? "";
    if (header === `Bearer ${token}`) return true;
    if (event.url.searchParams.get("token") === token) return true;
    return false;
  }

  return !isProd();
}
