import { useCallback, useEffect, useState } from "react";
import { documents } from "../../api/endpoints";
import type { AuditOutcome, DocumentAuditEntry } from "../../api/types";
import { useAuth } from "../../auth/AuthContext";
import { Alert, Badge, Button, Card, Spinner } from "../../components/ui";
import { actionError } from "../../lib/errors";
import { ACTION_LABELS, formatDateTime, shortId } from "../../lib/format";

export const OUTCOME_TONE: Record<AuditOutcome, "green" | "red" | "amber" | "neutral"> = { SUCCESS: "green", DENIED: "red", FAILED: "amber", NOOP: "neutral" };
// Dot colour on the timeline. Colour is never the only signal: every entry also carries its outcome as text.
const DOT: Record<AuditOutcome, string> = {
  SUCCESS: "bg-emerald-400 shadow-[0_0_12px_rgba(52,211,153,0.8)]",
  DENIED: "bg-red-400 shadow-[0_0_12px_rgba(248,113,113,0.8)]",
  FAILED: "bg-amber-400 shadow-[0_0_12px_rgba(251,191,36,0.8)]",
  NOOP: "bg-slate-400",
};

// Read-only. Entries come from the server's tamper-evident log; this page cannot create or change one.
export function AuditPanel({ documentId }: { documentId: string }) {
  const { user } = useAuth();
  const [entries, setEntries] = useState<DocumentAuditEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    (signal?: AbortSignal) => {
      setError(null);
      documents
        .trail(documentId, signal)
        .then((r) => setEntries(r.entries))
        .catch((e) => {
          if ((e as Error).name !== "AbortError") setError(actionError(e, "Could not load the audit history."));
        });
    },
    [documentId],
  );

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const who = (id: string | null) => (id === null ? "—" : id === user?.id ? "You" : `User ${shortId(id)}`);

  return (
    <Card title="Audit history" actions={<Button variant="secondary" onClick={() => load()}>Refresh</Button>}>
      {error && <Alert tone="error">{error}</Alert>}
      {!error && entries === null && <Spinner label="Loading audit history" />}
      {entries !== null && entries.length === 0 && <p className="text-sm text-slate-600">No entries yet.</p>}
      {entries !== null && entries.length > 0 && (
        <ol className="relative space-y-1 before:absolute before:bottom-3 before:left-[0.4rem] before:top-3 before:w-px before:bg-gradient-to-b before:from-brand-400/50 before:to-transparent" aria-label="Audit entries for this document, newest first">
          {entries.map((e) => (
            <li key={e.seq} className="relative pl-8">
              <span aria-hidden className={`absolute left-0 top-5 size-3.5 rounded-full ring-4 ring-surface ${DOT[e.outcome]}`} />
              <div className="rounded-xl px-3 py-3 transition hover:bg-white/[0.04]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-medium text-white">{ACTION_LABELS[e.action] ?? e.action}</p>
                  <Badge tone={OUTCOME_TONE[e.outcome]}>{e.outcome}</Badge>
                </div>
                <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-slate-500">
                  <time dateTime={e.occurredAt}>{formatDateTime(e.occurredAt)}</time>
                  <span>
                    By <span className="text-slate-700">{who(e.actorId)}</span>
                  </span>
                  {e.targetUserId && (
                    <span>
                      Affected <span className="text-slate-700">{who(e.targetUserId)}</span>
                    </span>
                  )}
                  <span className="font-mono">#{e.seq}</span>
                </p>
              </div>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}
