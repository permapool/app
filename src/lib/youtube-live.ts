import "server-only";

export type YouTubeLiveStatus =
  | { status: "live"; videoId: string }
  | { status: "offline" }
  | { status: "error" };

/** Minimal Episode projection the reader needs; nothing else leaves the database. */
export type BroadcastEpisode = {
  youtubeBroadcastId: string | null;
  state: "SCHEDULED" | "LIVE";
  scheduledStartAt: Date;
};

type YouTubeLiveReaderOptions = {
  fetchImpl?: typeof fetch;
  getConfig?: () => { apiKey?: string };
  findEpisodes?: (window: { from: Date; to: Date }) => Promise<BroadcastEpisode[]>;
  now?: () => number;
  cacheTtlMs?: number;
  providerTimeoutMs?: number;
};

const YOUTUBE_VIDEOS_URL = "https://www.googleapis.com/youtube/v3/videos";

/**
 * Quota math. YouTube Data API v3 `videos.list` costs 1 unit per call, and a
 * project gets 10,000 units a day by default.
 *
 * A warm runtime calls YouTube at most once per cache window, and only while an
 * Episode is LIVE or about to start (see the window below), so with a 30 s
 * cache one runtime spends at most 2 units a minute, 120 an hour, 2,880 over a
 * full 24 hours of continuous broadcasting. The Vercel CDN cache on
 * /api/live-status uses the same 30 s, so several runtimes in several regions
 * still stay far under 10,000 a day (even 3 concurrent runtimes is ~8,640).
 * With no Episode in the window YouTube is never called and costs 0 units.
 */
export const YOUTUBE_LIVE_CACHE_TTL_MS = 30_000;
export const YOUTUBE_LIVE_PROVIDER_TIMEOUT_MS = 5_000;

/** A SCHEDULED Episode counts from 15 minutes before its start until 2 hours after. */
export const YOUTUBE_LEAD_MS = 15 * 60_000;
export const YOUTUBE_GRACE_MS = 2 * 60 * 60_000;

// YouTube video ids are 11 characters of [A-Za-z0-9_-]. Anything else is never
// sent to YouTube or to the browser.
const VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;

export function isYouTubeVideoId(value: unknown): value is string {
  return typeof value === "string" && VIDEO_ID_PATTERN.test(value);
}

async function findEpisodesInDatabase({
  from,
  to,
}: {
  from: Date;
  to: Date;
}): Promise<BroadcastEpisode[]> {
  // Loaded lazily so deployments running the Livepeer provider never touch the
  // database client from this module.
  const { prisma } = await import("~/lib/prisma");
  const rows = await prisma.episode.findMany({
    where: {
      youtubeBroadcastId: { not: null },
      OR: [
        { state: "LIVE" },
        { state: "SCHEDULED", scheduledStartAt: { gte: from, lte: to } },
      ],
    },
    orderBy: { scheduledStartAt: "desc" },
    take: 10,
    select: { youtubeBroadcastId: true, state: true, scheduledStartAt: true },
  });
  return rows.flatMap((row) =>
    row.state === "LIVE" || row.state === "SCHEDULED"
      ? [{ ...row, state: row.state }]
      : [],
  );
}

/** LIVE Episodes win; otherwise the SCHEDULED one closest to now. */
function chooseEpisode(episodes: BroadcastEpisode[], nowMs: number) {
  const candidates = episodes.filter((episode) => episode.youtubeBroadcastId);
  const rank = (episode: BroadcastEpisode) => [
    episode.state === "LIVE" ? 0 : 1,
    Math.abs(episode.scheduledStartAt.getTime() - nowMs),
  ];
  return [...candidates].sort((a, b) => {
    const [aState, aDistance] = rank(a);
    const [bState, bDistance] = rank(b);
    return aState - bState || aDistance - bDistance;
  })[0];
}

export function createYouTubeLiveStatusReader({
  fetchImpl = fetch,
  getConfig = () => ({ apiKey: process.env.YOUTUBE_API_KEY }),
  findEpisodes = findEpisodesInDatabase,
  now = Date.now,
  cacheTtlMs = YOUTUBE_LIVE_CACHE_TTL_MS,
  providerTimeoutMs = YOUTUBE_LIVE_PROVIDER_TIMEOUT_MS,
}: YouTubeLiveReaderOptions = {}) {
  let cached: { expiresAt: number; result: YouTubeLiveStatus } | null = null;
  let inFlight: Promise<YouTubeLiveStatus> | null = null;

  const readVideo = async (videoId: string): Promise<YouTubeLiveStatus> => {
    const { apiKey } = getConfig();
    if (!apiKey) return { status: "error" };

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
    const nowMs = now();
    let episodes: BroadcastEpisode[];
    try {
      episodes = await findEpisodes({
        from: new Date(nowMs - YOUTUBE_GRACE_MS),
        to: new Date(nowMs + YOUTUBE_LEAD_MS),
      });
    } catch {
      return { status: "error" };
    }

    const episode = chooseEpisode(episodes, nowMs);
    if (!episode) return { status: "offline" };

    const videoId = episode.youtubeBroadcastId;
    if (!isYouTubeVideoId(videoId)) return { status: "error" };
    return readVideo(videoId);
  };

  return async function readYouTubeLiveStatus(): Promise<YouTubeLiveStatus> {
    const currentTime = now();
    if (cached && cached.expiresAt > currentTime) return cached.result;
    if (inFlight) return inFlight;

    inFlight = read().then((result) => {
      // Errors are not retained so the next request can recover immediately.
      // Successful results, including "no Episode, so offline", get the cache.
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
