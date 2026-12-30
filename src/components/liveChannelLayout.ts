import type { LiveProviderName, LiveVisualStatus } from "./useLiveStreamStatus";

type LayoutInput = {
  channelType: "live" | "vod";
  status: LiveVisualStatus;
  provider: LiveProviderName;
  /** True when the YouTube embed reported it cannot play. */
  embedFailed?: boolean;
};

/**
 * Pipes is full-bleed whenever it is the screen: offline, or a YouTube embed
 * that failed while the status is still live.
 */
export function televisionContentMode({
  channelType,
  status,
  provider,
  embedFailed = false,
}: LayoutInput): "offline" | "default" {
  if (channelType !== "live") return "default";
  if (status === "offline") return "offline";
  if (status === "live" && provider === "youtube" && embedFailed) return "offline";
  return "default";
}

/**
 * The PiP button drives a <video id="jumbotron">. A YouTube embed is an iframe,
 * so there is nothing for it to use and the button is hidden.
 */
export function isPictureInPictureAvailable({
  channelType,
  hasVideo,
  provider,
}: {
  channelType: "live" | "vod";
  hasVideo: boolean;
  provider: LiveProviderName;
}): boolean {
  if (channelType === "live" && provider === "youtube") return false;
  return hasVideo;
}
