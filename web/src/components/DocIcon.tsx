import { ImageIcon, PdfIcon } from "./icons";

/** File-type tile: PDF gets a red-violet tint, images a blue-cyan one. */
export function DocIcon({ mimeType, className = "size-11" }: { mimeType: string; className?: string }) {
  const pdf = mimeType === "application/pdf";
  return (
    <span aria-hidden className={`grid shrink-0 place-items-center rounded-xl ring-1 ring-inset ring-white/10 ${className} ${pdf ? "bg-gradient-to-br from-rose-500/25 to-violet-500/25 text-rose-200" : "bg-gradient-to-br from-cyan-400/25 to-brand-500/25 text-cyan-200"}`}>
      {pdf ? <PdfIcon className="size-1/2" /> : <ImageIcon className="size-1/2" />}
    </span>
  );
}
