import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from "react";
import { ChevronDownIcon, EyeIcon, EyeOffIcon } from "./icons";

export function Spinner({ label = "Loading" }: { label?: string }) {
  return (
    <div role="status" aria-live="polite" className="flex items-center justify-center gap-3 p-10 text-slate-600">
      <span aria-hidden className="size-5 animate-spin rounded-full border-2 border-slate-300 border-t-brand-400" />
      <span>{label}…</span>
    </div>
  );
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "danger" | "ghost";
  loading?: boolean;
};

const VARIANTS = {
  primary:
    "btn-glow bg-gradient-to-b from-brand-500 to-brand-600 text-white hover:from-brand-400 hover:to-brand-500 active:translate-y-px disabled:from-slate-300 disabled:to-slate-300 disabled:text-slate-500 disabled:shadow-none",
  secondary:
    "border border-white/12 bg-white/5 text-slate-800 hover:border-white/25 hover:bg-white/10 disabled:text-slate-400 disabled:hover:bg-white/5",
  danger:
    "border border-red-400/30 bg-red-500/10 text-red-200 hover:border-red-400/60 hover:bg-red-500/20 disabled:text-slate-400 disabled:border-white/10 disabled:bg-white/5",
  ghost: "text-slate-700 hover:bg-white/8 hover:text-white disabled:text-slate-400",
};

export const buttonClass = (variant: keyof typeof VARIANTS = "primary", extra = "") =>
  `inline-flex min-h-10 items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-all duration-200 disabled:cursor-not-allowed ${VARIANTS[variant]} ${extra}`;

export function Button({ variant = "primary", loading, children, disabled, className = "", type = "button", ...rest }: ButtonProps) {
  return (
    <button type={type} className={buttonClass(variant, className)} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>
      {loading && <span aria-hidden className="size-4 animate-spin rounded-full border-2 border-white/30 border-t-white" />}
      {children}
    </button>
  );
}

export function Alert({ tone, children, title }: { tone: "error" | "success" | "warning" | "info"; children: ReactNode; title?: string }) {
  const styles = {
    error: "border-red-400/30 bg-red-500/10 text-red-100 before:bg-red-400",
    success: "border-emerald-400/30 bg-emerald-500/10 text-emerald-100 before:bg-emerald-400",
    warning: "border-amber-400/30 bg-amber-500/10 text-amber-100 before:bg-amber-400",
    info: "border-brand-400/30 bg-brand-500/10 text-brand-50 before:bg-brand-400",
  }[tone];
  return (
    <div role={tone === "error" ? "alert" : "status"} className={`relative overflow-hidden rounded-xl border py-3 pl-5 pr-4 text-sm leading-relaxed before:absolute before:inset-y-0 before:left-0 before:w-1 ${styles}`}>
      {title && <p className="font-semibold">{title}</p>}
      <div className="opacity-90">{children}</div>
    </div>
  );
}

const inputClass = (error: boolean) =>
  `block w-full rounded-lg border bg-white/[0.04] px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 shadow-inner shadow-black/20 transition focus:border-brand-400 focus:bg-white/[0.07] focus:outline-none focus:ring-4 focus:ring-brand-500/20 ${error ? "border-red-400/70" : "border-white/12 hover:border-white/25"}`;

export function Field({ label, error, hint, type, ...rest }: InputHTMLAttributes<HTMLInputElement> & { label: string; error?: string | null; hint?: string }) {
  const id = useId();
  const [shown, setShown] = useState(false);
  const isPassword = type === "password";
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-slate-700">
        {label}
      </label>
      <div className="relative">
        <input
          id={id}
          type={isPassword && shown ? "text" : type}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
          className={`${inputClass(Boolean(error))} ${isPassword ? "pr-11" : ""}`}
          {...rest}
        />
        {isPassword && (
          <button
            type="button"
            onClick={() => setShown((v) => !v)}
            aria-pressed={shown}
            aria-label={shown ? "Hide password text" : "Show password text"}
            className="absolute inset-y-0 right-0 flex w-11 items-center justify-center text-slate-500 transition hover:text-white"
          >
            {shown ? <EyeOffIcon className="size-5" /> : <EyeIcon className="size-5" />}
          </button>
        )}
      </div>
      {hint && !error && (
        <p id={`${id}-hint`} className="mt-1.5 text-xs text-slate-500">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="mt-1.5 text-sm text-red-300">
          {error}
        </p>
      )}
    </div>
  );
}

