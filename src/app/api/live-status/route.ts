import { NextResponse } from "next/server";
import { fetchLiveStatus, LIVE_STATUS_CACHE_TTL_MS } from "~/lib/livepeer";
import {
  fetchYouTubeLiveStatus,
  YOUTUBE_LIVE_CACHE_TTL_MS,
} from "~/lib/youtube-live";

type LiveProvider = "youtube" | "livepeer";

// Livepeer stays the default so nothing changes until LIVE_PROVIDER=youtube is
// set. Any other value, including a typo, falls back to Livepeer.
function selectedProvider(): LiveProvider {
  return process.env.LIVE_PROVIDER === "youtube" ? "youtube" : "livepeer";
}

export async function GET() {
  const provider = selectedProvider();
  const youtubeResult = provider === "youtube" ? await fetchYouTubeLiveStatus() : null;
  const result = youtubeResult ?? (await fetchLiveStatus());
  const success = result.status !== "error";
  const cacheTtlMs =
    provider === "youtube" ? YOUTUBE_LIVE_CACHE_TTL_MS : LIVE_STATUS_CACHE_TTL_MS;

  // Only the status, the provider name and (for a live YouTube broadcast) the
  // public video id leave this route. Keys, tokens and provider errors do not.
  const body: { status: string; provider: LiveProvider; videoId?: string } = {
    status: result.status,
    provider,
  };
  if (youtubeResult?.status === "live") body.videoId = youtubeResult.videoId;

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
