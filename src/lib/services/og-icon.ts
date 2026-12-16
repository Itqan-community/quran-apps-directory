import sharp from "sharp";

/**
 * Uploaded app icons are stored as WebP, while the OG card can only draw PNG
 * and JPEG bytes inside its <img>; anything else is dropped from the rendered
 * card without an error. Normalise the icon to PNG before it goes into a data
 * URI, and return null when the bytes are not an image the card can draw, so
 * the card falls back to its text-only layout instead of a broken <img>.
 */
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export async function iconToPngDataUrl(bytes: Uint8Array): Promise<string | null> {
  const raw = Buffer.from(bytes);
  if (raw.length >= 8 && raw.subarray(0, 8).equals(PNG_MAGIC)) {
    return `data:image/png;base64,${raw.toString("base64")}`;
  }
  try {
    const png = await sharp(raw).png().toBuffer();
    return `data:image/png;base64,${png.toString("base64")}`;
  } catch {
    return null;
  }
}
