import { formatBytes } from "./compressor/format";
import { CompletedItem, ImageItem } from "./compressor/types";
import { Frame } from "./frame";
import { ToIcon } from "./icons";

interface FilmStripProps {
  items: ImageItem[];
  completed: CompletedItem[];
  onPreview: (id: string, opener: HTMLElement) => void;
  onDownload: (item: ImageItem) => void;
  onRemove: (id: string) => void;
}

/** Unexposed film at the end of an uneven row, so the sprocket rails run edge to edge. */
function BlankFilm({ count }: { count: number }) {
  const two = count % 2;
  const three = count % 3;
  return (
    <li
      aria-hidden="true"
      className={[
        "hidden flex-col",
        two ? "sm:flex" : "sm:hidden",
        three ? "md:flex" : "md:hidden",
        three === 1 ? "md:col-span-2" : "md:col-span-1",
        two ? "lg:flex lg:col-span-1" : "lg:hidden",
        three ? "xl:flex" : "xl:hidden",
        three === 1 ? "xl:col-span-2" : "xl:col-span-1",
      ].join(" ")}
    >
      <div className="sprockets" />
    </li>
  );
}

export function FilmStrip({ items, completed, onPreview, onDownload, onRemove }: FilmStripProps) {
  const queuedBytes = items.reduce((sum, item) => sum + item.file.size, 0);
  const completedInput = completed.reduce((sum, item) => sum + item.file.size, 0);
  const completedOutput = completed.reduce((sum, item) => sum + item.outputSize, 0);

  return (
    <div className="film">
      <div className="sprockets" aria-hidden="true" />
      <div className="edge flex min-h-8 flex-wrap items-center justify-between gap-x-4 px-3 text-[15px] leading-5 text-safelight">
        <p role="status">{items.length ? `${completed.length} of ${items.length} complete` : "No frames yet"}</p>
        {items.length > 0 && (
          <p className="flex items-center gap-1.5 whitespace-nowrap">
            {completed.length ? (
              <>
                {formatBytes(completedInput)}
                <ToIcon />
                <span className="sr-only">to</span>
                {formatBytes(completedOutput)}
              </>
            ) : (
              formatBytes(queuedBytes)
            )}
          </p>
        )}
      </div>

      {items.length ? (
        <>
          {completedOutput > completedInput && (
            <p className="px-3 pb-2 text-[13px] font-semibold leading-[18px] text-safelight">
              Together these outputs grew. Keep those originals, or try another format or a lower quality.
            </p>
          )}
          <ol aria-label="Batch queue" className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-2 xl:grid-cols-3">
            {items.map((item) => (
              <Frame
                key={item.id}
                item={item}
                onPreview={(opener) => onPreview(item.id, opener)}
                onDownload={() => onDownload(item)}
                onRemove={() => onRemove(item.id)}
              />
            ))}
            <BlankFilm count={items.length} />
          </ol>
        </>
      ) : (
        <>
          <div className="sprockets" aria-hidden="true" />
          <p className="px-3 py-6 text-center text-[14px] leading-5 text-film-muted">
            Each image becomes a frame here, with its size before and after.
          </p>
        </>
      )}
      <div className="sprockets" aria-hidden="true" />
    </div>
  );
}