export function Select({ label, hideLabel, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement> & { label: string; hideLabel?: boolean }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className={hideLabel ? "sr-only" : "mb-1.5 block text-sm font-medium text-slate-700"}>
        {label}
      </label>
      <div className="relative">
        <select id={id} className={`${inputClass(false)} appearance-none pr-10`} {...rest}>
          {children}
        </select>
        <ChevronDownIcon className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-slate-500" />
      </div>
    </div>
  );
}

export function Card({ title, children, actions, className = "" }: { title?: string; children: ReactNode; actions?: ReactNode; className?: string }) {
  return (
    <section className={`panel rounded-2xl p-5 sm:p-6 ${className}`}>
      {(title || actions) && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          {title && <h2 className="text-base font-semibold tracking-tight text-white">{title}</h2>}
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

const BADGES = {
  neutral: "bg-white/8 text-slate-700 ring-white/10",
  blue: "bg-brand-500/15 text-brand-300 ring-brand-400/30",
  green: "bg-emerald-500/15 text-emerald-300 ring-emerald-400/30",
  amber: "bg-amber-500/15 text-amber-300 ring-amber-400/30",
  red: "bg-red-500/15 text-red-300 ring-red-400/30",
  violet: "bg-violet-500/15 text-violet-300 ring-violet-400/30",
  navy: "bg-gradient-to-r from-brand-500/30 to-violet-500/30 text-white ring-white/20",
};

export function Badge({ tone = "neutral", children }: { tone?: keyof typeof BADGES; children: ReactNode }) {
  return <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ${BADGES[tone]}`}>{children}</span>;
}

export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="panel rounded-2xl border-dashed p-10 text-center">
      <div aria-hidden className="mx-auto mb-4 size-12 rounded-2xl bg-gradient-to-br from-brand-500/30 to-violet-500/30 ring-1 ring-white/15" />
      <h2 className="text-lg font-semibold text-white">{title}</h2>
      {children && <p className="mx-auto mt-2 max-w-md text-sm text-slate-600">{children}</p>}
      {action && <div className="mt-5 flex justify-center">{action}</div>}
    </div>
  );
}

/** Page title block used by every signed-in screen. */
export function PageHeader({ title, subtitle, actions, eyebrow }: { title: string; subtitle?: ReactNode; actions?: ReactNode; eyebrow?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {eyebrow}
        <h1 className="break-words text-2xl font-semibold tracking-tight text-white sm:text-3xl">{title}</h1>
        {subtitle && <p className="mt-1.5 max-w-2xl text-sm text-slate-600">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

// An accessible modal: focus moves in, Tab stays inside, Escape closes, focus returns on close.
export function Modal({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const focusable = () =>
      Array.from(ref.current?.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])') ?? []).filter((el) => !el.hasAttribute("disabled"));
    focusable()[0]?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      if (event.key !== "Tab") return;
      const items = focusable();
      if (items.length === 0) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      previous?.focus();
    };
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div ref={ref} role="dialog" aria-modal="true" aria-labelledby={titleId} className="w-full max-w-md glass rounded-2xl bg-surface p-6 shadow-2xl animate-rise">
        <h2 id={titleId} className="text-lg font-semibold text-white">
          {title}
        </h2>
        <div className="mt-3">{children}</div>
      </div>
    </div>
  );
}

// Every destructive action goes through this.
export function ConfirmDialog({
  title,
  message,
  confirmLabel,
  busy,
  onConfirm,
  onCancel,
}: {
  title: string;
  message: ReactNode;
  confirmLabel: string;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal title={title} onClose={onCancel}>
      <div className="text-sm text-slate-700">{message}</div>
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="secondary" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
        <Button variant="danger" onClick={onConfirm} loading={busy}>
          {confirmLabel}
        </Button>
      </div>
    </Modal>
  );
}
