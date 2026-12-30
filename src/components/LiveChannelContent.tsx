"use client";

import { useCallback, useEffect, useState } from "react";
import Live from "./Live";
import Pipes from "./Pipes";
import type { LiveProviderName, LiveVisualStatus } from "./useLiveStreamStatus";
import YouTubeLive from "./YouTubeLive";

type LiveChannelContentProps = {
  status: LiveVisualStatus;
  playbackId?: string;
  provider?: LiveProviderName;
  videoId?: string;
  isMuted: boolean;
  /** Reports whether the YouTube embed failed, so the parent can go full-bleed. */
  onEmbedFailedChange?: (failed: boolean) => void;
};

export default function LiveChannelContent({
  status,
  playbackId,
  provider = "livepeer",
  videoId,
  isMuted,
  onEmbedFailedChange,
}: LiveChannelContentProps) {
  const [screensaverFailed, setScreensaverFailed] = useState(false);
  const [screensaverKey, setScreensaverKey] = useState(0);
  const handleScreensaverError = useCallback(() => setScreensaverFailed(true), []);
  // The failed broadcast id, so a new broadcast gets a fresh attempt.
  const [failedVideoId, setFailedVideoId] = useState<string | null>(null);
  const handleYouTubeError = useCallback(
    () => setFailedVideoId(videoId ?? null),
    [videoId],
  );

  useEffect(() => {
    if (status !== "offline") setScreensaverFailed(false);
  }, [status]);

  useEffect(() => {
    if (status !== "live") setFailedVideoId(null);
  }, [status]);

  const embedFailed =
    status === "live" &&
    provider === "youtube" &&
    Boolean(videoId) &&
    failedVideoId === videoId;
  useEffect(() => {
    onEmbedFailedChange?.(embedFailed);
  }, [embedFailed, onEmbedFailedChange]);
  useEffect(() => () => onEmbedFailedChange?.(false), [onEmbedFailedChange]);

  if (status === "checking") {
    return (
      <div
        className="h-full w-full bg-[#111]"
        role="status"
        aria-live="polite"
        aria-atomic="true"
        aria-label="Checking broadcast status"
      />
    );
  }
  if (status === "live" && provider === "youtube" && videoId) {
    // An embed that cannot play falls back to the same screensaver as offline.
    if (failedVideoId === videoId) {
      if (!screensaverFailed) {
        return <Pipes key={screensaverKey} onError={handleScreensaverError} />;
      }
    } else {
      return (
        <div className="flex h-screen flex-col items-center justify-center md:block md:h-auto">
          <YouTubeLive key={videoId} videoId={videoId} isMuted={isMuted} onError={handleYouTubeError} />
        </div>
      );
    }
  } else if (status === "live" && provider !== "youtube" && playbackId) {
    return (
      <div className="flex h-screen flex-col items-center justify-center md:block md:h-auto">
        <Live playbackId={playbackId} isMuted={isMuted} />
      </div>
    );
  }
  if (status === "offline" && !screensaverFailed) {
    return <Pipes key={screensaverKey} onError={handleScreensaverError} />;
  }

  return (
    <div
      className="flex h-full w-full items-center justify-center bg-black text-white"
      role="status"
      aria-live="polite"
      aria-atomic="true"
      aria-label="Broadcast status unavailable"
    >
      <div className="text-center text-sm uppercase">
        <p className="m-0 text-sm">Television signal unavailable</p>
        {screensaverFailed ? (
          <button
            type="button"
            className="mt-4 rounded bg-green px-4 py-2 text-xs text-white"
            onClick={() => {
              setScreensaverFailed(false);
              setScreensaverKey((value) => value + 1);
            }}
          >
            Restart animation
          </button>
        ) : null}
      </div>
    </div>
  );
}
