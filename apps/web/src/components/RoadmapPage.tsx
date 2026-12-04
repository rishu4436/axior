import { StatusBadge, type CapStatus } from "./ui";

export function RoadmapPage({ title, summary, items }: { title: string; summary: string; items: { name: string; status: CapStatus; note: string }[] }) {
  return (
    <div className="mx-auto max-w-4xl p-4 lg:p-6">
      <h1 className="text-[18px] font-semibold">{title}</h1>
      <p className="mt-1 max-w-2xl text-fg-2">{summary}</p>
      <div className="mt-5 overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface">
        <table className="w-full text-left text-[12px]">
          <thead className="border-b border-line text-fg-3">
            <tr><th className="px-4 py-2 font-medium">Capability</th><th className="px-4 py-2 font-medium">Status</th><th className="hidden px-4 py-2 font-medium md:table-cell">Notes</th></tr>
          </thead>
          <tbody>
            {items.map((i) => (
              <tr key={i.name} className="border-b border-line last:border-0">
                <td className="px-4 py-2.5 text-fg">{i.name}<div className="mt-0.5 text-fg-3 md:hidden">{i.note}</div></td>
                <td className="px-4 py-2.5"><StatusBadge status={i.status} /></td>
                <td className="hidden px-4 py-2.5 text-fg-3 md:table-cell">{i.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-[11px] text-fg-3">No controls are shown for capabilities that are not implemented. Status labels follow docs/CAPABILITY_MATRIX.md.</p>
    </div>
  );
}
