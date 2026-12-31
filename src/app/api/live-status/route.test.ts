import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const livepeerMock = vi.hoisted(() => ({
  fetchLiveStatus: vi.fn(),
}));
const youtubeMock = vi.hoisted(() => ({
  fetchYouTubeLiveStatus: vi.fn(),
}));

vi.mock("~/lib/livepeer", () => ({
  fetchLiveStatus: livepeerMock.fetchLiveStatus,
  LIVE_STATUS_CACHE_TTL_MS: 5_000,
}));
vi.mock("~/lib/youtube-live", () => ({
  fetchYouTubeLiveStatus: youtubeMock.fetchYouTubeLiveStatus,
  YOUTUBE_LIVE_CACHE_TTL_MS: 30_000,
}));

import { GET } from "./route";

describe("GET /api/live-status", () => {
  beforeEach(() => {
    livepeerMock.fetchLiveStatus.mockReset();
    youtubeMock.fetchYouTubeLiveStatus.mockReset();
  });
  afterEach(() => vi.unstubAllEnvs());

  describe("no provider configured (default: Livepeer has shut down)", () => {
    it.each([undefined, "", "typo", "YOUTUBE", "Livepeer"])(
      "reports offline without calling any provider when LIVE_PROVIDER is %j",
      async (value) => {
        if (value !== undefined) vi.stubEnv("LIVE_PROVIDER", value);
        const response = await GET();
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ status: "offline", provider: "none" });
        expect(response.headers.get("vercel-cdn-cache-control")).toBe("public, max-age=30");
        expect(livepeerMock.fetchLiveStatus).not.toHaveBeenCalled();
        expect(youtubeMock.fetchYouTubeLiveStatus).not.toHaveBeenCalled();
      },
    );

    it("reports offline for LIVE_PROVIDER=none", async () => {
      vi.stubEnv("LIVE_PROVIDER", "none");
      const response = await GET();
      expect(await response.json()).toEqual({ status: "offline", provider: "none" });
    });
  });

  describe("livepeer provider (explicit, legacy)", () => {
    beforeEach(() => vi.stubEnv("LIVE_PROVIDER", "livepeer"));

    it.each(["live", "offline"] as const)("returns only the stable %s status", async (status) => {
      livepeerMock.fetchLiveStatus.mockResolvedValue({ status });
      const response = await GET();
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ status, provider: "livepeer" });
      expect(response.headers.get("cache-control")).toBe(
        "public, max-age=0, must-revalidate",
      );
      expect(response.headers.get("vercel-cdn-cache-control")).toBe(
        "public, max-age=5",
      );
      expect(youtubeMock.fetchYouTubeLiveStatus).not.toHaveBeenCalled();
    });

    it("sanitizes provider failures", async () => {
      livepeerMock.fetchLiveStatus.mockResolvedValue({ status: "error" });
      const response = await GET();
      expect(response.status).toBe(503);
      const body = await response.json();
      expect(body).toEqual({ status: "error", provider: "livepeer" });
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(response.headers.has("vercel-cdn-cache-control")).toBe(false);
      expect(JSON.stringify(body)).not.toMatch(
        /timeout|stream|playback|token|credential/i,
      );
    });
  });

  describe("youtube provider", () => {
    beforeEach(() => vi.stubEnv("LIVE_PROVIDER", "youtube"));

    it("returns the video id and a thirty second CDN cache while live", async () => {
      youtubeMock.fetchYouTubeLiveStatus.mockResolvedValue({
        status: "live",
        videoId: "dQw4w9WgXcQ",
      });
      const response = await GET();
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        status: "live",
        provider: "youtube",
        videoId: "dQw4w9WgXcQ",
      });
      expect(response.headers.get("cache-control")).toBe(
        "public, max-age=0, must-revalidate",
      );
      expect(response.headers.get("vercel-cdn-cache-control")).toBe(
        "public, max-age=30",
      );
      expect(livepeerMock.fetchLiveStatus).not.toHaveBeenCalled();
    });

    it("returns no video id while offline", async () => {
      youtubeMock.fetchYouTubeLiveStatus.mockResolvedValue({ status: "offline" });
      const response = await GET();
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ status: "offline", provider: "youtube" });
      expect(response.headers.get("vercel-cdn-cache-control")).toBe(
        "public, max-age=30",
      );
    });

    it("sanitizes failures and never returns keys or tokens", async () => {
      youtubeMock.fetchYouTubeLiveStatus.mockResolvedValue({
        status: "error",
        apiKey: "secret-key",
        detail: "quota exceeded",
      });
      const response = await GET();
      expect(response.status).toBe(503);
      const body = await response.json();
      expect(body).toEqual({ status: "error", provider: "youtube" });
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(response.headers.has("vercel-cdn-cache-control")).toBe(false);
      expect(JSON.stringify(body)).not.toMatch(/secret|quota|key|token/i);
    });

    it("does not leak extra fields from a live result", async () => {
      youtubeMock.fetchYouTubeLiveStatus.mockResolvedValue({
        status: "live",
        videoId: "dQw4w9WgXcQ",
        apiKey: "secret-key",
      });
      const body = await (await GET()).json();
      expect(Object.keys(body).sort()).toEqual(["provider", "status", "videoId"]);
    });
  });
});
