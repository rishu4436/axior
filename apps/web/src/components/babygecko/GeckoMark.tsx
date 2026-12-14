/** Original headset mascot, shared with the downloadable brand asset. */
export function GeckoMark({ size = 20, className = "", title = "BabyGecko" }: { size?: number; className?: string; title?: string }) {
  return <img alt={title} width={size} height={size} className={`gecko-mark shrink-0 ${className}`} draggable={false} src="/brand/babygecko.svg" />;
}
