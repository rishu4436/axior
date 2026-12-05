import { AxiorLoader } from "@/components/Brand";

export default function Loading() {
  return (
    <div className="flex h-full min-h-[50vh] items-center justify-center">
      <AxiorLoader variant="lockup" size={48} label="Loading AXIOR" />
    </div>
  );
}
