"use client";
/** Public build-version indicator: links to the exact deployed commit. */
export function BuildBadge({ collapsed = false }: { collapsed?: boolean }) {
  const sha = process.env.NEXT_PUBLIC_BUILD_SHA ?? "unknown";
  const env = process.env.NEXT_PUBLIC_BUILD_ENV ?? "local";
  const short = sha.slice(0, 7);
  const href = sha === "unknown" ? undefined : `https://github.com/rishu4436/axior/commit/${sha}`;
  return (
    <a href={href} target="_blank" rel="noreferrer" data-testid="build-version" title={`Build ${sha} (${env}) · built ${process.env.NEXT_PUBLIC_BUILT_AT ?? "?"}`} className="num block truncate px-3 py-1 text-[10px] text-fg-3 hover:text-fg-2">
      {collapsed ? short.slice(0, 4) : `build ${short} · ${env}`}
    </a>
  );
}
