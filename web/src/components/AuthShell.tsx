import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { Logo } from "./Layout";
import { Particles, VaultVisual } from "./Vault";
import { CheckIcon } from "./icons";

const POINTS = ["Private storage. No public or signed links.", "View-only pages are watermarked with your identity.", "Revoke access and the next request is refused.", "Every action lands in a tamper-evident audit log."];

/** Split sign-in layout: the form on a glowing panel at the left, the vault at the right. */
export function AuthShell({ title, subtitle, children }: { title: string; subtitle: ReactNode; children: ReactNode }) {
  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden px-3 py-8 sm:px-6">
      <div aria-hidden className="pointer-events-none absolute inset-0">
        <div className="grid-lines absolute inset-0 opacity-60" />
        <div className="absolute -left-24 top-10 size-[34rem] rounded-full bg-cyan-400/10 blur-[130px]" />
        <div className="absolute -right-24 bottom-0 size-[34rem] rounded-full bg-violet-glow/15 blur-[140px]" />
      </div>

      <div className="relative grid w-full max-w-6xl overflow-hidden rounded-[1.75rem] border border-white/12 bg-surface shadow-[0_40px_120px_-30px_rgba(0,0,0,0.9),0_0_0_1px_rgba(61,130,246,0.12)] animate-rise lg:min-h-[42rem] lg:grid-cols-[minmax(0,26rem)_1fr] xl:grid-cols-[minmax(0,30rem)_1fr]">
        {/* form side */}
        <div className="relative z-10 flex flex-col justify-center overflow-hidden px-6 py-10 sm:px-10">
          <div aria-hidden className="pointer-events-none absolute -left-24 -top-24 size-80 rounded-full bg-cyan-400/25 blur-[90px]" />
          <div aria-hidden className="pointer-events-none absolute -bottom-32 -right-16 size-80 rounded-full bg-brand-500/35 blur-[100px]" />
          <div className="relative">
            <Link to="/" aria-label="TrustVault home" className="mb-10 inline-block">
              <Logo light />
            </Link>
            <h1 className="text-3xl font-semibold tracking-tight text-white sm:text-4xl">{title}</h1>
            <p className="mt-2 text-sm text-slate-600">{subtitle}</p>
            <div className="mt-7">{children}</div>
          </div>
        </div>

        {/* vault side (decorative; hidden on small screens so the form stays first) */}
        <div className="relative hidden overflow-hidden border-l border-white/10 bg-gradient-to-br from-[#06122b] via-[#050b1e] to-[#0a0724] lg:block">
          <Particles count={26} />
          <VaultVisual className="absolute left-1/2 top-1/2 w-[135%] max-w-none -translate-x-1/2 -translate-y-1/2" />
          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#050816] via-[#050816]/85 to-transparent p-8 pt-24">
            <ul className="mx-auto grid max-w-md gap-2.5 text-sm text-slate-700">
              {POINTS.map((p) => (
                <li key={p} className="flex items-start gap-2.5">
                  <CheckIcon className="mt-0.5 size-4 shrink-0 text-cyan-300" />
                  {p}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
