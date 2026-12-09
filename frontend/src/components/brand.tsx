import { BRAND } from "@/lib/brand";

export function BrandMark({ className = "size-7" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" fill="none" className={className} aria-hidden>
      <rect x="1" y="1" width="30" height="30" rx="9" stroke="rgba(255,255,255,0.16)" />
      <path d="M9 21.5V10.5L16 16.2L23 10.5V21.5" stroke="#F0B44C" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="16" cy="23.4" r="1.5" fill="#F0B44C" />
    </svg>
  );
}

export function Brand({ subtitle }: { subtitle?: string }) {
  return (
    <div className="flex items-center gap-2.5">
      <BrandMark />
      <div className="leading-tight">
        <div className="text-[15px] font-semibold tracking-[-0.02em] text-foreground">{BRAND.name}</div>
        <div className="font-mono text-[10px] uppercase tracking-[0.16em] text-[var(--muted-2)]">
          {subtitle ?? BRAND.caption}
        </div>
      </div>
    </div>
  );
}
