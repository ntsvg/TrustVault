// PDF worker, watermark and validation helpers. No database needed here.
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { sanitizeFileName, sniffMime, validateUpload } from "../src/content/validate.js";
import { HttpError } from "../src/middleware/errors.js";
import { PdfError, createPdfRenderer } from "../src/render/pdfRenderer.js";
import { MAX_PAGE_SIDE, renderImagePage, renderRgbaPage } from "../src/render/watermark.js";
import { makePdf, makePng } from "./docHelpers.js";

const lines = ["ALICE@EXAMPLE.COM", "2026-12-10 06:00 UTC VIEW 12345678"];

describe("PDF worker", () => {
  it("counts pages and renders a page to pixels", async () => {
    const pdf = createPdfRenderer();
    const bytes = await makePdf(3);
    expect(await pdf.inspect(bytes)).toEqual({ pageCount: 3 });
    const page = await pdf.renderPage(bytes, 2, 800);
    expect(Math.max(page.width, page.height)).toBeLessThanOrEqual(800);
    expect(page.rgba.length).toBe(page.width * page.height * 4);
  });

  it("rejects garbage, encrypted files and out-of-range pages with typed errors", async () => {
    const pdf = createPdfRenderer();
    await expect(pdf.inspect(Buffer.from("%PDF-1.4 nope"))).rejects.toMatchObject({ code: "unreadable" });
    const encrypted = Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R/Encrypt<</Filter/Standard>>>>\n%%EOF");
    await expect(pdf.inspect(encrypted)).rejects.toMatchObject({ code: "encrypted" });
    await expect(pdf.renderPage(await makePdf(1), 5, 800)).rejects.toMatchObject({ code: "page_out_of_range" });
  });

  it("kills a job that runs too long", async () => {
    const pdf = createPdfRenderer({ timeoutMs: 1 });
    await expect(pdf.inspect(await makePdf(1))).rejects.toMatchObject({ code: "timeout" });
  });

  it("limits concurrency, queues the rest, and sheds load when the queue is full", async () => {
    const bytes = await makePdf(1);
    const queue = createPdfRenderer({ maxConcurrent: 2, maxQueued: 100 });
    expect((await Promise.all(Array.from({ length: 8 }, () => queue.inspect(bytes)))).every((r) => r.pageCount === 1)).toBe(true);

    const tight = createPdfRenderer({ maxConcurrent: 1, maxQueued: 0 });
    const results = await Promise.allSettled([tight.inspect(bytes), tight.inspect(bytes)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(rejected.reason).toBeInstanceOf(PdfError);
    expect(rejected.reason.code).toBe("busy");
  });
});

describe("watermark", () => {
  it("outputs a PNG that differs per viewer, and is capped in size", async () => {
    const source = await makePng(3000, 2000);
    const a = await renderImagePage(source, lines);
    const b = await renderImagePage(source, ["BOB@EXAMPLE.COM", lines[1]!]);
    expect(a.equals(b)).toBe(false);
    const meta = await sharp(a).metadata();
    expect(meta.format).toBe("png");
    expect(Math.max(meta.width!, meta.height!)).toBe(MAX_PAGE_SIDE);
  });

  it("actually draws on the page (pixels change) and removes metadata", async () => {
    const plain = await sharp({ create: { width: 400, height: 300, channels: 4, background: "#ffffff" } }).raw().toBuffer();
    const out = await renderRgbaPage(plain, 400, 300, lines);
    const raw = await sharp(out).ensureAlpha().raw().toBuffer();
    let changed = 0;
    for (let i = 0; i < raw.length; i += 4) if (raw[i] !== 255 || raw[i + 1] !== 255 || raw[i + 2] !== 255) changed += 1;
    expect(changed).toBeGreaterThan(200);
    const meta = await sharp(out).metadata();
    expect(meta.exif).toBeUndefined();
  });

  it("copes with tiny pages", async () => {
    expect((await renderImagePage(await makePng(8, 8), lines)).length).toBeGreaterThan(0);
  });
});

describe("validation helpers", () => {
  it("sniffs by magic number only", async () => {
    expect(sniffMime(await makePdf(1))).toBe("application/pdf");
    expect(sniffMime(await makePng())).toBe("image/png");
    expect(sniffMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(sniffMime(Buffer.from("GIF89a"))).toBeNull();
    expect(sniffMime(Buffer.alloc(0))).toBeNull();
  });

  it("maps an encrypted PDF to a clear 422", async () => {
    const encrypted = Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R/Encrypt<</Filter/Standard>>>>\n%%EOF");
    await expect(validateUpload({ bytes: encrypted, declaredMime: undefined, claimedSha256: undefined, pdf: createPdfRenderer() })).rejects.toMatchObject({
      status: 422,
      message: expect.stringMatching(/Password/),
    });
    void HttpError;
  });

  it("cleans file names", () => {
    expect(sanitizeFileName("..\\..\\secret\\report.pdf")).toBe("report.pdf");
    expect(sanitizeFileName("a\u0000b\nc<>.pdf")).toBe("abc.pdf");
    expect(sanitizeFileName("")).toBe("document");
    expect(sanitizeFileName("..")).toBe("document");
    expect(sanitizeFileName("x".repeat(500)).length).toBe(200);
    expect(sanitizeFileName("résumé 报告.pdf")).toBe("résumé 报告.pdf");
  });
});
