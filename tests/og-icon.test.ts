import { describe, it, expect } from "vitest";
import sharp from "sharp";
import { iconToPngDataUrl } from "@/lib/services/og-icon";

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** The card's <img> only draws PNG/JPEG bytes, whatever the data URI says. */
function decode(dataUrl: string) {
  expect(dataUrl.startsWith("data:image/png;base64,")).toBe(true);
  return Buffer.from(dataUrl.slice(dataUrl.indexOf(",") + 1), "base64");
}

const solid = () => sharp({ create: { width: 4, height: 4, channels: 4, background: "#a0533b" } });

describe("iconToPngDataUrl", () => {
  it("keeps PNG bytes as they are", async () => {
    const png = await solid().png().toBuffer();
    const out = await iconToPngDataUrl(png);
    expect(out).not.toBeNull();
    expect(decode(out!).equals(png)).toBe(true);
  });

  it("converts a WebP icon to PNG bytes", async () => {
    const webp = await solid().webp().toBuffer();
    expect(webp.subarray(0, 4).toString()).toBe("RIFF");
    const out = await iconToPngDataUrl(webp);
    expect(out).not.toBeNull();
    expect(decode(out!).subarray(0, 8).equals(PNG_MAGIC)).toBe(true);
  });

  it("returns null for bytes that are not an image", async () => {
    expect(await iconToPngDataUrl(Buffer.from("not an image"))).toBeNull();
  });
});
