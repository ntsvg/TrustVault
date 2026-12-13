// Runs PDFium jobs in short-lived worker threads, with a time limit and a concurrency cap.
import { Worker } from "node:worker_threads";

export const MAX_PDF_PAGES = 50;

export class PdfError extends Error {
  constructor(readonly code: "encrypted" | "unreadable" | "timeout" | "page_out_of_range" | "busy") {
    super(code);
  }
}

type Job =
  | { task: "inspect"; bytes: Buffer }
  | { task: "render"; bytes: Buffer; pageIndex: number; maxSide: number };

type WorkerReply =
  | { ok: true; pageCount: number; width?: number; height?: number; pixels?: ArrayBuffer }
  | { ok: false; code: PdfError["code"] };

export type PdfRenderer = ReturnType<typeof createPdfRenderer>;

export function createPdfRenderer({ timeoutMs = 15_000, maxConcurrent = 4, maxQueued = 32 } = {}) {
  let running = 0;
  const waiting: (() => void)[] = [];

  async function acquire(): Promise<void> {
    if (running < maxConcurrent) {
      running += 1;
      return;
    }
    if (waiting.length >= maxQueued) throw new PdfError("busy"); // shed load instead of piling up
    await new Promise<void>((resolve) => waiting.push(resolve));
  }
  function release(): void {
    const next = waiting.shift();
    if (next) next(); // hand the slot straight to the next job
    else running -= 1;
  }

  async function run(job: Job): Promise<Extract<WorkerReply, { ok: true }>> {
    await acquire();
    try {
      const reply = await new Promise<WorkerReply>((resolve, reject) => {
        const worker = new Worker(new URL("./pdfWorker.mjs", import.meta.url), {
          // Copy: the worker must not share memory with the caller's buffer.
          workerData: { ...job, bytes: new Uint8Array(job.bytes) },
          resourceLimits: { maxOldGenerationSizeMb: 256 },
        });
        const timer = setTimeout(() => {
          void worker.terminate();
          reject(new PdfError("timeout"));
        }, timeoutMs);
        worker.once("message", (message: WorkerReply) => {
          clearTimeout(timer);
          resolve(message);
        });
        worker.once("error", () => {
          clearTimeout(timer);
          reject(new PdfError("unreadable")); // a crash in the parser means: treat the file as bad
        });
        worker.once("exit", (code) => {
          clearTimeout(timer);
          if (code !== 0) reject(new PdfError("unreadable"));
        });
      });
      if (!reply.ok) throw new PdfError(reply.code);
      return reply;
    } finally {
      release();
    }
  }

  return {
    async inspect(bytes: Buffer): Promise<{ pageCount: number }> {
      const { pageCount } = await run({ task: "inspect", bytes });
      return { pageCount };
    },
    // Returns raw RGBA pixels for one page (0-based index).
    async renderPage(bytes: Buffer, pageIndex: number, maxSide: number) {
      const reply = await run({ task: "render", bytes, pageIndex, maxSide });
      return { width: reply.width!, height: reply.height!, rgba: Buffer.from(reply.pixels!) };
    },
  };
}
