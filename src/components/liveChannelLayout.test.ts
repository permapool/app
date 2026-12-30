import { describe, expect, it } from "vitest";
import { isPictureInPictureAvailable, televisionContentMode } from "./liveChannelLayout";

describe("televisionContentMode", () => {
  it("is full-bleed when offline", () => {
    expect(
      televisionContentMode({ channelType: "live", status: "offline", provider: "livepeer" }),
    ).toBe("offline");
  });

  it("is full-bleed when the YouTube embed failed while live", () => {
    expect(
      televisionContentMode({
        channelType: "live",
        status: "live",
        provider: "youtube",
        embedFailed: true,
      }),
    ).toBe("offline");
  });

  it("stays default for a working YouTube embed, Livepeer, checking and VOD", () => {
    const base = { channelType: "live", provider: "youtube" } as const;
    expect(televisionContentMode({ ...base, status: "live" })).toBe("default");
    expect(televisionContentMode({ ...base, status: "live", embedFailed: false })).toBe("default");
    expect(televisionContentMode({ ...base, status: "checking", embedFailed: true })).toBe("default");
    expect(
      televisionContentMode({ channelType: "live", status: "live", provider: "livepeer", embedFailed: true }),
    ).toBe("default");
    expect(
      televisionContentMode({ channelType: "vod", status: "offline", provider: "youtube", embedFailed: true }),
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
