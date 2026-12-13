// Decides what an uploaded file REALLY is, from its bytes. The client-supplied MIME type and
// file name are never trusted: they are only compared against what the content says.
import { createHash } from "node:crypto";
import sharp from "sharp";
import { HttpError } from "../middleware/errors.js";
import { MAX_PDF_PAGES, PdfError, type PdfRenderer } from "../render/pdfRenderer.js";

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
export type DocumentMime = "application/pdf" | "image/png" | "image/jpeg";

export const sha256Hex = (bytes: Buffer): string => createHash("sha256").update(bytes).digest("hex");

// Magic numbers, checked at offset 0 (a PDF with junk before %PDF- is refused on purpose).
export function sniffMime(bytes: Buffer): DocumentMime | null {
  if (bytes.subarray(0, 5).toString("latin1") === "%PDF-") return "application/pdf";
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  return null;
}

export type ValidatedFile = { mimeType: DocumentMime; pageCount: number; sha256: string };

export async function validateUpload({
  bytes,
  declaredMime,
  claimedSha256,
  pdf,
}: {
  bytes: Buffer;
  declaredMime: string | undefined;
  claimedSha256: string | undefined;
  pdf: PdfRenderer;
}): Promise<ValidatedFile> {
  if (bytes.length === 0) throw new HttpError(400, "The file is empty");
  if (bytes.length > MAX_UPLOAD_BYTES) throw new HttpError(413, "The file is larger than 10 MB");

  const mimeType = sniffMime(bytes);
  if (!mimeType) throw new HttpError(415, "Only PDF, PNG and JPEG files are accepted");
  if (declaredMime && declaredMime !== mimeType) {
    throw new HttpError(415, "The file content does not match its declared type");
  }

  // The server's own hash is the truth. A hash the client sends is only checked against it.
  const sha256 = sha256Hex(bytes);
  if (claimedSha256 !== undefined && claimedSha256.toLowerCase() !== sha256) {
    throw new HttpError(400, "The SHA-256 you sent does not match the uploaded bytes");
  }

  if (mimeType === "application/pdf") {
    try {
      const { pageCount } = await pdf.inspect(bytes);
      if (pageCount < 1) throw new HttpError(422, "The PDF has no pages");
      if (pageCount > MAX_PDF_PAGES) throw new HttpError(422, `The PDF has more than ${MAX_PDF_PAGES} pages`);
      return { mimeType, pageCount, sha256 };
    } catch (error) {
      if (error instanceof PdfError) {
        if (error.code === "encrypted") throw new HttpError(422, "Password-protected PDFs are not supported");
        if (error.code === "busy" || error.code === "timeout") throw new HttpError(503, "The server is busy, try again shortly");
        throw new HttpError(422, "The file is not a readable PDF");
      }
      throw error;
    }
  }

  // PNG / JPEG: decode every pixel. failOn "warning" rejects truncated or corrupt files,
  // and the pixel cap stops decompression bombs.
  try {
    const image = sharp(bytes, { failOn: "warning", limitInputPixels: 50_000_000 });
    const meta = await image.metadata();
    const detected = meta.format === "png" ? "image/png" : meta.format === "jpeg" ? "image/jpeg" : null;
    if (detected !== mimeType) throw new Error("format mismatch");
    await image.raw().toBuffer();
    return { mimeType, pageCount: 1, sha256 };
  } catch {
    throw new HttpError(422, "The file is not a valid image");
  }
}

// A safe display name: no path parts, no control characters, bounded length.
export function sanitizeFileName(raw: string | undefined): string {
  const base = (raw ?? "").replaceAll("\\", "/").split("/").pop() ?? "";
  // eslint-disable-next-line no-control-regex
  const cleaned = base.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, "").trim().slice(0, 200);
  return cleaned.length > 0 && cleaned !== "." && cleaned !== ".." ? cleaned : "document";
}
