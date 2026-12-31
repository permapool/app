import { NextResponse } from "next/server";
import { fetchLiveStatus, LIVE_STATUS_CACHE_TTL_MS } from "~/lib/livepeer";
import {
  fetchYouTubeLiveStatus,
  YOUTUBE_LIVE_CACHE_TTL_MS,
} from "~/lib/youtube-live";

type LiveProvider = "youtube" | "livepeer" | "none";

// Livepeer Studio has shut down (its API answers 410 Gone), so it is no longer
// the default: an unset or unrecognised LIVE_PROVIDER reports offline (Pipes)
// instead of an error. The Livepeer code stays selectable with
// LIVE_PROVIDER=livepeer until it is removed in a follow-up.
function selectedProvider(): LiveProvider {
  const value = process.env.LIVE_PROVIDER;
  return value === "youtube" || value === "livepeer" ? value : "none";
}

type ProviderResult = { status: string; videoId?: string };

async function readStatus(provider: LiveProvider): Promise<ProviderResult> {
  if (provider === "youtube") return fetchYouTubeLiveStatus();
  if (provider === "livepeer") return fetchLiveStatus();
  return { status: "offline" };
}

export async function GET() {
  const provider = selectedProvider();
  const result = await readStatus(provider);
  const success = result.status !== "error";
  const cacheTtlMs =
    provider === "livepeer" ? LIVE_STATUS_CACHE_TTL_MS : YOUTUBE_LIVE_CACHE_TTL_MS;

  // Only the status, the provider name and (for a live YouTube broadcast) the
  // public video id leave this route. Keys, tokens and provider errors do not.
  const body: { status: string; provider: LiveProvider; videoId?: string } = {
    status: result.status,
    provider,
  };
  if (provider === "youtube" && result.status === "live" && result.videoId) {
    body.videoId = result.videoId;
  }

  return NextResponse.json(body, {
    status: success ? 200 : 503,
    headers: success
      ? {
          // Vercel may cache this generic result regionally. Application code
          // guarantees coalescing only inside one warm runtime, not globally.
          "Cache-Control": "public, max-age=0, must-revalidate",
          "Vercel-CDN-Cache-Control": `public, max-age=${cacheTtlMs / 1_000}`,
        }
      : { "Cache-Control": "private, no-store" },
  });
}
