// The secure viewer. It only ever shows PNG pages rendered and watermarked by the server.
// The original file is never requested here, and no URL is ever shared: each page is fetched with the
// session cookie, shown from a short-lived in-memory blob: URL, and that URL is revoked when the page changes.
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ApiError } from "../api/client";
import { documents, viewer } from "../api/endpoints";
import type { ViewSession } from "../api/types";
import { ArrowLeftIcon, ChevronLeftIcon, ChevronRightIcon, LockIcon } from "../components/icons";
import { Alert, Badge, Button, EmptyState, Spinner, buttonClass } from "../components/ui";
import { actionError } from "../lib/errors";

type Phase = "starting" | "ready" | "revoked" | "error";

export function Viewer() {
  const { id = "" } = useParams();
  const [phase, setPhase] = useState<Phase>("starting");
  const [name, setName] = useState<string>("");
  const [view, setView] = useState<ViewSession | null>(null);
  const [page, setPage] = useState(1);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [shownPage, setShownPage] = useState(1); // the page the visible image really is (alt text must not run ahead of it)
  const [loadingPage, setLoadingPage] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const viewRef = useRef<ViewSession | null>(null);
  const starting = useRef<{ id: string; promise: Promise<ViewSession> } | null>(null);

  const dropImage = useCallback(() => {
    setImageUrl((current) => {
      if (current) URL.revokeObjectURL(current);
      return null;
    });
  }, []);

  // Access is gone: remove everything that was on screen.
  const markRevoked = useCallback(() => {
    viewRef.current = null;
    setView(null);
    dropImage();
    setPhase("revoked");
  }, [dropImage]);

  const startView = useCallback(async (): Promise<ViewSession> => {
    const fresh = await viewer.start(id); // the server rechecks authorization here
    viewRef.current = fresh;
    setView(fresh);
    return fresh;
  }, [id]);

  // Start one view session per visit. (React StrictMode runs effects twice in development; sharing the
  // promise avoids creating two audited view sessions.)
  useEffect(() => {
    setPhase("starting");
    setPage(1);
    dropImage();
    if (!starting.current || starting.current.id !== id) starting.current = { id, promise: startView() };
    let cancelled = false;
    starting.current.promise
      .then(() => !cancelled && setPhase("ready"))
      .catch((error) => {
        if (cancelled) return;
        if (error instanceof ApiError && (error.status === 404 || error.status === 403)) markRevoked();
        else {
          setMessage(actionError(error, "Could not open the document."));
          setPhase("error");
        }
      });
    documents.get(id).then((d) => !cancelled && setName(d.document.name)).catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [id, startView, markRevoked, dropImage]);

  // Fetch the current page. The server rechecks authorization on EVERY request.
  useEffect(() => {
    if (phase !== "ready" || !viewRef.current) return;
    const controller = new AbortController();
    let objectUrl: string | null = null;
    setLoadingPage(true);
    setMessage(null);

    (async () => {
      try {
        let blob: Blob;
        try {
          blob = await viewer.page(id, viewRef.current!.id, page, controller.signal);
        } catch (error) {
          // 404 can mean the 15-minute view session expired, or that access was revoked. Ask for a new
          // view session: if the server refuses, access is gone; if it agrees, the old one just expired.
          if (!(error instanceof ApiError) || error.status !== 404) throw error;
          const fresh = await startView();
          blob = await viewer.page(id, fresh.id, page, controller.signal);
        }
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setShownPage(page);
        setImageUrl((previous) => {
          if (previous) URL.revokeObjectURL(previous);
          return objectUrl;
        });
      } catch (error) {
        if ((error as Error).name === "AbortError") return;
        if (error instanceof ApiError && (error.status === 404 || error.status === 403)) markRevoked();
        else {
          dropImage();
          setMessage(actionError(error, "Could not load this page."));
        }
      } finally {
        if (!controller.signal.aborted) setLoadingPage(false);
      }
    })();

    return () => controller.abort();
  }, [phase, page, id, startView, markRevoked, dropImage]);

  // Never leave an image URL behind when leaving the page.
  useEffect(() => () => dropImage(), [dropImage]);

  const pageCount = view?.pageCount ?? 1;
  const go = (n: number) => setPage(Math.min(Math.max(1, n), pageCount));

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.target as HTMLElement)?.tagName === "INPUT") return;
      if (event.key === "ArrowRight") setPage((p) => Math.min(p + 1, pageCount));
      if (event.key === "ArrowLeft") setPage((p) => Math.max(p - 1, 1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pageCount]);

  if (phase === "revoked") {
    return (
      <EmptyState title="Access ended" action={<Link to="/dashboard" className={buttonClass("primary")}>Back to your documents</Link>}>
        You can no longer view this document. Access may have been revoked, or the document may have been deleted. Nothing from it is kept on this screen.
      </EmptyState>
    );
  }
  if (phase === "starting") return <Spinner label="Opening secure viewer" />;
  if (phase === "error") {
    return (
      <div className="space-y-3">
        <Alert tone="error">{message}</Alert>
        <Link to={`/documents/${id}`} className={buttonClass("secondary")}>Back to document</Link>
      </div>
    );
  }

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <Link to={`/documents/${id}`} className="inline-flex items-center gap-1.5 text-sm text-slate-600 transition hover:text-white">
            <ArrowLeftIcon className="size-4" /> Document details
          </Link>
          <h1 className="mt-1 break-all text-xl font-semibold tracking-tight text-white sm:text-2xl">{name || "Secure viewer"}</h1>
        </div>
        <div className="glass flex items-center gap-2 rounded-xl p-1.5" role="group" aria-label="Page navigation">
          <Button variant="ghost" onClick={() => go(page - 1)} disabled={page <= 1} className="!px-3">
            <ChevronLeftIcon className="size-4" />
            Previous
          </Button>
          <label className="flex items-center gap-1.5 text-sm text-slate-700">
            <span className="sr-only">Page number</span>
            <input
              type="number"
              min={1}
              max={pageCount}
              value={page}
              onChange={(e) => go(Number(e.target.value) || 1)}
              className="w-16 rounded-lg border border-white/12 bg-black/30 px-2 py-1.5 text-center text-white focus:border-brand-400 focus:outline-none focus:ring-4 focus:ring-brand-500/20"
            />
            <span aria-hidden>of {pageCount}</span>
            <span className="sr-only">of {pageCount} pages</span>
          </label>
          <Button variant="ghost" onClick={() => go(page + 1)} disabled={page >= pageCount} className="!px-3">
            Next
            <ChevronRightIcon className="size-4" />
          </Button>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2">
        <Badge tone="blue"><LockIcon className="size-3.5" />View-only</Badge>
        <p className="text-xs leading-relaxed text-slate-500">Pages are rendered by the server and watermarked with your identity. Access is checked again for every page.</p>
      </div>
      <div aria-hidden className="mt-3 h-1 overflow-hidden rounded-full bg-white/8">
        <div className="h-full rounded-full bg-gradient-to-r from-cyan-300 to-brand-500 transition-[width] duration-300" style={{ width: `${(page / pageCount) * 100}%` }} />
      </div>

      {message && <div className="mt-3"><Alert tone="error">{message}</Alert></div>}

      <div className="page-stage mt-5 flex min-h-[24rem] justify-center rounded-2xl border border-white/10 p-4 shadow-[inset_0_0_80px_rgba(0,0,0,0.5)] sm:p-8" aria-busy={loadingPage}>
        {imageUrl ? (
          <img src={imageUrl} alt={`Page ${shownPage} of ${pageCount}${name ? ` of ${name}` : ""}`} draggable={false} className="h-auto max-w-full select-none rounded-sm bg-white shadow-[0_30px_80px_-10px_rgba(0,0,0,0.9),0_0_0_1px_rgba(255,255,255,0.08)]" />
        ) : (
          loadingPage && <Spinner label={`Loading page ${page}`} />
        )}
      </div>
    </div>
  );
}
