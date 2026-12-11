import { afterEach, describe, expect, it, vi } from "vitest";
import { episodeCanonicalUrl, siteOrigin } from "./url";

const PATH = "/episodes/example-slug";

describe("episode canonical URLs", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("uses the configured production domain in Production", () => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_URL", "https://higher.zip");
    vi.stubEnv("VERCEL_URL", "permapool-abc-higherzip.vercel.app");
    expect(episodeCanonicalUrl(PATH)).toBe("https://higher.zip/episodes/example-slug");
  });

  it("uses the deployment host on Preview even when NEXT_PUBLIC_URL points at production", () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("NEXT_PUBLIC_URL", "https://higher.zip");
    vi.stubEnv("VERCEL_URL", "permapool-abc-higherzip.vercel.app");
    expect(episodeCanonicalUrl(PATH)).toBe("https://permapool-abc-higherzip.vercel.app/episodes/example-slug");
    expect(siteOrigin()).toBe("https://permapool-abc-higherzip.vercel.app");
  });

  it("keeps the configured domain on Preview when VERCEL_URL is unavailable", () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("NEXT_PUBLIC_URL", "https://higher.zip");
    vi.stubEnv("VERCEL_URL", "");
    expect(siteOrigin()).toBe("https://higher.zip");
  });

  it("adds a protocol to a bare configured host", () => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_URL", "higher.zip");
    expect(siteOrigin()).toBe("https://higher.zip");
  });

  it("falls back to localhost with no configuration", () => {
    vi.stubEnv("VERCEL_ENV", "");
    vi.stubEnv("NEXT_PUBLIC_URL", "");
    vi.stubEnv("VERCEL_URL", "");
    expect(siteOrigin()).toBe("http://localhost:3000");
  });
});
