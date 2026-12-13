import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ApiError } from "../api/client";
import { documents } from "../api/endpoints";
import type { DocumentDetails } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { AccessBadge } from "../components/AccessBadge";
import { DocIcon } from "../components/DocIcon";
import { ArrowLeftIcon, CheckIcon, CloseIcon, DownloadIcon, EyeIcon, TrashIcon } from "../components/icons";
import { Alert, Button, Card, ConfirmDialog, EmptyState, Spinner, buttonClass } from "../components/ui";
import { actionError } from "../lib/errors";
import { formatBytes, formatDateTime, typeLabel } from "../lib/format";
import { AdminsPanel } from "./document/AdminsPanel";
import { AuditPanel } from "./document/AuditPanel";
import { SharingPanel } from "./document/SharingPanel";

export function DocumentPage() {
  const { id = "" } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [details, setDetails] = useState<DocumentDetails | null>(null);
  const [gone, setGone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(
    (signal?: AbortSignal) =>
      documents
        .get(id, signal)
        .then((d) => {
          setDetails(d);
          setGone(false);
          setError(null);
        })
        .catch((e) => {
          if ((e as Error).name === "AbortError") return;
          // 404 covers "does not exist", "deleted" and "access revoked": the server deliberately does not say which.
          if (e instanceof ApiError && (e.status === 404 || e.status === 403)) {
            setDetails(null); // stop showing anything that was loaded before
            setGone(true);
          } else setError(actionError(e, "Could not load this document."));
        }),
    [id],
  );

  useEffect(() => {
    setDetails(null);
    setGone(false);
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  async function download() {
    setNotice(null);
    setDownloading(true);
    try {
      const blob = await documents.download(id);
      // A blob: URL exists only in this tab and is revoked straight away; it is not a shareable link.
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = details?.document.name ?? "document";
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 0);
    } catch (e) {
      setNotice({ tone: "error", text: actionError(e, "Download failed.") });
      void load(); // the server's answer may mean our idea of the permissions is stale
    } finally {
      setDownloading(false);
    }
  }

  async function remove() {
    setDeleting(true);
    try {
      await documents.remove(id);
      navigate("/dashboard", { replace: true });
    } catch (e) {
      setNotice({ tone: "error", text: actionError(e, "Could not delete the document.") });
      setConfirmDelete(false);
      void load();
    } finally {
      setDeleting(false);
    }
  }

  if (gone) {
    return (
      <EmptyState title="Document not available" action={<Link to="/dashboard" className={buttonClass("primary")}>Back to your documents</Link>}>
        This document does not exist, was deleted, or you no longer have access to it.
      </EmptyState>
    );
  }
  if (error) {
    return (
      <div className="space-y-3">
        <Alert tone="error">{error}</Alert>
        <Button variant="secondary" onClick={() => void load()}>Try again</Button>
      </div>
    );
  }
  if (!details) return <Spinner label="Loading document" />;

  const doc = details.document;
  const access = doc.access;
  const isOwner = access?.relationship === "owner";
  // The server includes these lists only for people who may manage the document.
  const canSeeManagement = details.permissions !== undefined && details.admins !== undefined;

  return (
    <div className="space-y-6">
      <div>
        <Link to="/dashboard" className="inline-flex items-center gap-1.5 text-sm text-slate-600 transition hover:text-white">
          <ArrowLeftIcon className="size-4" /> All documents
        </Link>
        <div className="mt-4 flex flex-wrap items-start justify-between gap-5">
          <div className="flex min-w-0 items-start gap-4">
            <DocIcon mimeType={doc.mimeType} className="size-14" />
            <div className="min-w-0">
              <h1 className="break-all text-2xl font-semibold tracking-tight text-white sm:text-3xl">{doc.name}</h1>
              <div className="mt-2.5">
                <AccessBadge access={access} />
              </div>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {access?.canView && (
              <Link to={`/documents/${doc.id}/view`} className={buttonClass("primary")}>
                <EyeIcon className="size-4" />
                View securely
              </Link>
            )}
            {access?.canDownload && (
              <Button variant="secondary" onClick={download} loading={downloading}>
                <DownloadIcon className="size-4" />
                Download original
              </Button>
            )}
            {access?.canManage && (
              <Button variant="danger" onClick={() => setConfirmDelete(true)}>
                <TrashIcon className="size-4" />
                Delete
              </Button>
            )}
          </div>
        </div>
      </div>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      {!access?.canView && access?.canManage && (
        <Alert tone="info">You manage this document as a delegated admin. You cannot open or download its content unless the owner shares it with you.</Alert>
      )}
      {access?.canView && !access.canDownload && <Alert tone="info">You have view-only access: pages are shown as watermarked images and the original cannot be downloaded.</Alert>}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <Card title="Details">
          <dl className="grid gap-x-8 gap-y-4 text-sm sm:grid-cols-2">
            <Item label="Type" value={typeLabel(doc.mimeType)} />
            <Item label="Size" value={formatBytes(doc.sizeBytes)} />
            <Item label="Pages" value={String(doc.pageCount)} />
            <Item label="Uploaded" value={formatDateTime(doc.createdAt)} />
            <Item label="Owner" value={doc.ownerId === user?.id ? "You" : `Another user (ID ${doc.ownerId.slice(0, 8)})`} />
            <div className="sm:col-span-2">
              <Item label="SHA-256" value={doc.sha256} mono />
            </div>
          </dl>
        </Card>
        <Card title="What you can do">
          <ul className="space-y-3 text-sm" aria-label="Your capabilities (as decided by the server)">
            <Capability on={Boolean(access?.canView)} label="Read watermarked pages" />
            <Capability on={Boolean(access?.canDownload)} label="Get the original file" />
            <Capability on={Boolean(access?.canManage)} label="Manage sharing and audit" />
            <Capability on={isOwner} label="Appoint delegated admins" />
          </ul>
          <p className="mt-4 text-xs leading-relaxed text-slate-500">Shown for information. The server checks your rights again on every request.</p>
        </Card>
      </div>

      {canSeeManagement && (
        <>
          <SharingPanel documentId={doc.id} permissions={details.permissions!} onChanged={() => void load()} />
          <AdminsPanel documentId={doc.id} admins={details.admins!} isOwner={isOwner} onChanged={() => void load()} />
          <AuditPanel documentId={doc.id} />
        </>
      )}

      {confirmDelete && (
        <ConfirmDialog
          title="Delete this document?"
          confirmLabel="Delete permanently"
          busy={deleting}
          onCancel={() => setConfirmDelete(false)}
          onConfirm={remove}
          message={<>“{doc.name}” will become unavailable to everyone immediately and its stored file will be removed. This cannot be undone.</>}
        />
      )}
    </div>
  );
}

function Item({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div>
      <dt className="text-xs font-medium uppercase tracking-wider text-slate-500">{label}</dt>
      <dd className={`mt-1 break-all text-slate-800 ${mono ? "rounded-lg bg-black/30 px-3 py-2 font-mono text-xs text-cyan-100/90 ring-1 ring-white/8" : ""}`}>{value}</dd>
    </div>
  );
}

function Capability({ on, label }: { on: boolean; label: string }) {
  return (
    <li className="flex items-center gap-3">
      <span aria-hidden className={`grid size-6 shrink-0 place-items-center rounded-full ring-1 ring-inset ${on ? "bg-emerald-500/15 text-emerald-300 ring-emerald-400/30" : "bg-white/5 text-slate-400 ring-white/10"}`}>
        {on ? <CheckIcon className="size-3.5" /> : <CloseIcon className="size-3.5" />}
      </span>
      <span className={on ? "text-slate-800" : "text-slate-500"}>
        {label}
        <span className="sr-only">: {on ? "allowed" : "not allowed"}</span>
      </span>
    </li>
  );
}
