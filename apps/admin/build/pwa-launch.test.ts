// @vitest-environment node
import { readFileSync } from "node:fs";
import sharp from "sharp";
import { expect, it } from "vitest";
import { createServer } from "vite";
import {
  SAVIA_LOADING_LOGO,
  SAVIA_LOADING_MESSAGE,
} from "@savia/tenant-host/loading";

const manifest: {
  background_color: string;
  color_scheme_dark?: { background_color?: string };
  icons: { purpose: string; sizes: string; src: string }[];
} = JSON.parse(readFileSync("public/site.webmanifest", "utf8"));

it.each(["any", "maskable"])(
  "ships opaque %s install icons matching the native launch background",
  async (purpose) => {
    const background = manifest.background_color;
    expect(manifest.color_scheme_dark?.background_color ?? background).toBe(
      background,
    );
    const icons = manifest.icons.filter((icon) => icon.purpose === purpose);
    expect(icons.map((icon) => icon.sizes)).toEqual(
      expect.arrayContaining(["192x192", "512x512"]),
    );
    for (const icon of icons) {
      const { data, info } = await sharp("public" + icon.src)
        .raw()
        .toBuffer({ resolveWithObject: true });
      const { width, height, channels } = info;
      expect(icon.sizes).toBe(`${width}x${height}`);
      expect(width).toBe(height);
      expect(channels).toBe(3);
      const paper = Number.parseInt(background.slice(1), 16);
      for (const corner of [
        0,
        width - 1,
        width * (height - 1),
        width * height - 1,
      ])
        expect(data.readUIntBE(corner * channels, 3)).toBe(paper);
      if (purpose !== "maskable") continue;
      let ink = 0;
      let radius = 0;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          if (data.readUIntBE((y * width + x) * channels, 3) === paper)
            continue;
          ink++;
          const distance = Math.hypot(
            x + 0.5 - width / 2,
            y + 0.5 - height / 2,
          );
          radius = Math.max(radius, distance);
        }
      }
      expect(ink).toBeGreaterThan(0);
      // Android may crop everything outside the center 80% diameter.
      expect(radius).toBeLessThanOrEqual(width * 0.4);
    }
  },
);

it("inlines the visible splash and motion preference before any app JavaScript", async () => {
  const server = await createServer({
    server: { middlewareMode: true, watch: null },
    optimizeDeps: { noDiscovery: true },
    logLevel: "silent",
  });
  try {
    const html = await server.transformIndexHtml(
      "/index.html",
      readFileSync("index.html", "utf8"),
    );
    expect(html).toContain(`src="${SAVIA_LOADING_LOGO}"`);
    expect(html).toContain(`aria-label="${SAVIA_LOADING_MESSAGE}"`);
    expect(html).toContain("prefers-reduced-motion: no-preference");
    expect(html).not.toContain("data-oauth-loading");
    expect(readFileSync("public" + SAVIA_LOADING_LOGO, "utf8")).toContain(
      "<svg",
    );
  } finally {
    await server.close();
  }
});
