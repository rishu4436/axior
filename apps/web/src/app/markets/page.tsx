import { Suspense } from "react";
import { MarketsView } from "@/components/markets/MarketsView";
export const metadata = { title: "Markets" };
export default function Page() {
  return (
    <Suspense>
      <MarketsView />
    </Suspense>
  );
}
