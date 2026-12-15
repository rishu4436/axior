import { catalysts } from "@/server/intel/catalyst-feed";
import { badRequest, ok } from "@/server/respond";
export const dynamic = "force-dynamic";
export async function GET(_req: Request, { params }: { params: Promise<{ coin: string }> }) {
  const { coin } = await params;
  if (!/^[a-z0-9-]{1,80}$/.test(coin)) return badRequest("Invalid CoinGecko ID");
  const feed = await catalysts(coin);
  return ok(
    feed,
    { source: "Project and issuer sources", fetchedAt: feed.checkedAt },
    { sMaxAge: feed.unavailable.length ? 60 : 900 },
  );
}
