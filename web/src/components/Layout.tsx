import { useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "../auth/AuthContext";
import { CloseIcon, FolderIcon, LogIcon, MenuIcon, ShieldIcon, UploadIcon, UserIcon } from "./icons";
import { Badge, buttonClass } from "./ui";

export function Logo({ light }: { light?: boolean }) {
  return (
    <span className={`inline-flex items-center gap-2.5 text-lg font-semibold tracking-tight ${light ? "text-white" : "text-slate-900"}`}>
      <span className="relative grid size-8 place-items-center rounded-lg bg-gradient-to-br from-cyan-300 via-brand-500 to-violet-500 text-white shadow-[0_0_24px_-4px_rgba(61,130,246,0.9)]">
        <ShieldIcon className="size-[1.15rem]" />
      </span>
      TrustVault
    </span>
  );
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join("") || "?";

const navClass = ({ isActive }: { isActive: boolean }) =>
  `group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors ${
    isActive ? "bg-gradient-to-r from-brand-500/20 to-violet-500/10 text-white ring-1 ring-inset ring-white/10" : "text-slate-600 hover:bg-white/5 hover:text-white"
  }`;

function NavItem({ to, icon, children }: { to: string; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <NavLink to={to} className={navClass} end={to === "/dashboard"}>
      {({ isActive }) => (
        <>
          {isActive && <span aria-hidden className="absolute -left-3 top-2 bottom-2 w-1 rounded-full bg-gradient-to-b from-cyan-300 to-brand-500 shadow-[0_0_12px_rgba(61,130,246,0.9)]" />}
          <span className="text-slate-500 transition-colors group-hover:text-brand-300 group-[.active]:text-brand-300">{icon}</span>
          {children}
        </>
      )}
    </NavLink>
  );
}

// Shell for signed-in pages: sidebar + top bar.
export function AppLayout() {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const location = useLocation();
  useEffect(() => setOpen(false), [location.pathname]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[17rem_minmax(0,1fr)]">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-[60] focus:rounded-lg focus:bg-surface focus:px-3 focus:py-2 focus:text-white">
        Skip to content
      </a>

      {open && <div aria-hidden className="fixed inset-0 z-30 bg-black/60 backdrop-blur-sm lg:hidden" onClick={() => setOpen(false)} />}

      <aside
        id="sidebar"
        className={`${open ? "flex" : "hidden"} fixed inset-y-0 left-0 z-40 w-72 flex-col border-r border-white/8 bg-[#070d20]/95 px-4 py-5 backdrop-blur-xl lg:sticky lg:top-0 lg:flex lg:h-screen lg:w-auto lg:bg-[#070d20]/70`}
      >
        <div className="flex items-center justify-between px-2">
          <Link to="/dashboard" aria-label="TrustVault dashboard">
            <Logo light />
          </Link>
          <button type="button" onClick={() => setOpen(false)} aria-label="Close navigation" className="grid size-9 place-items-center rounded-lg text-slate-600 hover:bg-white/8 lg:hidden">
            <CloseIcon className="size-5" />
          </button>
        </div>

        <nav aria-label="Main" className="mt-8 flex flex-1 flex-col gap-1.5 pl-3">
          <p className="mb-1 px-3 text-[0.68rem] font-semibold uppercase tracking-[0.14em] text-slate-400">Vault</p>
          <NavItem to="/dashboard" icon={<FolderIcon className="size-5" />}>
            Documents
          </NavItem>
          <NavItem to="/upload" icon={<UploadIcon className="size-5" />}>
            Upload
          </NavItem>
          {/* A convenience only: the audit endpoints check the role again on the server. */}
          {user?.role === "ADMIN" && (
            <NavItem to="/admin/audit" icon={<LogIcon className="size-5" />}>
              Audit log
            </NavItem>
          )}
          <p className="mb-1 mt-6 px-3 text-[0.68rem] font-semibold uppercase tracking-[0.14em] text-slate-400">Account</p>
          <NavItem to="/profile" icon={<UserIcon className="size-5" />}>
            Profile
          </NavItem>
        </nav>

        <div className="mt-4 rounded-2xl border border-white/10 bg-white/[0.04] p-3.5">
          <div className="flex items-center gap-3">
            <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-full bg-gradient-to-br from-brand-500 to-violet-500 text-sm font-semibold text-white">
              {initials(user?.displayName ?? "")}
            </span>
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-white">{user?.displayName}</p>
              <div className="mt-0.5">
                <Badge tone={user?.role === "ADMIN" ? "amber" : "neutral"}>{user?.role === "ADMIN" ? "Global admin" : "Member"}</Badge>
              </div>
            </div>
          </div>
          <p className="mt-3 text-[0.7rem] leading-snug text-slate-500">Every request is authorized by the server. Pages you view are watermarked with your identity.</p>
        </div>
      </aside>

      <div className="flex min-w-0 flex-col">
        <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-white/8 bg-page/70 px-4 py-3 backdrop-blur-xl sm:px-8">
          <button
            type="button"
            onClick={() => setOpen(true)}
            aria-label="Open navigation"
            aria-expanded={open}
            aria-controls="sidebar"
            className="grid size-10 place-items-center rounded-lg border border-white/10 bg-white/5 text-slate-700 hover:bg-white/10 lg:hidden"
          >
            <MenuIcon className="size-5" />
          </button>
          <p className="hidden items-center gap-2 rounded-full border border-emerald-400/25 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-300 sm:inline-flex">
            <span aria-hidden className="size-1.5 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]" />
            Encrypted session · signs out after 30 min idle
          </p>
          <div className="ml-auto flex items-center gap-2">
            <Link to="/profile" aria-label={`Account: ${user?.displayName ?? ""}`} className="grid size-9 place-items-center rounded-full bg-gradient-to-br from-brand-500 to-violet-500 text-xs font-semibold text-white ring-2 ring-white/10 transition hover:ring-white/30">
              <span aria-hidden>{initials(user?.displayName ?? "")}</span>
            </Link>
          </div>
        </header>
        <main id="main" className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}

// Shell for the public landing page (login and register use their own full-screen layout).
export function PublicLayout() {
  const { status } = useAuth();
  return (
    <div className="relative flex min-h-screen flex-col">
      <header className="absolute inset-x-0 top-0 z-20">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-5 sm:px-6">
          <Link to="/" aria-label="TrustVault home">
            <Logo light />
          </Link>
          <nav aria-label="Account" className="flex items-center gap-2">
            {status === "authenticated" ? (
              <Link to="/dashboard" className={buttonClass("primary")}>
                Dashboard
              </Link>
            ) : (
              <>
                <Link to="/login" className={buttonClass("ghost")}>
                  Log in
                </Link>
                <Link to="/register" className={buttonClass("primary")}>
                  Register
                </Link>
              </>
            )}
          </nav>
        </div>
      </header>
      <main id="main" className="flex-1">
        <Outlet />
      </main>
    </div>
  );
}
