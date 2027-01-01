import { useCreativeUrl } from "@/hooks/use-advertiser";
import { AD_SDK_SOURCE } from "@/lib/ad-sdk-source";
import { nativeLayout, type NativeText } from "@/lib/native-ad";
import { cn } from "@/lib/utils";

/**
 * Shows a native ad exactly as the publisher SDK draws it: same markup, and
 * the SDK's own stylesheet (read from ad-sdk-source.ts, scoped to .tmpv), so
 * the preview can't drift from what visitors see.
 */
const SCOPED_CSS = (() => {
  const match = AD_SDK_SOURCE.match(/var NCSS="([^"]+)"/);
  if (!match) return "";
  return match[1]!
    .split("}")
    .filter((rule) => rule.includes("{"))
    .map((rule) => {
      const [selectors, body] = rule.split("{");
      return `${selectors!
        .split(",")
        .map((sel) => `.tmpv ${sel.trim()}`)
        .join(",")}{${body}}`;
    })
    .join("");
})();

export function NativeAdCard({
  imageUrl,
  logoUrl,
  text,
  width,
  height,
}: {
  imageUrl: string | null;
  logoUrl: string | null;
  text: NativeText;
  width: number | null;
  height: number | null;
}) {
  const layout = nativeLayout(width, height);
  const cls = layout === "strip" ? "ns" : layout === "tall" ? "nt" : "nk";
  const fixed = Boolean(width && height);
  const showDescription = Boolean(text.description) && !(layout === "strip" && (height ?? 0) < 90);
  const cta = <span className="c">{text.cta || "Learn More"}</span>;
  return (
    <span
      className={cn("n", cls, fixed && "f")}
      style={fixed ? { width: `${width}px`, height: `${height}px` } : undefined}
      aria-label="Ad preview"
    >
      {imageUrl ? <img className="i" src={imageUrl} alt="" /> : <span className="i" />}
      <span className="t">
        <span className="b">
          {logoUrl ? <img className="l" src={logoUrl} alt="" /> : null}
          <span className="a">Ad</span>
          {text.brand ? <span>{text.brand}</span> : null}
        </span>
        <span className="h">{text.headline}</span>
        {showDescription ? <span className="d">{text.description}</span> : null}
        {layout === "strip" ? null : cta}
      </span>
      {layout === "strip" ? cta : null}
    </span>
  );
}

const SIZES: Array<{ label: string; width: number | null; height: number | null }> = [
  { label: "300 × 250", width: 300, height: 250 },
  { label: "320 × 50 (mobile)", width: 320, height: 50 },
  { label: "728 × 90 (leaderboard)", width: 728, height: 90 },
  { label: "160 × 600 (skyscraper)", width: 160, height: 600 },
  { label: "Responsive (in an article)", width: null, height: null },
];

/** The same native ad in the main ad-space sizes. */
export function NativeAdPreview({
  imageAssetId,
  logoAssetId,
  text,
  sizes = "all",
  className,
}: {
  imageAssetId: string | null;
  logoAssetId: string | null;
  text: NativeText;
  sizes?: "all" | "compact";
  className?: string;
}) {
  const image = useCreativeUrl(imageAssetId);
  const logo = useCreativeUrl(logoAssetId);
  const shown =
    sizes === "compact" ? SIZES.filter((s) => s.width !== 728 && s.width !== 160) : SIZES;
  return (
    <div className={cn("tmpv space-y-3", className)}>
      <style>{SCOPED_CSS}</style>
      {shown.map((size) => (
        <div key={size.label} className="space-y-1">
          <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
            {size.label}
          </p>
          <div className="overflow-x-auto">
            <NativeAdCard
              imageUrl={image.data?.url ?? null}
              logoUrl={logo.data?.url ?? null}
              text={text}
              width={size.width}
              height={size.height}
            />
          </div>
        </div>
      ))}
    </div>
  );
}
