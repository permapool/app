import type { LiveProviderName, LiveVisualStatus } from "./useLiveStreamStatus";

type LayoutInput = {
  channelType: "live" | "vod";
  status: LiveVisualStatus;
  provider: LiveProviderName;
};

/**
 * Full-bleed whenever the content owns the whole screen: Pipes while offline,
 * and the YouTube player (or the Pipes fallback after its embed fails) while live.
 * Livepeer stays in the inset box.
 */
export function televisionContentMode({
  channelType,
  status,
  provider,
}: LayoutInput): "fullBleed" | "default" {
  if (channelType !== "live") return "default";
  if (status === "offline") return "fullBleed";
  if (status === "live" && provider === "youtube") return "fullBleed";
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
