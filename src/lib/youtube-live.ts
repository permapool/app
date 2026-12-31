import "server-only";

export type YouTubeLiveStatus =
  | { status: "live"; videoId: string }
  | { status: "offline" }
  | { status: "error" };

type YouTubeLiveReaderOptions = {
  fetchImpl?: typeof fetch;
  getConfig?: () => { apiKey?: string; videoId?: string };
  now?: () => number;
  cacheTtlMs?: number;
  providerTimeoutMs?: number;
};

const YOUTUBE_VIDEOS_URL = "https://www.googleapis.com/youtube/v3/videos";

/**
 * Quota math. YouTube Data API v3 `videos.list` costs 1 unit per call, and a
 * project gets 10,000 units a day by default.
 *
 * A warm runtime calls YouTube at most once per cache window, so with a 30 s
 * cache one runtime spends at most 2 units a minute, 120 an hour, 2,880 over a
 * full 24 hours. The Vercel CDN cache on /api/live-status uses the same 30 s,
 * so several runtimes in several regions still stay far under 10,000 a day
 * (even 3 concurrent runtimes is ~8,640). With no YOUTUBE_LIVE_VIDEO_ID set,
 * YouTube is never called and costs 0 units.
 *
 * Hotfix source of truth: the broadcast is the video id in the server-only env
 * var YOUTUBE_LIVE_VIDEO_ID, because the Episode model is not on main yet.
 * Changing it needs a redeploy. The Episode-based lookup (COB-81 on staging)
 * replaces this once the Episode migration ships.
 */
export const YOUTUBE_LIVE_CACHE_TTL_MS = 30_000;
export const YOUTUBE_LIVE_PROVIDER_TIMEOUT_MS = 5_000;

// YouTube video ids are 11 characters of [A-Za-z0-9_-]. Anything else is never
// sent to YouTube or to the browser.
const VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;

export function isYouTubeVideoId(value: unknown): value is string {
  return typeof value === "string" && VIDEO_ID_PATTERN.test(value);
}

export function createYouTubeLiveStatusReader({
  fetchImpl = fetch,
  getConfig = () => ({
    apiKey: process.env.YOUTUBE_API_KEY,
    videoId: process.env.YOUTUBE_LIVE_VIDEO_ID,
  }),
  now = Date.now,
  cacheTtlMs = YOUTUBE_LIVE_CACHE_TTL_MS,
  providerTimeoutMs = YOUTUBE_LIVE_PROVIDER_TIMEOUT_MS,
}: YouTubeLiveReaderOptions = {}) {
  let cached: { expiresAt: number; result: YouTubeLiveStatus } | null = null;
  let inFlight: Promise<YouTubeLiveStatus> | null = null;

  const readVideo = async (
    videoId: string,
    apiKey: string,
  ): Promise<YouTubeLiveStatus> => {
    const url = new URL(YOUTUBE_VIDEOS_URL);
    url.searchParams.set("part", "snippet,liveStreamingDetails,status");
    url.searchParams.set("id", videoId);

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), providerTimeoutMs);

    try {
      const response = await fetchImpl(url, {
        method: "GET",
        // The key travels in a header so it never appears in a URL or a log line.
        headers: { "x-goog-api-key": apiKey, Accept: "application/json" },
        cache: "no-store",
        signal: controller.signal,
      });
      if (!response.ok) return { status: "error" };

      const payload: unknown = await response.json();
      const items = (payload as { items?: unknown } | null)?.items;
      if (!Array.isArray(items)) return { status: "error" };

      const item = items.find(
        (candidate): candidate is { id: unknown; snippet?: unknown; status?: unknown } =>
          Boolean(candidate) &&
          typeof candidate === "object" &&
          (candidate as { id?: unknown }).id === videoId,
      );
      if (!item) return { status: "error" };

      const content = (item.snippet as { liveBroadcastContent?: unknown } | undefined)
        ?.liveBroadcastContent;
      if (typeof content !== "string") return { status: "error" };

      if (content !== "live") return { status: "offline" };

      // A live video whose owner disabled embedding cannot play in our iframe,
      // so report it as offline and let the Television show Pipes instead of a
      // failed embed. Only an explicit `false` counts; a missing flag does not.
      const embeddable = (item.status as { embeddable?: unknown } | undefined)?.embeddable;
      if (embeddable === false) return { status: "offline" };

      return { status: "live", videoId };
    } catch {
      return { status: "error" };
    } finally {
      clearTimeout(timeout);
    }
  };

  const read = async (): Promise<YouTubeLiveStatus> => {
    const { apiKey, videoId } = getConfig();
    // No broadcast configured means nothing to show, and nothing to pay for.
    if (!videoId?.trim()) return { status: "offline" };
    const id = videoId.trim();
    if (!isYouTubeVideoId(id)) return { status: "error" };
    if (!apiKey) return { status: "error" };
    return readVideo(id, apiKey);
  };

  return async function readYouTubeLiveStatus(): Promise<YouTubeLiveStatus> {
    const currentTime = now();
    if (cached && cached.expiresAt > currentTime) return cached.result;
    if (inFlight) return inFlight;

    inFlight = read().then((result) => {
      // Errors are not retained so the next request can recover immediately.
      // Successful results, including "no broadcast configured, so offline", get the cache.
      cached =
        result.status === "error" ? null : { expiresAt: now() + cacheTtlMs, result };
      return result;
    });

    try {
      return await inFlight;
    } finally {
      inFlight = null;
    }
  };
}

export const fetchYouTubeLiveStatus = createYouTubeLiveStatusReader();
