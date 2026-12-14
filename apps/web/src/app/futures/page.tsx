import { Suspense } from "react";
import { FuturesWorkspace } from "@/components/futures/FuturesWorkspace";
import { AxiorLoader } from "@/components/Brand";

export const metadata = { title: "Perpetual futures" };

export default function FuturesPage() {
  return (
    <Suspense fallback={<div className="grid min-h-72 place-items-center"><AxiorLoader variant="mark" size={36} /></div>}>
      <FuturesWorkspace />
    </Suspense>
  );
}
