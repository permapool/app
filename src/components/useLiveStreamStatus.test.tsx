// @vitest-environment jsdom

import { act, renderHook, waitFor } from "@testing-library/react";
import { StrictMode, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LIVE_STATUS_POLL_MS, useLiveStreamStatus } from "./useLiveStreamStatus";

let hidden = false;

describe("useLiveStreamStatus", () => {
  beforeEach(() => {
    hidden = false;
    Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it.each(["live", "offline"] as const)("moves from checking to %s", async (status) => {
    vi.mocked(fetch).mockResolvedValue(
      new Response(JSON.stringify({ status }), { status: 200 }),
    );
    const { result } = renderHook(() => useLiveStreamStatus());
    expect(result.current.status).toBe("checking");
    await waitFor(() => expect(result.current.status).toBe(status));
  });

  it.each(["offline", "live"] as const)(
    "automatically recovers from an initial error to %s after fifteen seconds",
    async (recoveredStatus) => {
      vi.useFakeTimers();
      vi.mocked(fetch)
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ status: "error" }), { status: 503 }),
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ status: recoveredStatus }), { status: 200 }),
        );
      const { result } = renderHook(() => useLiveStreamStatus());
      await act(async () => Promise.resolve());
      expect(result.current.status).toBe("error");

      await act(async () => vi.advanceTimersByTimeAsync(LIVE_STATUS_POLL_MS - 1));
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(result.current.status).toBe("error");

      await act(async () => vi.advanceTimersByTimeAsync(1));
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(result.current.status).toBe(recoveredStatus);
    },
  );

  it("does not overlap automatic retries after an initial error", async () => {
    vi.useFakeTimers();
    let resolveSecond!: (response: Response) => void;
    vi.mocked(fetch)
      .mockResolvedValueOnce(new Response(JSON.stringify({ status: "error" }), { status: 503 }))
      .mockImplementationOnce(
        () => new Promise<Response>((resolve) => (resolveSecond = resolve)),
      );
    const { result } = renderHook(() => useLiveStreamStatus());
    await act(async () => Promise.resolve());
    expect(result.current.status).toBe("error");

    await act(async () => vi.advanceTimersByTimeAsync(LIVE_STATUS_POLL_MS));
    expect(fetch).toHaveBeenCalledTimes(2);
    await act(async () => vi.advanceTimersByTimeAsync(LIVE_STATUS_POLL_MS * 2));
    expect(fetch).toHaveBeenCalledTimes(2);

    resolveSecond(new Response(JSON.stringify({ status: "offline" }), { status: 200 }));
    await act(async () => Promise.resolve());
    expect(result.current.status).toBe("offline");
  });

  it("retains the last known state after a transient error", async () => {
    vi.useFakeTimers();
    vi.mocked(fetch)
      .mockResolvedValueOnce(new Response(JSON.stringify({ status: "live" }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ status: "error" }), { status: 503 }));
    const { result } = renderHook(() => useLiveStreamStatus());
    await act(async () => Promise.resolve());
    expect(result.current.status).toBe("live");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LIVE_STATUS_POLL_MS);
    });
    expect(result.current.status).toBe("live");
    expect(result.current.isStale).toBe(true);
  });

  it("does not overlap requests and polls every fifteen seconds", async () => {
    vi.useFakeTimers();
    let resolveFirst!: (response: Response) => void;
    vi.mocked(fetch).mockImplementationOnce(
      () => new Promise<Response>((resolve) => (resolveFirst = resolve)),
    );
    renderHook(() => useLiveStreamStatus());
    await act(async () => vi.advanceTimersByTimeAsync(LIVE_STATUS_POLL_MS * 2));
    expect(fetch).toHaveBeenCalledTimes(1);
    resolveFirst(new Response(JSON.stringify({ status: "offline" }), { status: 200 }));
    await act(async () => Promise.resolve());
    vi.mocked(fetch).mockResolvedValue(
      new Response(JSON.stringify({ status: "offline" }), { status: 200 }),
    );
    await act(async () => vi.advanceTimersByTimeAsync(LIVE_STATUS_POLL_MS - 1));
    expect(fetch).toHaveBeenCalledTimes(1);
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("pauses initial-error retries while hidden and starts one request when visible", async () => {
    vi.useFakeTimers();
    vi.mocked(fetch)
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ status: "error" }), { status: 503 }),
      )
      .mockResolvedValue(
        new Response(JSON.stringify({ status: "offline" }), { status: 200 }),
      );
    const { result } = renderHook(() => useLiveStreamStatus());
    await act(async () => Promise.resolve());
    expect(result.current.status).toBe("error");
    hidden = true;
    act(() => document.dispatchEvent(new Event("visibilitychange")));
    await act(async () => vi.advanceTimersByTimeAsync(LIVE_STATUS_POLL_MS * 2));
    expect(fetch).toHaveBeenCalledTimes(1);
    hidden = false;
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await Promise.resolve();
    });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(result.current.status).toBe("offline");
    expect(vi.getTimerCount()).toBe(1);
  });

  it("passes an AbortSignal, aborts on unmount, and ignores late completion", async () => {
    let resolveRequest!: (response: Response) => void;
    vi.mocked(fetch).mockImplementationOnce(
      () => new Promise<Response>((resolve) => (resolveRequest = resolve)),
    );
    const { result, unmount } = renderHook(() => useLiveStreamStatus());
    const signal = vi.mocked(fetch).mock.calls[0][1]?.signal;
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(signal?.aborted).toBe(false);

    unmount();
    expect(signal?.aborted).toBe(true);
    resolveRequest(new Response(JSON.stringify({ status: "live" }), { status: 200 }));
    await act(async () => Promise.resolve());
    expect(result.current.status).toBe("checking");
  });

  it("leaves one poll schedule and listener under Strict Mode", async () => {
    vi.useFakeTimers();
    const addListener = vi.spyOn(document, "addEventListener");
    const removeListener = vi.spyOn(document, "removeEventListener");
    vi.mocked(fetch).mockResolvedValue(
      new Response(JSON.stringify({ status: "offline" }), { status: 200 }),
    );
    const wrapper = ({ children }: { children: ReactNode }) => (
      <StrictMode>{children}</StrictMode>
    );
    const { unmount } = renderHook(() => useLiveStreamStatus(), { wrapper });
    await act(async () => Promise.resolve());

    expect(vi.getTimerCount()).toBe(1);
    const visibilityAdds = addListener.mock.calls.filter(
      ([type]) => type === "visibilitychange",
    ).length;
    const visibilityRemovals = removeListener.mock.calls.filter(
      ([type]) => type === "visibilitychange",
    ).length;
    expect(visibilityAdds - visibilityRemovals).toBe(1);

    unmount();
    expect(vi.getTimerCount()).toBe(0);
    expect(
      removeListener.mock.calls.filter(([type]) => type === "visibilitychange"),
    ).toHaveLength(visibilityAdds);
  });
  it("defaults to the livepeer provider without a video id", async () => {
    vi.mocked(fetch).mockResolvedValue(
      new Response(JSON.stringify({ status: "live" }), { status: 200 }),
    );
    const { result } = renderHook(() => useLiveStreamStatus());
    await waitFor(() => expect(result.current.status).toBe("live"));
    expect(result.current.provider).toBe("livepeer");
    expect(result.current.videoId).toBeUndefined();
  });

  it("exposes the YouTube provider and video id while live", async () => {
    vi.mocked(fetch).mockResolvedValue(
      new Response(
        JSON.stringify({ status: "live", provider: "youtube", videoId: "dQw4w9WgXcQ" }),
        { status: 200 },
      ),
    );
    const { result } = renderHook(() => useLiveStreamStatus());
    await waitFor(() => expect(result.current.status).toBe("live"));
    expect(result.current.provider).toBe("youtube");
    expect(result.current.videoId).toBe("dQw4w9WgXcQ");
  });

  it.each([
    ["a malformed id", { status: "live", provider: "youtube", videoId: "x&y=1" }],
    ["a non-string id", { status: "live", provider: "youtube", videoId: 12345678901 }],
    ["an id on a Livepeer payload", { status: "live", provider: "livepeer", videoId: "dQw4w9WgXcQ" }],
    ["an id while offline", { status: "offline", provider: "youtube", videoId: "dQw4w9WgXcQ" }],
  ])("drops %s", async (_name, payload) => {
    vi.mocked(fetch).mockResolvedValue(
      new Response(JSON.stringify(payload), { status: 200 }),
    );
    const { result } = renderHook(() => useLiveStreamStatus());
    await waitFor(() => expect(result.current.status).not.toBe("checking"));
    expect(result.current.videoId).toBeUndefined();
  });
});
