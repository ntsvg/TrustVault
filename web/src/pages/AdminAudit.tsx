// The global audit log, for users holding the ADMIN role. The menu link is a convenience; the server
// answers 403 (and records the attempt) to anyone else. Nothing here can create or edit an entry.
import { useCallback, useEffect, useState } from "react";
import { ApiError } from "../api/client";
import { admin } from "../api/endpoints";
import type { AdminAuditEntry, VerificationReport } from "../api/types";
import { Alert, Badge, Button, Card, EmptyState, PageHeader, Spinner } from "../components/ui";
import { actionError } from "../lib/errors";
import { ACTION_LABELS, formatDateTime, shortId } from "../lib/format";
import { OUTCOME_TONE } from "./document/AuditPanel";

export function AdminAudit() {
  const [entries, setEntries] = useState<AdminAuditEntry[] | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [more, setMore] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [report, setReport] = useState<VerificationReport | null>(null);
  const [busy, setBusy] = useState<"verify" | "anchor" | null>(null);
  const [notice, setNotice] = useState<{ tone: "success" | "error" | "info"; text: string } | null>(null);

  const load = useCallback(async (before?: string) => {
    try {
      const { entries: page } = await admin.audit(before);
      setEntries((current) => (before && current ? [...current, ...page] : page));
      setMore(page.length === 50);
      setError(null);
    } catch (e) {
      if (e instanceof ApiError && e.status === 403) setForbidden(true);
      else setError(actionError(e, "Could not load the audit log."));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function verify() {
    setBusy("verify");
    setNotice(null);
    try {
      const result = await admin.verify();
      setReport(result);
      setNotice(result.ok ? { tone: "success", text: "The audit chain and external anchors verified correctly." } : { tone: "error", text: "Verification FAILED. See the details below." });
      void load();
    } catch (e) {
      setNotice({ tone: "error", text: actionError(e, "Verification could not run.") });
    } finally {
      setBusy(null);
    }
  }

  async function anchor() {
    setBusy("anchor");
    setNotice(null);
    try {
      const result = await admin.anchor();
      setNotice({ tone: result.outcome === "SUCCESS" ? "success" : "info", text: result.outcome === "SUCCESS" ? `Anchor written for entry ${result.anchor?.seq}.` : "Nothing new to anchor." });
      void load();
    } catch (e) {
      setNotice({ tone: "error", text: actionError(e, "Could not write the anchor.") });
    } finally {
      setBusy(null);
    }
  }

  if (forbidden) return <EmptyState title="Not authorized">Only users with the ADMIN role can view the global audit log.</EmptyState>;

  return (
    <div className="space-y-5">
      <PageHeader title="Audit log" subtitle="Every recorded action on the platform, newest first. Read-only: entries can be verified, never edited." />
      <Card title="Integrity" actions={
        <div className="flex gap-2">
          <Button onClick={verify} loading={busy === "verify"}>Verify chain and anchors</Button>
          <Button variant="secondary" onClick={anchor} loading={busy === "anchor"}>Write anchor now</Button>
        </div>
      }>
        <p className="text-sm text-slate-600">
          Verification recomputes every entry's HMAC and checks the external anchors. Running it is itself recorded in the log.
          The log is tamper-evident, not tamper-proof.
        </p>
        {notice && <div className="mt-3"><Alert tone={notice.tone}>{notice.text}</Alert></div>}
        {report && (
          <dl className="mt-4 grid gap-2 text-sm sm:grid-cols-2">
            <div><dt className="text-xs uppercase text-slate-500">Chain</dt><dd><Badge tone={report.chain.ok ? "green" : "red"}>{report.chain.ok ? "OK" : "BROKEN"}</Badge> {report.chain.entries} entries, head #{report.chain.headSeq}</dd></div>
            <div><dt className="text-xs uppercase text-slate-500">Anchors</dt><dd><Badge tone={report.anchors.ok ? "green" : "red"}>{report.anchors.ok ? "OK" : "PROBLEM"}</Badge> {report.anchors.anchors} anchors{report.anchors.latestSeq ? `, latest #${report.anchors.latestSeq}` : ""}</dd></div>
            {report.chain.problem && <div className="sm:col-span-2 text-red-300">First problem at entry #{report.chain.problem.seq}: {report.chain.problem.reason}</div>}
            {report.anchors.problems.map((p) => <div key={p} className="sm:col-span-2 text-red-300">{p}</div>)}
          </dl>
        )}
      </Card>

      {error && <Alert tone="error">{error}</Alert>}
      {!error && entries === null && <Spinner label="Loading the audit log" />}
      {entries !== null && entries.length === 0 && <EmptyState title="The log is empty" />}
      {entries !== null && entries.length > 0 && (
        <Card title="Entries (newest first)">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[48rem] text-left text-sm">
              <caption className="sr-only">Global audit entries</caption>
              <thead className="border-b border-white/10 text-xs uppercase tracking-wider text-slate-500">
                <tr>
                  {["#", "When", "Action", "Outcome", "Actor", "Document", "Target", "IP", "Details"].map((h) => <th key={h} scope="col" className="py-2 pr-3">{h}</th>)}
                </tr>
              </thead>
              <tbody className="divide-y divide-white/6 align-top">
                {entries.map((e) => (
                  <tr key={e.seq}>
                    <td className="py-2 pr-3 text-slate-500">{e.seq}</td>
                    <td className="py-2 pr-3 whitespace-nowrap">{formatDateTime(e.occurredAt)}</td>
                    <td className="py-2 pr-3">{ACTION_LABELS[e.action] ?? e.action}</td>
                    <td className="py-2 pr-3"><Badge tone={OUTCOME_TONE[e.outcome]}>{e.outcome}</Badge></td>
                    <td className="py-2 pr-3 font-mono text-xs">{e.actorId ? shortId(e.actorId) : "system"}</td>
                    <td className="py-2 pr-3 font-mono text-xs">{e.documentId ? shortId(e.documentId) : "—"}</td>
                    <td className="py-2 pr-3 font-mono text-xs">{e.targetUserId ? shortId(e.targetUserId) : "—"}</td>
                    <td className="py-2 pr-3 text-xs">{e.ip ?? "—"}</td>
                    <td className="py-2">
                      <details>
                        <summary className="cursor-pointer text-brand-300">Show</summary>
                        <pre className="mt-1 max-w-xs overflow-x-auto rounded-lg bg-black/30 p-2 text-xs text-cyan-100/90">{JSON.stringify(e.metadata, null, 1)}</pre>
                        <p className="mt-1 break-all font-mono text-[10px] text-slate-500">hash {e.hash}</p>
                      </details>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {more && (
            <div className="mt-4">
              <Button variant="secondary" loading={loadingMore} onClick={async () => { setLoadingMore(true); await load(entries.at(-1)?.seq); setLoadingMore(false); }}>
                Load older entries
              </Button>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
