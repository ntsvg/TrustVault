import { useMemo } from "react";

// Pure decoration (aria-hidden, pointer-events none). All motion is CSS transform/opacity only, so it stays on the
// compositor, and the global prefers-reduced-motion rule switches it off.

function seeded(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

/** Slowly rising specks of light. Positions are generated once from a fixed seed. */
export function Particles({ count = 28, className = "" }: { count?: number; className?: string }) {
  const specks = useMemo(() => {
    const r = seeded(7);
    return Array.from({ length: count }, () => ({
      left: r() * 100,
      size: 1 + r() * 2.6,
      delay: -r() * 16,
      duration: 12 + r() * 14,
      dx: (r() - 0.5) * 80,
      o: 0.35 + r() * 0.5,
      hue: r() > 0.7 ? "#b79cff" : r() > 0.35 ? "#6aa2ff" : "#5eead4",
    }));
  }, [count]);
  return (
    <div aria-hidden className={`pointer-events-none absolute inset-0 overflow-hidden ${className}`}>
      {specks.map((p, i) => (
        <span
          key={i}
          className="absolute -bottom-4 rounded-full animate-float will-change-transform"
          style={{
            left: `${p.left}%`,
            width: p.size,
            height: p.size,
            background: p.hue,
            boxShadow: `0 0 ${p.size * 4}px ${p.hue}`,
            animationDelay: `${p.delay}s`,
            animationDuration: `${p.duration}s`,
            ["--dx" as string]: `${p.dx}px`,
            ["--o" as string]: p.o,
          }}
        />
      ))}
    </div>
  );
}

/** The signature visual: a glowing shield with a keyhole inside rotating dotted security rings. */
export function VaultVisual({ className = "" }: { className?: string }) {
  const rays = useMemo(() => Array.from({ length: 36 }, (_, i) => i * 10), []);
  const ticks = useMemo(() => Array.from({ length: 72 }, (_, i) => i * 5), []);
  return (
    <svg aria-hidden focusable="false" viewBox="0 0 600 600" className={`pointer-events-none ${className}`}>
      <defs>
        <radialGradient id="vv-core" cx="50%" cy="50%" r="50%">
          <stop offset="0" stopColor="#38e8ff" stopOpacity="0.55" />
          <stop offset="0.45" stopColor="#2f6df0" stopOpacity="0.22" />
          <stop offset="1" stopColor="#050816" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="vv-shield" x1="0" y1="0" x2="0.8" y2="1">
          <stop offset="0" stopColor="#7cf3ff" />
          <stop offset="0.5" stopColor="#2f8dff" />
          <stop offset="1" stopColor="#4a35d6" />
        </linearGradient>
        <linearGradient id="vv-face" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#5af6ff" />
          <stop offset="1" stopColor="#1f7bff" />
        </linearGradient>
        <linearGradient id="vv-ray" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#7cc4ff" stopOpacity="0" />
          <stop offset="1" stopColor="#7cc4ff" stopOpacity="0.55" />
        </linearGradient>
        <filter id="vv-glow" x="-40%" y="-40%" width="180%" height="180%">
          <feGaussianBlur stdDeviation="9" />
        </filter>
      </defs>

      <circle cx="300" cy="300" r="290" fill="url(#vv-core)" className="animate-pulse-ring" style={{ transformOrigin: "300px 300px" }} />

      {/* light rays */}
      <g stroke="url(#vv-ray)" strokeWidth="1" transform="translate(300 300)">
        {rays.map((a) => (
          <line key={a} x1="150" y1="0" x2={a % 20 === 0 ? 285 : 230} y2="0" transform={`rotate(${a})`} />
        ))}
      </g>

      {/* rotating dotted rings (the vault dial) */}
      <g className="animate-spin-slow" style={{ transformOrigin: "300px 300px" }} fill="none" strokeLinecap="round">
        <circle cx="300" cy="300" r="268" stroke="#6aa2ff" strokeOpacity="0.5" strokeWidth="2.2" strokeDasharray="0.1 9" />
        <circle cx="300" cy="300" r="244" stroke="#5eead4" strokeOpacity="0.4" strokeWidth="1.6" strokeDasharray="0.1 6" />
      </g>
      <g className="animate-spin-slower" style={{ transformOrigin: "300px 300px" }} fill="none">
        <circle cx="300" cy="300" r="214" stroke="#9cc0ff" strokeOpacity="0.28" strokeWidth="1" />
        <g stroke="#9cc0ff" strokeOpacity="0.55" strokeWidth="1.2" transform="translate(300 300)">
          {ticks.map((a) => (
            <line key={a} x1="214" y1="0" x2={a % 15 === 0 ? 198 : 207} y2="0" transform={`rotate(${a})`} />
          ))}
        </g>
        <circle cx="300" cy="300" r="186" stroke="#b79cff" strokeOpacity="0.3" strokeWidth="1" strokeDasharray="3 10" />
      </g>

      {/* shield */}
      <g transform="translate(300 300)">
        <path d="M0-132 -104-92v78c0 62 44 104 104 132 60-28 104-70 104-132v-78L0-132Z" fill="url(#vv-shield)" filter="url(#vv-glow)" opacity="0.65" />
        <path d="M0-132 -104-92v78c0 62 44 104 104 132 60-28 104-70 104-132v-78L0-132Z" fill="url(#vv-shield)" stroke="#bff6ff" strokeOpacity="0.7" strokeWidth="1.5" />
        {/* circuit traces */}
        <g fill="none" stroke="#d6fbff" strokeOpacity="0.55" strokeWidth="1.2" strokeLinecap="round">
          <path d="M-86-70h34l14 14h22" />
          <path d="M86-70H52L38-56H16" />
          <path d="M-90-30h26l16 16" />
          <path d="M90-30H64L48-14" />
          <path d="M-70 40h30l12 12" />
          <path d="M70 40H40L28 52" />
          <path d="M-40 92l16-16h10" />
          <path d="M40 92 24 76H14" />
        </g>
        <g fill="#d6fbff" fillOpacity="0.9">
          {[[-86, -70], [86, -70], [-90, -30], [90, -30], [-70, 40], [70, 40]].map(([x, y]) => (
            <circle key={`${x}${y}`} cx={x} cy={y} r="2.6" />
          ))}
        </g>
        {/* bright face with the keyhole */}
        <path d="M0-92-66-64v54c0 40 26 66 66 84 40-18 66-44 66-84v-54L0-92Z" fill="url(#vv-face)" fillOpacity="0.92" />
        <circle cx="0" cy="-18" r="19" fill="#06102b" />
        <path d="M-9-6h18l7 52h-32l7-52Z" fill="#06102b" />
      </g>
    </svg>
  );
}

/** Full-bleed atmosphere for the landing page: grid, glows, a large faint vault and rising particles. */
export function VaultBackdrop() {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
      <div className="grid-lines absolute inset-0" />
      <div className="absolute -left-32 top-0 size-[42rem] rounded-full bg-violet-glow/20 blur-[140px]" />
      <div className="absolute -right-20 top-24 size-[38rem] rounded-full bg-brand-500/25 blur-[150px]" />
      <div className="absolute left-1/3 top-1/2 h-72 w-[48rem] animate-sweep bg-gradient-to-r from-transparent via-cyan-300/10 to-transparent blur-3xl" />
      <VaultVisual className="absolute -right-40 top-1/2 hidden w-[52rem] max-w-none -translate-y-1/2 opacity-60 md:block lg:-right-24" />
      <Particles count={34} />
      <div className="absolute inset-x-0 bottom-0 h-40 bg-gradient-to-t from-page to-transparent" />
    </div>
  );
}
