import { NextResponse } from "next/server";
export const dynamic = "force-dynamic";

/** Public build identity. Values are inlined at build time from Vercel system env (or local git). */
export function GET() {
  return NextResponse.json(
    {
      ok: true,
      data: {
        commit: process.env.NEXT_PUBLIC_BUILD_SHA ?? "unknown",
        shortCommit: (process.env.NEXT_PUBLIC_BUILD_SHA ?? "unknown").slice(0, 7),
        ref: process.env.NEXT_PUBLIC_BUILD_REF ?? "local",
        environment: process.env.NEXT_PUBLIC_BUILD_ENV ?? "local",
        builtAt: process.env.NEXT_PUBLIC_BUILT_AT ?? null,
        deploymentId: process.env.VERCEL_DEPLOYMENT_ID ?? null,
        repository: "https://github.com/rishu4436/axior",
      },
    },
    { headers: { "cache-control": "no-store" } },
  );
}
