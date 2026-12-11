import { getAppUrl } from "~/lib/data";

function withProtocol(host: string): string {
  return host.startsWith("http") ? host : `https://${host}`;
}

// Origin used for canonical, Open Graph, share and calendar URLs.
// NEXT_PUBLIC_URL is configured to the production domain for every Vercel
// environment, so Preview deployments would otherwise advertise (and share)
// production links to Episodes that do not exist there yet. Only Preview
// deployments are redirected to their own host; Production and local runs keep
// the configured domain.
export function siteOrigin(): string {
  if (process.env.VERCEL_ENV === "preview" && process.env.VERCEL_URL) {
    return withProtocol(process.env.VERCEL_URL);
  }
  const configured = getAppUrl();
  if (configured) return withProtocol(configured);
  if (process.env.VERCEL_URL) return withProtocol(process.env.VERCEL_URL);
  return "http://localhost:3000";
}

export function episodeCanonicalUrl(path: string): string {
  return new URL(path, siteOrigin()).toString();
}
