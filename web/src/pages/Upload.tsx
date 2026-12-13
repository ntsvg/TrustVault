import { useRef, useState, type DragEvent } from "react";
import { useNavigate } from "react-router-dom";
import { ApiError, describeError } from "../api/client";
import { documents } from "../api/endpoints";
import { DocIcon } from "../components/DocIcon";
import { CheckIcon, UploadIcon } from "../components/icons";
import { Alert, Button, Card, PageHeader } from "../components/ui";
import { formatBytes } from "../lib/format";
import { validateUploadFile } from "../lib/validation";

export function Upload() {
  const navigate = useNavigate();
  const input = useRef<HTMLInputElement>(null);
  const abort = useRef<AbortController | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);

  function choose(chosen: File | undefined) {
    setError(null);
    if (!chosen) return setFile(null);
    // Quick feedback only. The server checks the real file content, size and page count again.
    const problem = validateUploadFile(chosen);
    if (problem) {
      setFile(null);
      setError(problem);
      return;
    }
    setFile(chosen);
  }

  async function submit() {
    if (!file) return;
    setError(null);
    setProgress(0);
    abort.current = new AbortController();
    try {
      const { document } = await documents.upload(file, setProgress, abort.current.signal);
      navigate(`/documents/${document.id}`);
    } catch (e) {
      if ((e as Error).name === "AbortError") setError("Upload cancelled.");
      else if (e instanceof ApiError && [415, 422, 400].includes(e.status)) setError(e.message); // the server explains: wrong type, too many pages, corrupt file
      else setError(describeError(e, "Upload failed. Please try again."));
      setProgress(null);
    }
  }

  const uploading = progress !== null;
  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    if (!uploading) choose(event.dataTransfer.files[0]);
  };

  const pct = Math.round((progress ?? 0) * 100);
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Upload a document" subtitle="PDF, PNG or JPEG. The server checks what the file really is, counts pages and stores it privately." />
      <div className="space-y-5">
        <Card>
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
            className={`relative overflow-hidden rounded-2xl border-2 border-dashed p-10 text-center transition duration-200 ${
              dragging ? "border-cyan-300 bg-cyan-400/10 shadow-[0_0_60px_-10px_rgba(34,211,238,0.5)]" : "border-white/15 bg-white/[0.02] hover:border-brand-400/50"
            }`}
          >
            <div aria-hidden className="pointer-events-none absolute left-1/2 top-0 size-64 -translate-x-1/2 -translate-y-1/2 rounded-full bg-brand-500/20 blur-3xl" />
            <span className="relative mx-auto grid size-14 place-items-center rounded-2xl bg-gradient-to-br from-brand-500/30 to-violet-500/30 text-brand-300 ring-1 ring-white/15">
              <UploadIcon className="size-7" />
            </span>
            <p className="relative mt-4 text-slate-700">Drag a file here, or</p>
            <input
              ref={input}
              id="file"
              type="file"
              accept="application/pdf,image/png,image/jpeg"
              className="peer sr-only"
              disabled={uploading}
              onChange={(e) => choose(e.target.files?.[0])}
            />
            <label htmlFor="file" className="relative mt-3 inline-flex min-h-10 cursor-pointer items-center rounded-lg border border-white/15 bg-white/8 px-5 py-2 text-sm font-medium text-white transition hover:bg-white/15 peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-brand-400">
              Choose a file
            </label>
            <p className="relative mt-4 text-xs text-slate-500">PDF, PNG or JPEG. Up to 10 MB; PDFs up to 50 pages.</p>
          </div>

          {file && (
            <div className="mt-5 flex items-center gap-3 rounded-xl border border-white/10 bg-white/[0.04] p-3">
              <DocIcon mimeType={file.type} />
              <div className="min-w-0 flex-1">
                <p className="text-xs uppercase tracking-wider text-slate-500">Selected</p>
                <p className="break-all text-sm font-medium text-white">{file.name}</p>
              </div>
              <span className="text-sm text-slate-600">{formatBytes(file.size)}</span>
            </div>
          )}
          {error && (
            <div className="mt-4">
              <Alert tone="error">{error}</Alert>
            </div>
          )}
          {uploading && (
            <div className="mt-5">
              <div role="progressbar" aria-label="Upload progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} className="h-2.5 overflow-hidden rounded-full bg-white/10">
                <div className="h-full rounded-full bg-gradient-to-r from-cyan-300 via-brand-500 to-violet-500 shadow-[0_0_16px_rgba(61,130,246,0.8)] transition-[width] duration-200" style={{ width: `${pct}%` }} />
              </div>
              <p className="mt-2 text-sm text-slate-600">{progress! >= 1 ? "Checking the file on the server…" : `Uploading… ${pct}%`}</p>
            </div>
          )}

          <div className="mt-6 flex gap-2">
            <Button onClick={submit} disabled={!file || uploading} loading={uploading}>
              Upload
            </Button>
            {uploading && (
              <Button variant="secondary" onClick={() => abort.current?.abort()}>
                Cancel
              </Button>
            )}
          </div>
        </Card>

        <ul className="grid gap-3 text-sm text-slate-600 sm:grid-cols-3">
          {["Content is verified, not just the file name", "Stored privately: no public links", "Your upload is recorded in the audit log"].map((t) => (
            <li key={t} className="flex items-start gap-2 rounded-xl border border-white/8 bg-white/[0.02] p-3">
              <CheckIcon className="mt-0.5 size-4 shrink-0 text-emerald-300" />
              {t}
            </li>
          ))}
        </ul>
        <p className="text-xs text-slate-500">These browser checks are only for quick feedback; the server repeats every rule.</p>
      </div>
    </div>
  );
}
