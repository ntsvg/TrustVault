import { useState, type FormEvent } from "react";
import { sharing } from "../../api/endpoints";
import type { AccessLevel, PermissionEntry } from "../../api/types";
import { EmailVerificationWarning } from "../../components/EmailWarning";
import { LevelBadge } from "../../components/AccessBadge";
import { DownloadIcon, EyeIcon, TrashIcon } from "../../components/icons";
import { Alert, Button, Card, ConfirmDialog, Field, Select } from "../../components/ui";
import { actionError } from "../../lib/errors";
import { formatDateTime } from "../../lib/format";
import { normalizeEmail, validateEmail } from "../../lib/validation";

// Shown only when the server returned a share list, which it does only to people who may manage the document.
export function SharingPanel({ documentId, permissions, onChanged }: { documentId: string; permissions: PermissionEntry[]; onChanged: () => void }) {
  const [email, setEmail] = useState("");
  const [level, setLevel] = useState<AccessLevel>("VIEW");
  const [confirmed, setConfirmed] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [revoking, setRevoking] = useState<PermissionEntry | null>(null);
  const [rowBusy, setRowBusy] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setMessage(null);
    const problem = validateEmail(email);
    setEmailError(problem);
    if (problem) return;
    if (!confirmed) return setMessage({ tone: "error", text: "Confirm that you have checked the recipient's identity." });

    setBusy(true);
    try {
      const result = await sharing.share(documentId, normalizeEmail(email), level);
      setMessage({ tone: "success", text: result.changed ? `Shared with ${normalizeEmail(email)} (${level === "DOWNLOAD" ? "view and download" : "view only"}).` : "No change: they already have this access." });
      setEmail("");
      setConfirmed(false);
      onChanged();
    } catch (error) {
      setMessage({ tone: "error", text: actionError(error, "Could not share the document.") });
    } finally {
      setBusy(false);
    }
  }

  async function changeLevel(entry: PermissionEntry, next: AccessLevel) {
    setMessage(null);
    setRowBusy(entry.userId);
    try {
      await sharing.share(documentId, entry.email, next);
      setMessage({ tone: "success", text: `${entry.email} now has ${next === "DOWNLOAD" ? "view and download" : "view only"} access.` });
      onChanged();
    } catch (error) {
      setMessage({ tone: "error", text: actionError(error, "Could not change access.") });
    } finally {
      setRowBusy(null);
    }
  }

  async function revoke() {
    if (!revoking) return;
    setRowBusy(revoking.userId);
    try {
      const result = await sharing.revoke(documentId, revoking.userId);
      setMessage({ tone: "success", text: result.changed ? `Access revoked for ${revoking.email}. It takes effect on their next request.` : "They no longer had access." });
      onChanged();
    } catch (error) {
      setMessage({ tone: "error", text: actionError(error, "Could not revoke access.") });
    } finally {
      setRowBusy(null);
      setRevoking(null);
    }
  }

  return (
    <Card title="Sharing">
      {message && (
        <div className="mb-4">
          <Alert tone={message.tone}>{message.text}</Alert>
        </div>
      )}

      {permissions.length === 0 ? (
        <p className="rounded-xl border border-dashed border-white/12 p-4 text-sm text-slate-600">Not shared with anyone yet.</p>
      ) : (
        <ul className="divide-y divide-white/8 rounded-xl border border-white/10 bg-black/20 px-4" aria-label="People with access">
          {permissions.map((p) => (
            <li key={p.userId} className="flex flex-wrap items-center justify-between gap-4 py-4">
              <div className="flex min-w-0 items-center gap-3">
                <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-full bg-gradient-to-br from-brand-500/40 to-violet-500/40 text-sm font-semibold text-white ring-1 ring-white/15">
                  {p.displayName.slice(0, 1).toUpperCase()}
                </span>
                <div className="min-w-0">
                  <p className="font-medium text-white">{p.displayName}</p>
                  <p className="break-all text-sm text-slate-600">{p.email}</p>
                  <p className="text-xs text-slate-500">Since {formatDateTime(p.grantedAt)}</p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <LevelBadge level={p.level} />
                <div className="w-44">
                  <Select hideLabel label={`Access for ${p.email}`} value={p.level} disabled={rowBusy === p.userId} onChange={(e) => changeLevel(p, e.target.value as AccessLevel)}>
                    <option value="VIEW">View only</option>
                    <option value="DOWNLOAD">View + Download</option>
                  </Select>
                </div>
                <Button variant="danger" disabled={rowBusy === p.userId} onClick={() => setRevoking(p)} aria-label={`Revoke access for ${p.email}`}>
                  <TrashIcon className="size-4" />
                  Revoke
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={submit} noValidate className="mt-6 space-y-4 border-t border-white/10 pt-6">
        <h3 className="font-semibold text-white">Share with someone</h3>
        <div className="grid gap-3 text-sm sm:grid-cols-2">
          <div className="rounded-xl border border-brand-400/25 bg-brand-500/8 p-3.5">
            <p className="flex items-center gap-2 font-medium text-brand-300"><EyeIcon className="size-4" /> View only</p>
            <p className="mt-1 text-xs leading-relaxed text-slate-600">Watermarked page images. The original file can never be downloaded.</p>
          </div>
          <div className="rounded-xl border border-emerald-400/25 bg-emerald-500/8 p-3.5">
            <p className="flex items-center gap-2 font-medium text-emerald-300"><DownloadIcon className="size-4" /> View + Download</p>
            <p className="mt-1 text-xs leading-relaxed text-slate-600">Everything above, plus the original file. Anything downloaded cannot be recalled.</p>
          </div>
        </div>
        <EmailVerificationWarning where="share" />
        <div className="grid gap-3 sm:grid-cols-[1fr_12rem]">
          <Field label="Recipient email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} error={emailError} />
          <Select label="Access level" value={level} onChange={(e) => setLevel(e.target.value as AccessLevel)}>
            <option value="VIEW">View only</option>
            <option value="DOWNLOAD">View + Download</option>
          </Select>
        </div>
        <label className="flex items-start gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-3 text-sm text-slate-700">
          <input type="checkbox" className="mt-0.5 size-4 accent-brand-500" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
          <span>I have confirmed that this email address belongs to the person I intend to share with.</span>
        </label>
        <Button type="submit" loading={busy}>
          Share
        </Button>
      </form>

      {revoking && (
        <ConfirmDialog
          title="Revoke access?"
          confirmLabel="Revoke access"
          busy={rowBusy === revoking.userId}
          onCancel={() => setRevoking(null)}
          onConfirm={revoke}
          message={
            <>
              <strong>{revoking.email}</strong> will lose access immediately. Anything they already downloaded stays with them.
            </>
          }
        />
      )}
    </Card>
  );
}
