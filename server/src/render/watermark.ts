// Server-side page rendering: bitmap in, watermarked PNG out.
// The page that leaves the server is a flat picture with the viewer's identity tiled across it,
// never the original file, so a screenshot or photo of it still points back to the viewer.
import sharp, { type Sharp } from "sharp";
import { drawText } from "./bitmapFont.js";

// Long side of a rendered page. Keeps responses small and bounds memory use.
export const MAX_PAGE_SIDE = 1600;

const TRANSPARENT = { r: 0, g: 0, b: 0, alpha: 0 };

async function buildTile(lines: string[], pageWidth: number, pageHeight: number): Promise<Buffer> {
  const scale = Math.max(2, Math.round(pageWidth / 400));
  const { width, height, rgba } = drawText(lines, scale, { x: scale * 8, y: scale * 14 });
  const rotated = await sharp(rgba, { raw: { width, height, channels: 4 } })
    .rotate(-30, { background: TRANSPARENT })
    .png()
    .toBuffer();
  // On a very small page the tile must still fit inside it.
  const meta = await sharp(rotated).metadata();
  if (meta.width! <= pageWidth && meta.height! <= pageHeight) return rotated;
  return sharp(rotated).resize({ width: pageWidth, height: pageHeight, fit: "inside" }).png().toBuffer();
}

// `base` is any sharp pipeline that produces the page at its final size.
export async function watermarkToPng(base: Sharp, pageWidth: number, pageHeight: number, lines: string[]): Promise<Buffer> {
  const tile = await buildTile(lines, pageWidth, pageHeight);
  return base
    .flatten({ background: "#ffffff" }) // transparent PDFs/PNGs get a white page, so the mark is always visible
    .composite([{ input: tile, tile: true, blend: "over" }])
    .png({ compressionLevel: 6 }) // sharp drops EXIF/ICC metadata by default
    .toBuffer();
}

export async function renderRgbaPage(rgba: Buffer, width: number, height: number, lines: string[]): Promise<Buffer> {
  return watermarkToPng(sharp(rgba, { raw: { width, height, channels: 4 } }), width, height, lines);
}

export async function renderImagePage(bytes: Buffer, lines: string[]): Promise<Buffer> {
  const resized = sharp(bytes, { failOn: "warning", limitInputPixels: 50_000_000 })
    .rotate() // apply the EXIF orientation, then the metadata is dropped
    .resize({ width: MAX_PAGE_SIDE, height: MAX_PAGE_SIDE, fit: "inside", withoutEnlargement: true });
  const { data, info } = await resized.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return renderRgbaPage(data, info.width, info.height, lines);
}
