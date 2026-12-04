import Link from "next/link";
export default function NotFound() {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 p-10 text-center">
      <p className="text-[15px] font-semibold">Not found</p>
      <p className="text-fg-3">This market or page does not exist in AXIOR&apos;s verified registry.</p>
      <Link className="mt-2 text-brand-fg hover:underline" href="/markets">Browse markets</Link>
    </div>
  );
}
