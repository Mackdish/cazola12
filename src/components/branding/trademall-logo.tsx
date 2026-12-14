export function TradeMallLogo({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2.5 ${className}`}>
      <img
        src="/brand/trademall-mark.svg"
        alt=""
        aria-hidden="true"
        width={44}
        height={32}
        className="h-8 w-auto shrink-0"
        decoding="async"
      />
      <span className="text-sm font-semibold tracking-tight">TradeMall</span>
    </span>
  );
}
