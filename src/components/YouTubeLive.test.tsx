// @vitest-environment jsdom

import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import YouTubeLive, {
  buildEmbedUrl,
  YOUTUBE_EMBED_ORIGIN,
  YOUTUBE_READY_TIMEOUT_MS,
} from "./YouTubeLive";

const VIDEO_ID = "dQw4w9WgXcQ";

function frame() {
  return screen.getByTitle("Live broadcast") as HTMLIFrameElement;
}

/** Replaces the iframe's window with a spy and returns it. */
function spyOnFrameWindow(iframe: HTMLIFrameElement) {
  const postMessage = vi.fn();
  const fakeWindow = { postMessage } as unknown as Window;
  Object.defineProperty(iframe, "contentWindow", { configurable: true, get: () => fakeWindow });
  return { postMessage, fakeWindow };
}

function playerEvent(source: Window, event: string, origin = YOUTUBE_EMBED_ORIGIN) {
  act(() => {
    window.dispatchEvent(
      new MessageEvent("message", {
        data: JSON.stringify({ event }),
        origin,
        source,
      }),
    );
  });
}

function commands(postMessage: ReturnType<typeof vi.fn>) {
  return postMessage.mock.calls
    .map(([message]) => JSON.parse(message as string) as { event: string; func?: string })
    .filter((message) => message.event === "command")
    .map((message) => message.func);
}

describe("YouTubeLive", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("embeds the privacy-enhanced player with autoplay, muted, no controls", () => {
    render(<YouTubeLive videoId={VIDEO_ID} isMuted />);
    const url = new URL(frame().src);
    expect(`${url.origin}${url.pathname}`).toBe(
      `https://www.youtube-nocookie.com/embed/${VIDEO_ID}`,
    );
    for (const [key, value] of Object.entries({
      autoplay: "1",
      mute: "1",
      controls: "0",
      playsinline: "1",
      enablejsapi: "1",
      rel: "0",
    })) {
      expect(url.searchParams.get(key)).toBe(value);
    }
    expect(url.searchParams.get("origin")).toBe(window.location.origin);
  });

  it("uses the same non-interactive layout classes as the Livepeer player", () => {
    render(<YouTubeLive videoId={VIDEO_ID} isMuted />);
    expect(frame().className).toContain("pointer-events-none");
    expect(frame().className).toContain("w-full");
    expect(frame().className).toContain("h-full");
    expect(frame().parentElement?.className).toContain("pointer-events-none");
    for (const el of [frame(), frame().parentElement as HTMLElement]) {
      expect(el).toHaveClass("h-full", "w-full", "bg-black");
    }
    expect(frame()).toHaveClass("border-0");
  });

  it("encodes the id in the embed URL", () => {
    expect(buildEmbedUrl("a/b?c")).toContain("/embed/a%2Fb%3Fc?");
  });

  it("adds no script tag", () => {
    const before = document.querySelectorAll("script").length;
    render(<YouTubeLive videoId={VIDEO_ID} isMuted />);
    expect(document.querySelectorAll("script").length).toBe(before);
  });

  it("sends the listening handshake on load, and no commands before ready", () => {
    render(<YouTubeLive videoId={VIDEO_ID} isMuted />);
    const { postMessage } = spyOnFrameWindow(frame());
    fireEvent.load(frame());
    expect(postMessage).toHaveBeenCalledWith(
      JSON.stringify({ event: "listening", id: 1, channel: "widget" }),
      YOUTUBE_EMBED_ORIGIN,
    );
    expect(commands(postMessage)).toEqual([]);
  });

  it("drives mute and unmute from isMuted once the player is ready", () => {
    const { rerender } = render(<YouTubeLive videoId={VIDEO_ID} isMuted />);
    const { postMessage, fakeWindow } = spyOnFrameWindow(frame());
    playerEvent(fakeWindow, "onReady");
    expect(commands(postMessage)).toEqual(["mute"]);
    expect(postMessage).toHaveBeenLastCalledWith(
      JSON.stringify({ event: "command", func: "mute", args: [] }),
      YOUTUBE_EMBED_ORIGIN,
    );

    rerender(<YouTubeLive videoId={VIDEO_ID} isMuted={false} />);
    expect(commands(postMessage)).toEqual(["mute", "unMute"]);
    rerender(<YouTubeLive videoId={VIDEO_ID} isMuted />);
    expect(commands(postMessage)).toEqual(["mute", "unMute", "mute"]);
  });

  it("ignores messages from other origins or other windows", () => {
    const onError = vi.fn();
    render(<YouTubeLive videoId={VIDEO_ID} isMuted onError={onError} />);
    const { postMessage, fakeWindow } = spyOnFrameWindow(frame());

    playerEvent(fakeWindow, "onReady", "https://evil.example");
    playerEvent(fakeWindow, "onError", "https://evil.example");
    playerEvent({} as Window, "onReady");
    playerEvent({} as Window, "onError");
    expect(commands(postMessage)).toEqual([]);
    expect(onError).not.toHaveBeenCalled();
  });

  it("reports an embed error once so the caller can fall back to Pipes", () => {
    const onError = vi.fn();
    render(<YouTubeLive videoId={VIDEO_ID} isMuted onError={onError} />);
    const { fakeWindow } = spyOnFrameWindow(frame());
    playerEvent(fakeWindow, "onError");
    playerEvent(fakeWindow, "onError");
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it("falls back if the player never becomes ready, but not once it is ready", () => {
    const onError = vi.fn();
    const { unmount } = render(<YouTubeLive videoId={VIDEO_ID} isMuted onError={onError} />);
    act(() => void vi.advanceTimersByTime(YOUTUBE_READY_TIMEOUT_MS - 1));
    expect(onError).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(2));
    expect(onError).toHaveBeenCalledTimes(1);
    unmount();

    const readyError = vi.fn();
    render(<YouTubeLive videoId={VIDEO_ID} isMuted onError={readyError} />);
    const { fakeWindow } = spyOnFrameWindow(frame());
    playerEvent(fakeWindow, "onReady");
    act(() => void vi.advanceTimersByTime(YOUTUBE_READY_TIMEOUT_MS * 2));
    expect(readyError).not.toHaveBeenCalled();
  });

  it("removes its listener and timer on unmount", () => {
    const onError = vi.fn();
    const { unmount } = render(<YouTubeLive videoId={VIDEO_ID} isMuted onError={onError} />);
    unmount();
    act(() => void vi.advanceTimersByTime(YOUTUBE_READY_TIMEOUT_MS * 2));
    expect(onError).not.toHaveBeenCalled();
  });
});
