import { useState, type FormEvent } from "react";
import { sharing } from "../../api/endpoints";
import type { AdminEntry } from "../../api/types";
import { KeyIcon, TrashIcon } from "../../components/icons";
import { Alert, Badge, Button, Card, ConfirmDialog, Field } from "../../components/ui";
import { actionError } from "../../lib/errors";
import { formatDateTime } from "../../lib/format";
import { normalizeEmail, validateEmail } from "../../lib/validation";

// `isOwner` only decides which controls are OFFERED. The server lets nobody but the owner appoint or remove admins.
export function AdminsPanel({ documentId, admins, isOwner, onChanged }: { documentId: string; admins: AdminEntry[]; isOwner: boolean; onChanged: () => void }) {
  const [email, setEmail] = useState("");
  const [emailError, setEmailError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [removing, setRemoving] = useState<AdminEntry | null>(null);

  async function appoint(event: FormEvent) {
    event.preventDefault();
    setMessage(null);
    const problem = validateEmail(email);
    setEmailError(problem);
    if (problem) return;
    setBusy(true);
    try {
      const result = await sharing.appointAdmin(documentId, normalizeEmail(email));
      setMessage({ tone: "success", text: result.changed ? `${normalizeEmail(email)} can now manage this document.` : "They are already a delegated admin." });
      setEmail("");
      onChanged();
    } catch (error) {
      setMessage({ tone: "error", text: actionError(error, "Could not appoint the admin.") });
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!removing) return;
    setBusy(true);
    try {
      await sharing.removeAdmin(documentId, removing.userId);
      setMessage({ tone: "success", text: `${removing.email} is no longer a delegated admin.` });
      onChanged();
    } catch (error) {
      setMessage({ tone: "error", text: actionError(error, "Could not remove the admin.") });
    } finally {
      setBusy(false);
      setRemoving(null);
    }
  }

  return (
    <Card title="Delegated admins">
      <p className="mb-3 text-sm text-slate-600">
        A delegated admin can share, revoke access and delete this document, and read its audit history. A delegated admin
        cannot open or download the content unless you also share it with them, and cannot grant access to themselves.
      </p>
      {message && (
        <div className="mb-4">
          <Alert tone={message.tone}>{message.text}</Alert>
        </div>
      )}
      {admins.length === 0 ? (
        <p className="rounded-xl border border-dashed border-white/12 p-4 text-sm text-slate-600">No delegated admins.</p>
      ) : (
        <ul className="divide-y divide-white/8 rounded-xl border border-white/10 bg-black/20 px-4" aria-label="Delegated admins">
          {admins.map((a) => (
            <li key={a.userId} className="flex flex-wrap items-center justify-between gap-4 py-4">
              <div className="flex min-w-0 items-center gap-3">
                <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-full bg-amber-500/15 text-amber-300 ring-1 ring-amber-400/30">
                  <KeyIcon className="size-5" />
                </span>
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 font-medium text-white">
                    {a.displayName} <Badge tone="amber">Can manage</Badge>
                  </p>
                  <p className="break-all text-sm text-slate-600">{a.email}</p>
                  <p className="text-xs text-slate-500">Since {formatDateTime(a.since)}</p>
                </div>
              </div>
              {isOwner && (
                <Button variant="danger" onClick={() => setRemoving(a)} aria-label={`Remove admin ${a.email}`}>
                  <TrashIcon className="size-4" />
                  Remove
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}

      {isOwner ? (
        <form onSubmit={appoint} noValidate className="mt-6 space-y-3 border-t border-white/10 pt-6">
          <h3 className="font-semibold text-white">Appoint an admin</h3>
          <Field label="Admin's email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} error={emailError} hint="Only accounts that hold the ADMIN role can be appointed." />
          <Button type="submit" loading={busy}>
            Appoint
          </Button>
        </form>
      ) : (
        <p className="mt-4 flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.03] p-3 text-sm text-slate-600">Only the owner can appoint or remove delegated admins.</p>
      )}

      {removing && (
        <ConfirmDialog
          title="Remove this admin?"
          confirmLabel="Remove admin"
          busy={busy}
          onCancel={() => setRemoving(null)}
          onConfirm={remove}
          message={<><strong>{removing.email}</strong> will immediately lose the ability to manage this document.</>}
        />
      )}
    </Card>
  );
}
