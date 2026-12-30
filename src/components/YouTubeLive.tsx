"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

export const YOUTUBE_EMBED_ORIGIN = "https://www.youtube-nocookie.com";

// How long the embed may take to report ready before we give up and let the
// caller fall back to the screensaver. An embed that cannot play (for example,
// embedding disabled by the owner) either reports onError or never becomes ready.
export const YOUTUBE_READY_TIMEOUT_MS = 20_000;
const LISTEN_RETRY_MS = 500;
const LISTEN_ATTEMPTS = 10;

type YouTubeLiveProps = {
  videoId: string;
  isMuted: boolean;
  /** Called once if the embed reports an error or never becomes ready. */
  onError?: () => void;
};

export function buildEmbedUrl(videoId: string, pageOrigin?: string) {
  const url = new URL(`${YOUTUBE_EMBED_ORIGIN}/embed/${encodeURIComponent(videoId)}`);
  url.searchParams.set("autoplay", "1");
  // Autoplay is only allowed muted; the real mute state is applied by command
  // once the player reports ready.
  url.searchParams.set("mute", "1");
  url.searchParams.set("controls", "0");
  url.searchParams.set("playsinline", "1");
  url.searchParams.set("enablejsapi", "1");
  url.searchParams.set("rel", "0");
  if (pageOrigin) url.searchParams.set("origin", pageOrigin);
  return url.toString();
}

function parseMessage(data: unknown): { event?: string; info?: unknown } | null {
  if (typeof data !== "string") return null;
  try {
    const parsed: unknown = JSON.parse(data);
    return parsed && typeof parsed === "object" ? (parsed as { event?: string }) : null;
  } catch {
    return null;
  }
}

export default function YouTubeLive({ videoId, isMuted, onError }: YouTubeLiveProps) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(false);
  const readyRef = useRef(false);
  const failedRef = useRef(false);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  // Computed on the client only; this component is mounted after the status
  // fetch, never during server rendering.
  const src = useMemo(
    () =>
      buildEmbedUrl(
        videoId,
        typeof window === "undefined" ? undefined : window.location.origin,
      ),
    [videoId],
  );

  const post = useCallback((payload: Record<string, unknown>) => {
    frameRef.current?.contentWindow?.postMessage(
      JSON.stringify(payload),
      YOUTUBE_EMBED_ORIGIN,
    );
  }, []);

  const fail = useCallback(() => {
    if (failedRef.current) return;
    failedRef.current = true;
    onErrorRef.current?.();
  }, []);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (
        event.origin !== YOUTUBE_EMBED_ORIGIN ||
        event.source !== frameRef.current?.contentWindow
      ) {
        return;
      }
      const message = parseMessage(event.data);
      if (message?.event === "onReady") {
        readyRef.current = true;
        setReady(true);
      } else if (message?.event === "onError") {
        fail();
      }
    };

    window.addEventListener("message", handleMessage);
    const timeout = setTimeout(() => {
      if (!readyRef.current) fail();
    }, YOUTUBE_READY_TIMEOUT_MS);

    return () => {
      window.removeEventListener("message", handleMessage);
      clearTimeout(timeout);
    };
  }, [fail]);

  // The player only starts sending events after it receives a "listening"
  // handshake, and it can miss one that arrives too early, so retry briefly.
  const handleLoad = useCallback(() => {
    let attempts = 0;
    const send = () => {
      if (readyRef.current || attempts >= LISTEN_ATTEMPTS) return;
      attempts += 1;
      post({ event: "listening", id: 1, channel: "widget" });
      setTimeout(send, LISTEN_RETRY_MS);
    };
    send();
  }, [post]);

  useEffect(() => {
    if (!ready) return;
    post({ event: "command", func: isMuted ? "mute" : "unMute", args: [] });
  }, [ready, isMuted, post]);

  return (
    <div className="pointer-events-none h-full w-full bg-black">
      <iframe
        ref={frameRef}
        src={src}
        title="Live broadcast"
        className="pointer-events-none h-full w-full border-0 bg-black"
        allow="autoplay; encrypted-media; picture-in-picture"
        referrerPolicy="strict-origin-when-cross-origin"
        tabIndex={-1}
        onLoad={handleLoad}
      />
    </div>
  );
}
