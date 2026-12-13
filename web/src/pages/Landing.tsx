import { Link } from "react-router-dom";
import { buttonClass } from "../components/ui";
import { useAuth } from "../auth/AuthContext";
import { VaultBackdrop } from "../components/Vault";
import { ClockIcon, DownloadIcon, EyeIcon, LockIcon, LogIcon, ShieldIcon } from "../components/icons";

const FEATURES = [
  [LockIcon, "Private by design", "Files live in private storage. There are no public links and no long-lived signed URLs; every byte passes through an authorized request."],
  [EyeIcon, "View is not Download", "Viewers see watermarked page images rendered by the server. Only people you explicitly allow can download the original."],
  [ClockIcon, "Revoke instantly", "When you revoke access, the very next request is refused. Pages are rechecked every time they are fetched."],
  [LogIcon, "Tamper-evident audit", "Every share, view, download and denial is written to a hash-chained log that can be verified and anchored outside the database."],
] as const;

const STEPS = [
  ["Upload", "PDF, PNG or JPEG. The server inspects what the file really is and stores it privately."],
  ["Share by email", "Choose View only or View + Download for each person, and confirm who they are."],
  ["Stay in control", "Change or revoke access at any moment and read exactly who did what."],
] as const;

export function Landing() {
  const { status } = useAuth();
  return (
    <>
      <section className="relative isolate overflow-hidden">
        <VaultBackdrop />
        <div className="relative mx-auto max-w-6xl px-4 pb-28 pt-36 sm:px-6 sm:pb-40 sm:pt-44">
          <p className="inline-flex items-center gap-2 rounded-full border border-white/12 bg-white/5 px-3.5 py-1.5 text-xs font-medium text-brand-300 backdrop-blur">
            <ShieldIcon className="size-4" /> Secure document sharing with revocable access
          </p>
          <h1 className="mt-6 max-w-3xl text-5xl font-semibold leading-[1.04] tracking-tight sm:text-6xl lg:text-7xl">
            <span className="text-gradient">Share sensitive documents without losing control of them.</span>
          </h1>
          <p className="mt-6 max-w-xl text-lg leading-relaxed text-slate-600">
            TrustVault lets you share PDFs and images with people you choose, decide whether they may only view or also download, take
            access back at any moment, and see exactly who did what.
          </p>
          <div className="mt-9 flex flex-wrap gap-3">
            {status === "authenticated" ? (
              <Link to="/dashboard" className={buttonClass("primary", "!min-h-12 !px-7 !text-base")}>
                Go to your documents
              </Link>
            ) : (
              <>
                <Link to="/register" className={buttonClass("primary", "!min-h-12 !px-7 !text-base")}>
                  Create an account
                </Link>
                <Link to="/login" className={buttonClass("secondary", "!min-h-12 !px-7 !text-base")}>
                  Sign in to your vault
                </Link>
              </>
            )}
          </div>
          <dl className="mt-14 grid max-w-2xl grid-cols-3 gap-4 border-t border-white/10 pt-6 text-sm">
            {[
              ["10 MB", "per file"],
              ["50", "PDF pages max"],
              ["0", "public links"],
            ].map(([n, l]) => (
              <div key={l}>
                <dt className="sr-only">{l}</dt>
                <dd className="text-2xl font-semibold text-white sm:text-3xl">{n}</dd>
                <dd className="text-slate-500">{l}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 py-20 sm:px-6" aria-labelledby="features">
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-brand-400">What you get</p>
        <h2 id="features" className="mt-2 max-w-2xl text-3xl font-semibold tracking-tight text-white sm:text-4xl">
          Security you can verify, not just promises.
        </h2>
        <ul className="mt-10 grid gap-4 sm:grid-cols-2">
          {FEATURES.map(([Icon, title, text]) => (
            <li key={title} className="panel group relative overflow-hidden rounded-2xl p-6 transition duration-300 hover:-translate-y-0.5 hover:border-brand-400/40">
              <div aria-hidden className="pointer-events-none absolute -right-10 -top-10 size-40 rounded-full bg-brand-500/10 blur-3xl transition group-hover:bg-brand-500/20" />
              <span className="grid size-11 place-items-center rounded-xl bg-gradient-to-br from-brand-500/25 to-violet-500/25 text-brand-300 ring-1 ring-white/10">
                <Icon className="size-5" />
              </span>
              <h3 className="mt-4 text-lg font-semibold text-white">{title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">{text}</p>
            </li>
          ))}
        </ul>
      </section>

      <section className="mx-auto max-w-6xl px-4 pb-24 sm:px-6" aria-labelledby="how">
        <h2 id="how" className="text-2xl font-semibold tracking-tight text-white">
          How it works
        </h2>
        <ol className="mt-6 grid gap-4 md:grid-cols-3">
          {STEPS.map(([title, text], i) => (
            <li key={title} className="relative rounded-2xl border border-white/10 bg-white/[0.03] p-6">
              <span className="text-gradient text-4xl font-semibold">{String(i + 1).padStart(2, "0")}</span>
              <h3 className="mt-2 font-semibold text-white">{title}</h3>
              <p className="mt-1.5 text-sm text-slate-600">{text}</p>
            </li>
          ))}
        </ol>
        <p className="mt-10 flex items-center gap-2 text-sm text-slate-500">
          <DownloadIcon className="size-4" /> PDF, PNG and JPEG, up to 10 MB and 50 PDF pages per file.
        </p>
      </section>
    </>
  );
}
