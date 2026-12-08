import { useId } from "react";

/**
 * BabyGecko mark: an original, minimal gecko seen from above (head, body, four splayed feet, curled tail) in AXIOR blue with a mint eye.
 * Drawn for AXIOR; not derived from CoinGecko's logo.
 */
export function GeckoMark({ size = 20, className, title = "BabyGecko" }: { size?: number; className?: string; title?: string }) {
  const id = useId().replace(/:/g, "");
  return (
    <svg viewBox="0 0 32 32" width={size} height={size} className={className} role="img" aria-label={title}>
      <defs>
        <linearGradient id={`${id}g`} x1="6" y1="4" x2="26" y2="28" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#3D6BFF" />
          <stop offset="1" stopColor="#2A1BB8" />
        </linearGradient>
      </defs>
      <rect x="1" y="1" width="30" height="30" rx="9" fill={`url(#${id}g)`} />
      <g fill="none" stroke="#fff" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
        {/* body and curled tail */}
        <path d="M16 9.2v8.6c0 2.6-1.4 4.5-3.6 5.3-1.9.7-3.6-.3-3.4-1.9.2-1.3 1.7-1.6 2.4-.7" />
        {/* front legs */}
        <path d="M16 12.2l-3.6-1.7-.9-2M16 12.2l3.6-1.7.9-2" />
        {/* back legs */}
        <path d="M16 17l-3.3 1.7-.6 2M16 17l3.3 1.7.6 2" />
      </g>
      <ellipse cx="16" cy="7.4" rx="2.6" ry="2.3" fill="#fff" />
      <circle cx="16" cy="7.1" r="0.95" fill="#14D4A4" />
    </svg>
  );
}
