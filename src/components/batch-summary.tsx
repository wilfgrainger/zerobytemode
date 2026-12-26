import { formatBytes, sizeChange } from "./compressor/format";
import { CompletedItem, ImageItem } from "./compressor/types";

/** The whole batch in two figures, beside the settings on wide screens. */
export function BatchSummary({ items, completed }: { items: ImageItem[]; completed: CompletedItem[] }) {
  if (!items.length) return null;
  const queued = items.reduce((sum, item) => sum + item.file.size, 0);
  const input = completed.reduce((sum, item) => sum + item.file.size, 0);
  const output = completed.reduce((sum, item) => sum + item.outputSize, 0);
  const change = completed.length ? sizeChange(input, output) : null;

  return (
    <div className="mt-4 hidden border-t-2 border-ink pt-3 lg:block">
      <p className="text-[16px] font-semibold">Batch</p>
      <p className="edge mt-1 text-[34px] leading-10">{formatBytes(completed.length ? output : queued)}</p>
      <p className="text-[14px] leading-5 text-muted">
        {change
          ? `From ${formatBytes(input)}, ${change.words}.`
          : `${items.length} file${items.length === 1 ? "" : "s"} waiting to be compressed.`}
      </p>
    </div>
  );
}
