import { describe, expect, it } from "vitest";
import { isPictureInPictureAvailable, televisionContentMode } from "./liveChannelLayout";

describe("televisionContentMode", () => {
  it("is full-bleed when offline", () => {
    expect(
      televisionContentMode({ channelType: "live", status: "offline", provider: "livepeer" }),
    ).toBe("fullBleed");
  });

  it("is full-bleed for a live YouTube channel, including after an embed failure", () => {
    expect(
      televisionContentMode({ channelType: "live", status: "live", provider: "youtube" }),
    ).toBe("fullBleed");
  });

  it("keeps Livepeer live, checking and VOD in the default inset box", () => {
    expect(
      televisionContentMode({ channelType: "live", status: "live", provider: "livepeer" }),
    ).toBe("default");
    expect(
      televisionContentMode({ channelType: "live", status: "checking", provider: "youtube" }),
    ).toBe("default");
    expect(
      televisionContentMode({ channelType: "vod", status: "live", provider: "youtube" }),
    ).toBe("default");
    expect(
      televisionContentMode({ channelType: "vod", status: "offline", provider: "youtube" }),
    ).toBe("default");
  });
});

describe("isPictureInPictureAvailable", () => {
  it("is hidden for a YouTube live channel even when there is video", () => {
    expect(
      isPictureInPictureAvailable({ channelType: "live", hasVideo: true, provider: "youtube" }),
    ).toBe(false);
  });

  it("follows hasVideo for Livepeer and for VOD", () => {
    expect(
      isPictureInPictureAvailable({ channelType: "live", hasVideo: true, provider: "livepeer" }),
    ).toBe(true);
    expect(
      isPictureInPictureAvailable({ channelType: "live", hasVideo: false, provider: "livepeer" }),
    ).toBe(false);
    expect(
      isPictureInPictureAvailable({ channelType: "vod", hasVideo: true, provider: "youtube" }),
    ).toBe(true);
  });
});
