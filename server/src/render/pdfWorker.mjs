// Runs inside a worker thread, one job per worker. PDF parsing is the riskiest code in the
// system (a complex format, parsed by C code compiled to WebAssembly), so it never runs on the
// main thread: a crash, hang or memory blow-up only costs this worker, which the parent
// terminates after a timeout. Plain .mjs on purpose: it is loaded directly, not compiled.
import { parentPort, workerData } from "node:worker_threads";
import { PDFiumLibrary } from "@hyzyla/pdfium";

const { task, bytes, pageIndex, maxSide } = workerData;
const lib = await PDFiumLibrary.init();

try {
  const doc = await lib.loadDocument(bytes);
  const pageCount = doc.getPageCount();

  if (task === "inspect") {
    // Prove the first page renders (tiny), so a file that loads but cannot render is rejected at upload.
    const first = doc.getPage(0);
    await first.render({ scale: 0.1, render: "bitmap" });
    parentPort.postMessage({ ok: true, pageCount });
  } else {
    if (pageIndex < 0 || pageIndex >= pageCount) {
      parentPort.postMessage({ ok: false, code: "page_out_of_range" });
    } else {
      const page = doc.getPage(pageIndex);
      const { originalWidth, originalHeight } = page.getOriginalSize();
      // Scale so the long side is at most maxSide pixels (also caps memory for huge pages).
      const scale = Math.min(2, maxSide / Math.max(originalWidth, originalHeight));
      const image = await page.render({ scale, render: "bitmap" });
      // Copy into a plain ArrayBuffer so it can be transferred to the parent.
      const pixels = new Uint8Array(image.data).buffer;
      parentPort.postMessage({ ok: true, pageCount, width: image.width, height: image.height, pixels }, [pixels]);
    }
  }
  doc.destroy();
} catch (error) {
  const message = String(error?.message ?? error);
  parentPort.postMessage({
    ok: false,
    code: /password/i.test(message) ? "encrypted" : "unreadable",
  });
} finally {
  lib.destroy();
}
