import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createYouTubeLiveStatusReader,
  isYouTubeVideoId,
  YOUTUBE_GRACE_MS,
  YOUTUBE_LEAD_MS,
  YOUTUBE_LIVE_CACHE_TTL_MS,
  YOUTUBE_LIVE_PROVIDER_TIMEOUT_MS,
  type BroadcastEpisode,
} from "./youtube-live";

const VIDEO_ID = "dQw4w9WgXcQ";
const NOW = Date.parse("2026-12-20T18:00:00Z");
const config = () => ({ apiKey: "test-key" });

const liveEpisode = (overrides: Partial<BroadcastEpisode> = {}): BroadcastEpisode => ({
  youtubeBroadcastId: VIDEO_ID,
  state: "LIVE",
  scheduledStartAt: new Date(NOW - 10 * 60_000),
  ...overrides,
});

const videosResponse = (liveBroadcastContent: unknown, id = VIDEO_ID) =>
  new Response(
    JSON.stringify({ items: [{ id, snippet: { liveBroadcastContent } }] }),
    { status: 200 },
  );

const videosResponseWithStatus = (status: unknown) =>
  new Response(
    JSON.stringify({
      items: [{ id: VIDEO_ID, snippet: { liveBroadcastContent: "live" }, status }],
    }),
    { status: 200 },
  );

function reader(options: Parameters<typeof createYouTubeLiveStatusReader>[0] = {}) {
  return createYouTubeLiveStatusReader({
    getConfig: config,
    findEpisodes: vi.fn().mockResolvedValue([liveEpisode()]),
    now: () => NOW,
    ...options,
  });
}

