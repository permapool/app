// @vitest-environment jsdom

import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("./Live", () => ({
  default: () => <div data-testid="live-player" />,
}));
vi.mock("./YouTubeLive", () => ({
  default: ({
    videoId,
    isMuted,
    onError,
  }: {
    videoId: string;
    isMuted: boolean;
    onError?: () => void;
  }) => (
    <div data-testid="youtube-player" data-video-id={videoId} data-muted={String(isMuted)}>
      <button onClick={onError}>fail-embed</button>
    </div>
  ),
}));
vi.mock("./Pipes", () => ({
  default: ({ onError }: { onError: () => void }) => (
    <div data-testid="pipes"><button onClick={onError}>fail-webgl</button></div>
  ),
}));

import LiveChannelContent from "./LiveChannelContent";

const props = { playbackId: "public-playback", isMuted: true };
const youtube = { provider: "youtube" as const, videoId: "dQw4w9WgXcQ" };

describe("LiveChannelContent", () => {
  it("does not flash the player or screensaver while checking", () => {
    render(<LiveChannelContent {...props} status="checking" />);
    expect(screen.getByRole("status", { name: "Checking broadcast status" })).toHaveAttribute(
      "aria-live",
      "polite",
    );
    expect(screen.queryByTestId("live-player")).not.toBeInTheDocument();
    expect(screen.queryByTestId("pipes")).not.toBeInTheDocument();
  });

  it("mounts the player only while live", () => {
    const { rerender } = render(<LiveChannelContent {...props} status="offline" />);
    expect(screen.getByTestId("pipes")).toBeInTheDocument();
    expect(screen.queryByTestId("live-player")).not.toBeInTheDocument();
    rerender(<LiveChannelContent {...props} status="live" />);
    expect(screen.getByTestId("live-player")).toBeInTheDocument();
    expect(screen.queryByTestId("pipes")).not.toBeInTheDocument();
  });

  it("shows a noninteractive, stable status for initial and WebGL failures", () => {
    const { rerender } = render(<LiveChannelContent {...props} status="error" />);
    const status = screen.getByRole("status", { name: "Broadcast status unavailable" });
    expect(status).toHaveAttribute("aria-live", "polite");
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();

    rerender(<LiveChannelContent {...props} status="error" />);
    expect(screen.getByRole("status", { name: "Broadcast status unavailable" })).toBe(status);

    rerender(<LiveChannelContent {...props} status="offline" />);
    fireEvent.click(screen.getByRole("button", { name: "fail-webgl" }));
    expect(screen.getByText("Television signal unavailable")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Restart animation" }));
    expect(screen.getByTestId("pipes")).toBeInTheDocument();
  });
  describe("YouTube provider", () => {
    it("shows the YouTube player, not Livepeer, when live", () => {
      render(<LiveChannelContent {...props} {...youtube} status="live" />);
      const player = screen.getByTestId("youtube-player");
      expect(player).toHaveAttribute("data-video-id", "dQw4w9WgXcQ");
      expect(player).toHaveAttribute("data-muted", "true");
      expect(screen.queryByTestId("live-player")).not.toBeInTheDocument();
      expect(screen.queryByTestId("pipes")).not.toBeInTheDocument();
    });

    it("keeps Pipes as the offline screensaver", () => {
      render(<LiveChannelContent {...props} {...youtube} videoId={undefined} status="offline" />);
      expect(screen.getByTestId("pipes")).toBeInTheDocument();
      expect(screen.queryByTestId("youtube-player")).not.toBeInTheDocument();
    });

    it("never mounts a player for YouTube without a video id, even with a Livepeer id configured", () => {
      render(<LiveChannelContent {...props} provider="youtube" status="live" />);
      expect(screen.queryByTestId("youtube-player")).not.toBeInTheDocument();
      expect(screen.queryByTestId("live-player")).not.toBeInTheDocument();
      expect(screen.getByRole("status", { name: "Broadcast status unavailable" })).toBeInTheDocument();
    });

    it("does not flash the player while checking", () => {
      render(<LiveChannelContent {...props} {...youtube} status="checking" />);
      expect(screen.queryByTestId("youtube-player")).not.toBeInTheDocument();
    });

    it("passes the mute state through", () => {
      render(<LiveChannelContent {...props} {...youtube} isMuted={false} status="live" />);
      expect(screen.getByTestId("youtube-player")).toHaveAttribute("data-muted", "false");
    });

    it("falls back to Pipes when the embed cannot play, then recovers for a new broadcast", () => {
      const { rerender } = render(
        <LiveChannelContent {...props} {...youtube} status="live" />,
      );
      fireEvent.click(screen.getByRole("button", { name: "fail-embed" }));
      expect(screen.getByTestId("pipes")).toBeInTheDocument();
      expect(screen.queryByTestId("youtube-player")).not.toBeInTheDocument();

      rerender(<LiveChannelContent {...props} {...youtube} videoId="AAAAAAAAAAA" status="live" />);
      expect(screen.getByTestId("youtube-player")).toHaveAttribute("data-video-id", "AAAAAAAAAAA");
    });

    it("clears the embed failure when the broadcast goes offline and comes back", () => {
      const { rerender } = render(
        <LiveChannelContent {...props} {...youtube} status="live" />,
      );
      fireEvent.click(screen.getByRole("button", { name: "fail-embed" }));
      rerender(<LiveChannelContent {...props} {...youtube} videoId={undefined} status="offline" />);
      expect(screen.getByTestId("pipes")).toBeInTheDocument();
      rerender(<LiveChannelContent {...props} {...youtube} status="live" />);
      expect(screen.getByTestId("youtube-player")).toBeInTheDocument();
    });
  });

  it("keeps the Livepeer player for the Livepeer provider", () => {
    render(<LiveChannelContent {...props} provider="livepeer" status="live" />);
    expect(screen.getByTestId("live-player")).toBeInTheDocument();
    expect(screen.queryByTestId("youtube-player")).not.toBeInTheDocument();
  });
  it("reports an embed failure so the parent can show Pipes full-bleed", () => {
    const onEmbedFailedChange = vi.fn();
    const { rerender, unmount } = render(
      <LiveChannelContent {...props} {...youtube} status="live" onEmbedFailedChange={onEmbedFailedChange} />,
    );
    expect(onEmbedFailedChange).toHaveBeenLastCalledWith(false);

    fireEvent.click(screen.getByText("fail-embed"));
    expect(screen.getByTestId("pipes")).toBeInTheDocument();
    expect(onEmbedFailedChange).toHaveBeenLastCalledWith(true);

    rerender(
      <LiveChannelContent {...props} {...youtube} status="offline" onEmbedFailedChange={onEmbedFailedChange} />,
    );
    expect(onEmbedFailedChange).toHaveBeenLastCalledWith(false);

    rerender(
      <LiveChannelContent {...props} {...youtube} status="live" onEmbedFailedChange={onEmbedFailedChange} />,
    );
    fireEvent.click(screen.getByText("fail-embed"));
    expect(onEmbedFailedChange).toHaveBeenLastCalledWith(true);
    unmount();
    expect(onEmbedFailedChange).toHaveBeenLastCalledWith(false);
  });

  it("never reports a failure for Livepeer or an offline screen", () => {
    const onEmbedFailedChange = vi.fn();
    render(<LiveChannelContent {...props} status="offline" onEmbedFailedChange={onEmbedFailedChange} />);
    expect(onEmbedFailedChange).not.toHaveBeenCalledWith(true);
  });
});
