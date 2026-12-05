import geo from "@/brand/geometry.json";
import { useId } from "react";

type Variant = "gradient" | "mono";
type LogoVariant = "mark" | "lockup";

/** AXIOR mark rendered from the same geometry as /public/brand SVGs. */
export function AxiorMark({ size = 24, variant = "gradient", className, title = "AXIOR" }: { size?: number; variant?: Variant; className?: string; title?: string }) {
  const id = useId().replace(/:/g, "");
  const [x, y, w, h] = geo.markViewBox as [number, number, number, number];
  const fillA = variant === "gradient" ? `url(#${id}ga)` : "currentColor";
  const fillS = variant === "gradient" ? `url(#${id}gs)` : "currentColor";
  return (
    <svg viewBox={`${x} ${y} ${w} ${h}`} width={(size * w) / h} height={size} className={className} role="img" aria-label={title}>
      <defs>
        <linearGradient id={`${id}ga`} x1="20" y1="0" x2="95" y2={geo.height} gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#2F6BFF" />
          <stop offset=".55" stopColor="#2563FF" />
          <stop offset="1" stopColor="#2A1BB8" />
        </linearGradient>
        <linearGradient id={`${id}gs`} x1="0" y1={geo.height} x2="103" y2="31" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#2A1BB8" />
          <stop offset=".6" stopColor="#2B3FE6" />
          <stop offset="1" stopColor="#3D6BFF" />
        </linearGradient>
        <clipPath id={`${id}c`}>
          <rect x="44" y="-2" width="70" height="92" />
        </clipPath>
        <mask id={`${id}k`} maskUnits="userSpaceOnUse" x="-2" y="-2" width="110" height="92">
          <rect x="-2" y="-2" width="110" height="92" fill="#fff" />
          <g clipPath={`url(#${id}c)`}>
            <path d={geo.swoosh} fill="#000" stroke="#000" strokeWidth={geo.gap * 2} strokeLinejoin="round" />
          </g>
        </mask>
      </defs>
      <path d={geo.aPath} fill={fillA} mask={`url(#${id}k)`} />
      <path d={geo.swoosh} fill={fillS} />
    </svg>
  );
}

export function AxiorWordmark({ height = 14, className }: { height?: number; className?: string }) {
  return (
    <svg viewBox={`0 0 ${geo.wordWidth} ${geo.capHeight}`} height={height} width={(height * geo.wordWidth) / geo.capHeight} className={className} role="img" aria-label="AXIOR" fill="currentColor" fillRule="evenodd">
      {geo.wordPaths.map((d, i) => (
        <path key={i} d={d} />
      ))}
    </svg>
  );
}

export function AxiorLockup({ height = 22, className }: { height?: number; className?: string }) {
  return (
    <span className={`inline-flex items-end gap-[0.42em] ${className ?? ""}`} style={{ fontSize: height }}>
      <AxiorMark size={height} />
      <AxiorWordmark height={height * 0.62} className="text-fg" />
    </span>
  );
}

/** Shared logo entry point. Use lockup where there is room, mark where space is tight. */
export function AxiorLogo({ variant = "lockup", height = 22, className, title = "AXIOR" }: { variant?: LogoVariant; height?: number; className?: string; title?: string }) {
  if (variant === "mark") return <AxiorMark size={height} className={className} title={title} />;
  return <AxiorLockup height={height} className={className} />;
}

/**
 * Loading indicator built from the real brand mark (or lockup), never a ghost outline.
 * A soft glow/scale pulse is allowed; the complete mark stays fully opaque.
 */
export function AxiorLoader({ size = 40, label = "Loading", variant = "lockup" }: { size?: number; label?: string; variant?: LogoVariant }) {
  return (
    <span role="status" aria-label={label} data-testid="axior-loader" className="inline-flex flex-col items-center gap-2 text-fg-3">
      <span className="axior-loader">
        <AxiorLogo variant={variant} height={size} />
      </span>
    </span>
  );
}