describe("YouTube live status reader", () => {
  afterEach(() => vi.useRealTimers());

  it("does not call YouTube when no Episode is in the broadcast window", async () => {
    const fetchImpl = vi.fn();
    const findEpisodes = vi.fn().mockResolvedValue([]);
    await expect(reader({ fetchImpl, findEpisodes })()).resolves.toEqual({
      status: "offline",
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("does not call YouTube for an Episode without a broadcast id", async () => {
    const fetchImpl = vi.fn();
    const findEpisodes = vi
      .fn()
      .mockResolvedValue([liveEpisode({ youtubeBroadcastId: null })]);
    await expect(reader({ fetchImpl, findEpisodes })()).resolves.toEqual({
      status: "offline",
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("asks the database for LIVE or recently-starting SCHEDULED Episodes only", async () => {
    const findEpisodes = vi.fn().mockResolvedValue([]);
    await reader({ findEpisodes })();
    const { from, to } = findEpisodes.mock.calls[0][0] as { from: Date; to: Date };
    expect(from.getTime()).toBe(NOW - YOUTUBE_GRACE_MS);
    expect(to.getTime()).toBe(NOW + YOUTUBE_LEAD_MS);
    expect(YOUTUBE_LEAD_MS).toBe(15 * 60_000);
    expect(YOUTUBE_GRACE_MS).toBe(2 * 60 * 60_000);
  });

  it.each([
    ["live", { status: "live", videoId: VIDEO_ID }],
    ["upcoming", { status: "offline" }],
    ["none", { status: "offline" }],
  ] as const)("maps liveBroadcastContent=%s", async (content, expected) => {
    const fetchImpl = vi.fn().mockResolvedValue(videosResponse(content));
    await expect(reader({ fetchImpl })()).resolves.toEqual(expected);
  });

  it.each([
    ["embeddable is false", { embeddable: false }, { status: "offline" }],
    ["embeddable is true", { embeddable: true }, { status: "live", videoId: VIDEO_ID }],
    ["status has no embeddable flag", {}, { status: "live", videoId: VIDEO_ID }],
    ["status is absent", undefined, { status: "live", videoId: VIDEO_ID }],
    ["embeddable is not a boolean", { embeddable: "false" }, { status: "live", videoId: VIDEO_ID }],
  ] as const)("for a live video, when %s", async (_label, status, expected) => {
    const fetchImpl = vi.fn().mockResolvedValue(videosResponseWithStatus(status));
    await expect(reader({ fetchImpl })()).resolves.toEqual(expected);
  });

  it("does not treat a non-embeddable upcoming video as anything but offline", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          items: [
            { id: VIDEO_ID, snippet: { liveBroadcastContent: "upcoming" }, status: { embeddable: false } },
          ],
        }),
        { status: 200 },
      ),
    );
    await expect(reader({ fetchImpl })()).resolves.toEqual({ status: "offline" });
  });

  it("calls videos.list with the right parts and id, and keeps the key out of the URL", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(videosResponse("live"));
    await reader({ fetchImpl })();

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [input, init] = fetchImpl.mock.calls[0] as [URL, RequestInit];
    const url = new URL(String(input));
    expect(`${url.origin}${url.pathname}`).toBe(
      "https://www.googleapis.com/youtube/v3/videos",
    );
    expect(url.searchParams.get("part")).toBe("snippet,liveStreamingDetails,status");
    expect(url.searchParams.get("id")).toBe(VIDEO_ID);
    expect(url.searchParams.has("key")).toBe(false);
    expect(String(input)).not.toContain("test-key");
    expect((init.headers as Record<string, string>)["x-goog-api-key"]).toBe("test-key");
    expect(init.method).toBe("GET");
  });

  it("prefers the LIVE Episode, then the SCHEDULED one closest to now", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(videosResponse("live", "AAAAAAAAAAA"));
    const findEpisodes = vi.fn().mockResolvedValue([
      liveEpisode({ youtubeBroadcastId: "BBBBBBBBBBB", state: "SCHEDULED" }),
      liveEpisode({ youtubeBroadcastId: "AAAAAAAAAAA", state: "LIVE" }),
    ]);
    await reader({ fetchImpl, findEpisodes })();
    const url = new URL(String(fetchImpl.mock.calls[0][0]));
    expect(url.searchParams.get("id")).toBe("AAAAAAAAAAA");

    const scheduled = vi.fn().mockResolvedValue(videosResponse("upcoming", "CCCCCCCCCCC"));
    await reader({
      fetchImpl: scheduled,
      findEpisodes: vi.fn().mockResolvedValue([
        liveEpisode({
          youtubeBroadcastId: "DDDDDDDDDDD",
          state: "SCHEDULED",
          scheduledStartAt: new Date(NOW - 90 * 60_000),
        }),
        liveEpisode({
          youtubeBroadcastId: "CCCCCCCCCCC",
          state: "SCHEDULED",
          scheduledStartAt: new Date(NOW + 5 * 60_000),
        }),
      ]),
    })();
    expect(new URL(String(scheduled.mock.calls[0][0])).searchParams.get("id")).toBe(
      "CCCCCCCCCCC",
    );
  });

  it.each([
    ["a missing API key", () => ({}), vi.fn()],
    [
      "a non-OK response",
      config,
      vi.fn().mockResolvedValue(new Response("no", { status: 403 })),
    ],
    [
      "a malformed payload",
      config,
      vi.fn().mockResolvedValue(new Response("not json", { status: 200 })),
    ],
    [
      "a payload without items",
      config,
      vi.fn().mockResolvedValue(new Response("{}", { status: 200 })),
    ],
    [
      "an item without liveBroadcastContent",
      config,
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ items: [{ id: VIDEO_ID, snippet: {} }] }), {
          status: 200,
        }),
      ),
    ],
    [
      "a missing item",
      config,
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ items: [] }), { status: 200 }),
      ),
    ],
    [
      "an item for a different video",
      config,
      vi.fn().mockResolvedValue(videosResponse("live", "ZZZZZZZZZZZ")),
    ],
    [
      "a network failure carrying provider details",
      config,
      vi.fn().mockRejectedValue(new Error("secret provider details")),
    ],
  ])("returns a generic error for %s", async (_name, getConfig, fetchImpl) => {
    await expect(reader({ getConfig, fetchImpl })()).resolves.toEqual({
      status: "error",
    });
  });

  it("returns an error when the database lookup fails, without calling YouTube", async () => {
    const fetchImpl = vi.fn();
    const findEpisodes = vi.fn().mockRejectedValue(new Error("db down"));
    await expect(reader({ fetchImpl, findEpisodes })()).resolves.toEqual({
      status: "error",
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("never sends a malformed broadcast id to YouTube", async () => {
    const fetchImpl = vi.fn();
    const findEpisodes = vi
      .fn()
      .mockResolvedValue([liveEpisode({ youtubeBroadcastId: "x&key=other" })]);
    await expect(reader({ fetchImpl, findEpisodes })()).resolves.toEqual({
      status: "error",
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(isYouTubeVideoId(VIDEO_ID)).toBe(true);
    expect(isYouTubeVideoId("short")).toBe(false);
    expect(isYouTubeVideoId(undefined)).toBe(false);
  });

  it("coalesces concurrent reads and caches the result for thirty seconds", async () => {
    let resolveResponse!: (response: Response) => void;
    const fetchImpl = vi.fn(
      () => new Promise<Response>((resolve) => (resolveResponse = resolve)),
    );
    const findEpisodes = vi.fn().mockResolvedValue([liveEpisode()]);
    let now = NOW;
    const read = reader({ fetchImpl, findEpisodes, now: () => now });

    const first = read();
    const second = read();
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(1));
    resolveResponse(videosResponse("none"));
    await expect(Promise.all([first, second])).resolves.toEqual([
      { status: "offline" },
      { status: "offline" },
    ]);
    expect(findEpisodes).toHaveBeenCalledTimes(1);

    expect(YOUTUBE_LIVE_CACHE_TTL_MS).toBe(30_000);
    now += 29_999;
    await read();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(findEpisodes).toHaveBeenCalledTimes(1);

    now += 2;
    fetchImpl.mockResolvedValueOnce(videosResponse("live"));
    await expect(read()).resolves.toEqual({ status: "live", videoId: VIDEO_ID });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("caches the no-Episode result so the database is not hit on every poll", async () => {
    const findEpisodes = vi.fn().mockResolvedValue([]);
    const fetchImpl = vi.fn();
    const read = reader({ fetchImpl, findEpisodes });
    await read();
    await read();
    expect(findEpisodes).toHaveBeenCalledTimes(1);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("does not cache errors, so the next request recovers", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(new Response("no", { status: 500 }))
      .mockResolvedValueOnce(videosResponse("live"));
    const read = reader({ fetchImpl });
    await expect(read()).resolves.toEqual({ status: "error" });
    await expect(read()).resolves.toEqual({ status: "live", videoId: VIDEO_ID });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("bounds the provider call with a timeout, clears state and recovers", async () => {
    vi.useFakeTimers();
    const fetchImpl = vi.fn((_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(new DOMException("aborted", "AbortError")),
        );
      }),
    );
    const read = reader({ fetchImpl });

    const first = read();
    const concurrent = read();
    await vi.advanceTimersByTimeAsync(YOUTUBE_LIVE_PROVIDER_TIMEOUT_MS);
    await expect(Promise.all([first, concurrent])).resolves.toEqual([
      { status: "error" },
      { status: "error" },
    ]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    fetchImpl.mockImplementationOnce(() => Promise.resolve(videosResponse("live")));
    await expect(read()).resolves.toEqual({ status: "live", videoId: VIDEO_ID });
    expect(vi.getTimerCount()).toBe(0);
  });
});
