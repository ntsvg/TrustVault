import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { describeError } from "../api/client";
import { admin, documents } from "../api/endpoints";
import type { AdminAuditEntry, DocumentSummary } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { AccessBadge } from "../components/AccessBadge";
import { DocIcon } from "../components/DocIcon";
import { GridIcon, ListIcon, UploadIcon } from "../components/icons";
import { Alert, Badge, Button, Card, EmptyState, PageHeader, Spinner, buttonClass } from "../components/ui";
import { ACTION_LABELS, formatBytes, formatDateTime, typeLabel } from "../lib/format";
import { OUTCOME_TONE } from "./document/AuditPanel";

type Filter = "all" | "owner" | "shared" | "admin";
const FILTERS: [Filter, string][] = [
  ["all", "All"],
  ["owner", "Owned by me"],
  ["shared", "Shared with me"],
  ["admin", "I administer"],
];

export function Dashboard() {
  const { user } = useAuth();
  const [items, setItems] = useState<DocumentSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [layout, setLayout] = useState<"cards" | "table">("cards");

  const load = useCallback((signal?: AbortSignal) => {
    setError(null);
    setItems(null);
    documents
      .list(signal)
      .then((r) => setItems(r.documents))
      .catch((e) => {
        if ((e as Error).name !== "AbortError") setError(describeError(e, "Could not load your documents."));
      });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [load]);

  // Newest first. Filtering is a view convenience over data the server already limited to what this user may see.
  const sorted = useMemo(() => [...(items ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt)), [items]);
  const shown = sorted.filter((d) => filter === "all" || d.access?.relationship === filter);

  return (
    <div>
      <PageHeader
        title="Your documents"
        subtitle={`Welcome back${user ? `, ${user.displayName.split(" ")[0]}` : ""}. Everything here is what the server says you may see, newest first.`}
        actions={
          <Link to="/upload" className={buttonClass("primary")}>
            <UploadIcon className="size-4" />
            Upload document
          </Link>
        }
      />

      {error && (
        <div className="space-y-3">
          <Alert tone="error">{error}</Alert>
          <Button variant="secondary" onClick={() => load()}>
            Try again
          </Button>
        </div>
      )}
      {!error && items === null && <Spinner label="Loading your documents" />}
      {!error && items !== null && items.length === 0 && (
        <EmptyState title="No documents yet" action={<Link to="/upload" className={buttonClass("primary")}>Upload your first document</Link>}>
          Documents you upload, and documents other people share with you, appear here.
        </EmptyState>
      )}

      {!error && items !== null && items.length > 0 && (
        <>
          <Stats items={items} />
          <div className="mt-8 grid gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div role="group" aria-label="Filter documents" className="flex flex-wrap gap-2">
                  {FILTERS.map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={filter === value}
                      onClick={() => setFilter(value)}
                      className={`rounded-full border px-3.5 py-1.5 text-sm font-medium transition ${
                        filter === value ? "border-brand-400/60 bg-brand-500/20 text-white shadow-[0_0_20px_-6px_rgba(61,130,246,0.9)]" : "border-white/10 bg-white/[0.03] text-slate-600 hover:border-white/25 hover:text-white"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <div role="group" aria-label="Layout" className="flex rounded-lg border border-white/10 bg-white/[0.03] p-0.5">
                  {(
                    [
                      ["cards", "Card layout", GridIcon],
                      ["table", "Table layout", ListIcon],
                    ] as const
                  ).map(([value, label, Icon]) => (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={layout === value}
                      aria-label={label}
                      onClick={() => setLayout(value)}
                      className={`grid size-8 place-items-center rounded-md transition ${layout === value ? "bg-white/12 text-white" : "text-slate-500 hover:text-white"}`}
                    >
                      <Icon className="size-4" />
                    </button>
                  ))}
                </div>
              </div>

              <div className="mt-5">
                {shown.length === 0 && <EmptyState title="Nothing in this view">No documents match this filter.</EmptyState>}
                {shown.length > 0 && layout === "cards" && (
                  <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2">
                    {shown.map((doc, i) => (
                      <li key={doc.id} className="animate-rise" style={{ animationDelay: `${Math.min(i, 8) * 40}ms` }}>
                        <Link to={`/documents/${doc.id}`} className="panel group flex h-full gap-4 rounded-2xl p-4 transition duration-200 hover:-translate-y-0.5 hover:border-brand-400/50 hover:shadow-[0_18px_50px_-20px_rgba(61,130,246,0.55)]">
                          <DocIcon mimeType={doc.mimeType} />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <span className="break-all font-medium text-white group-hover:text-brand-300">{doc.name}</span>
                              <AccessBadge access={doc.access} />
                            </div>
                            <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                              <Badge>{typeLabel(doc.mimeType)}</Badge>
                              <span>{formatBytes(doc.sizeBytes)}</span>
                              <span>
                                {doc.pageCount} {doc.pageCount === 1 ? "page" : "pages"}
                              </span>
                              <span>Uploaded {formatDateTime(doc.createdAt)}</span>
                            </div>
                          </div>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
                {shown.length > 0 && layout === "table" && (
                  <div className="panel overflow-x-auto rounded-2xl scroll-thin">
                    <table className="w-full min-w-[40rem] text-left text-sm">
                      <caption className="sr-only">Your documents, newest first</caption>
                      <thead className="border-b border-white/10 text-xs uppercase tracking-wider text-slate-500">
                        <tr>
                          {["Name", "Type", "Access", "Size", "Pages", "Uploaded"].map((h) => (
                            <th key={h} scope="col" className="px-4 py-3 font-medium">
                              {h}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/6">
                        {shown.map((doc) => (
                          <tr key={doc.id} className="transition hover:bg-white/[0.04]">
                            <td className="px-4 py-3">
                              <Link to={`/documents/${doc.id}`} className="flex items-center gap-3 font-medium text-white hover:text-brand-300">
                                <DocIcon mimeType={doc.mimeType} className="size-8" />
                                <span className="break-all">{doc.name}</span>
                              </Link>
                            </td>
                            <td className="px-4 py-3">{typeLabel(doc.mimeType)}</td>
                            <td className="px-4 py-3">
                              <AccessBadge access={doc.access} />
                            </td>
                            <td className="px-4 py-3 whitespace-nowrap">{formatBytes(doc.sizeBytes)}</td>
                            <td className="px-4 py-3">{doc.pageCount}</td>
                            <td className="px-4 py-3 whitespace-nowrap text-slate-500">{formatDateTime(doc.createdAt)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>

            <aside className="space-y-6" aria-label="Overview">
              <AccessOverview items={items} />
              {user?.role === "ADMIN" && <PlatformActivity />}
            </aside>
          </div>
        </>
      )}
    </div>
  );
}

// ---- statistics: all numbers are computed from the document list the server returned ----
function Stats({ items }: { items: DocumentSummary[] }) {
  const owned = items.filter((d) => d.access?.relationship === "owner").length;
  const shared = items.filter((d) => d.access?.relationship === "shared").length;
  const administered = items.filter((d) => d.access?.relationship === "admin").length;
  const bytes = items.reduce((sum, d) => sum + d.sizeBytes, 0);
  const pages = items.reduce((sum, d) => sum + d.pageCount, 0);
  const stats: [string, string, string][] = [
    ["Documents", String(items.length), `${pages} pages in total`],
    ["Owned by you", String(owned), "You control sharing"],
    ["Shared with you", String(shared), shared === 1 ? "1 person trusts you" : "Access granted by others"],
    ["Administered", String(administered), "Delegated management"],
    ["Storage", formatBytes(bytes), "Across everything you can see"],
  ];
  return (
    <dl className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5" aria-label="Document statistics">
      {stats.map(([label, value, note], i) => (
        <div key={label} className={`panel relative overflow-hidden rounded-2xl p-4 animate-rise ${i === 0 ? "col-span-2 md:col-span-1" : ""}`} style={{ animationDelay: `${i * 50}ms` }}>
          <div aria-hidden className="absolute -right-6 -top-6 size-20 rounded-full bg-brand-500/15 blur-2xl" />
          <dt className="text-xs font-medium uppercase tracking-wider text-slate-500">{label}</dt>
          <dd className="mt-1.5 text-2xl font-semibold tracking-tight text-white">{value}</dd>
          <dd className="mt-0.5 text-xs text-slate-500">{note}</dd>
        </div>
      ))}
    </dl>
  );
}

function AccessOverview({ items }: { items: DocumentSummary[] }) {
  const rows: [string, number, string][] = [
    ["Owned", items.filter((d) => d.access?.relationship === "owner").length, "bg-brand-500"],
    ["View only", items.filter((d) => d.access?.relationship === "shared" && d.access.level === "VIEW").length, "bg-cyan-400"],
    ["View + Download", items.filter((d) => d.access?.relationship === "shared" && d.access.level === "DOWNLOAD").length, "bg-emerald-400"],
    ["Delegated admin", items.filter((d) => d.access?.relationship === "admin").length, "bg-amber-400"],
  ];
  const total = Math.max(1, rows.reduce((s, r) => s + r[1], 0));
  return (
    <Card title="Access overview">
      <div role="img" aria-label="Share of documents by how you can access them" className="flex h-2.5 overflow-hidden rounded-full bg-white/8">
        {rows.map(([label, n, color]) => n > 0 && <span key={label} className={`${color} transition-all`} style={{ width: `${(n / total) * 100}%` }} />)}
      </div>
      <ul className="mt-4 space-y-2.5 text-sm">
        {rows.map(([label, n, color]) => (
          <li key={label} className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-2 text-slate-600">
              <span aria-hidden className={`size-2.5 rounded-full ${color}`} />
              {label}
            </span>
            <span className="font-medium text-white">{n}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

// Global admins only: the latest entries of the real audit log. Anyone else never makes this request.
function PlatformActivity() {
  const [entries, setEntries] = useState<AdminAuditEntry[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    admin
      .audit(undefined, controller.signal)
      .then((r) => setEntries(r.entries.slice(0, 6)))
      .catch((e) => (e as Error).name !== "AbortError" && setFailed(true));
    return () => controller.abort();
  }, []);
  return (
    <Card title="Recent platform activity" actions={<Link to="/admin/audit" className="text-sm text-brand-300 hover:underline">Open audit log</Link>}>
      {failed && <p className="text-sm text-slate-500">Activity is unavailable right now.</p>}
      {!failed && entries === null && <Spinner label="Loading activity" />}
      {entries?.length === 0 && <p className="text-sm text-slate-500">No activity recorded yet.</p>}
      {entries && entries.length > 0 && (
        <ol className="space-y-3">
          {entries.map((e) => (
            <li key={e.seq} className="flex items-start justify-between gap-3 text-sm">
              <div className="min-w-0">
                <p className="truncate text-slate-800">{ACTION_LABELS[e.action] ?? e.action}</p>
                <p className="text-xs text-slate-500">{formatDateTime(e.occurredAt)}</p>
              </div>
              <Badge tone={OUTCOME_TONE[e.outcome]}>{e.outcome}</Badge>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}
