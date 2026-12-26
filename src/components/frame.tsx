import { engineLineage } from "../lib/codecs";
import { engineLabel } from "../lib/compression";
import { explainResult, formatBytes, sizeChange } from "./compressor/format";
import { FileStatus, ImageItem } from "./compressor/types";
import { DevelopingThumb } from "./developing-thumb";
import { GreaseRing } from "./grease-ring";
import { CloseIcon, DownloadIcon, ToIcon } from "./icons";

const STATUS: Record<FileStatus, string> = {
  staged: "Ready",
  pending: "Waiting",
  processing: "Encoding",
  done: "Done",
  error: "Failed",
};

/** A sentence whose numbers never wrap away from their units. */
const unitsTogether = (text: string) =>
  text.split(/(\d+(?:\.\d+)? (?:B|KB|MB|GB|dB)\b)/).map((part, index) =>
    index % 2 ? (
      <span key={index} className="whitespace-nowrap">
        {part}
      </span>
    ) : (
      part
    ),
  );

interface FrameProps {
  item: ImageItem;
  onPreview: (opener: HTMLElement) => void;
  onDownload: () => void;
  onRemove: () => void;
}

/** One frame of the film: the picture, its real byte counts and which engine won. */
export function Frame({ item, onPreview, onDownload, onRemove }: FrameProps) {
  const { name, size } = item.file;
  const output = item.status === "done" ? item.outputSize : undefined;
  const change = output === undefined ? null : sizeChange(size, output, item.engineUsed);
  const encoder = item.status === "done" ? engineLabel(item.engineUsed) : null;
  // The grease ring marks the engine that produced the file; for Auto-pilot, the one it chose.
  // A kept original has no such engine.
  const encoded = item.engineUsed !== "original-retained";
  // Two engines were compared, and the one kept is smaller than the file that came in.
  const won = Boolean(item.engineDetail?.loser) && encoded && output !== undefined && output < size;
  const why = explainResult(item);

  return (
    <li
      className="flex min-w-0 flex-col"
      data-status={item.status}
      data-engine={item.engineUsed}
      data-lineage={engineLineage(item.engineUsed) ?? undefined}
      data-winner={won || undefined}
      data-bytes-in={size}
      data-bytes-out={output}
    >
      <div className="sprockets" aria-hidden="true" />
      <div className="grid grid-cols-[88px_minmax(0,1fr)] content-start gap-x-3 gap-y-2 px-3 py-2.5 sm:flex sm:flex-1 sm:flex-col">
        <button
          type="button"
          onClick={(event) => onPreview(event.currentTarget)}
          className="relative h-[88px] w-[88px] overflow-hidden rounded-[2px] bg-black/45 outline outline-1 outline-white/25 sm:h-auto sm:w-full sm:aspect-[4/3]"
          aria-label={`Preview ${name}`}
        >
          <DevelopingThumb originalUrl={item.originalUrl} outputUrl={item.status === "done" ? item.outputUrl : undefined} />
        </button>

        <div className="min-w-0">
          <p className="truncate text-[15px] font-semibold leading-5" title={name}>
            {name}
          </p>
          <p className="edge mt-1 flex flex-wrap items-center gap-x-1.5 text-[15px] leading-5 text-safelight">
            <span className="whitespace-nowrap">{formatBytes(size)}</span>
            {output !== undefined && change && (
              <>
                <ToIcon />
                <span className="sr-only">to</span>
                <span className="whitespace-nowrap">{formatBytes(output)}</span>
                {change.kind !== "kept" && (
                  <span className="ml-1.5 whitespace-nowrap">
                    <span aria-hidden="true">{change.figure}</span>
                    <span className="sr-only">{change.words}</span>
                  </span>
                )}
              </>
            )}
          </p>

          {item.status === "done" ? (
            <span className="sr-only">{STATUS.done}</span>
          ) : (
            <p className="mt-1.5 flex items-center gap-2 text-[13px] leading-[18px] text-film-muted">
              {item.status === "processing" && <span aria-hidden="true" className="busy-dot" />}
              {item.status === "staged" && item.cancelled ? "Cancelled" : STATUS[item.status]}
            </p>
          )}

          {encoder && (
            <p className="mt-3 pl-2">
              <span className="relative inline-block text-[13px] font-semibold leading-[18px]">
                {encoded && <GreaseRing />}
                <span
                  className={`relative inline-block ${/^(browser|original)/.test(item.engineUsed ?? "") ? "first-letter:uppercase" : ""}`}
                  data-engine-label={item.engineUsed}
                >
                  {encoder}
                </span>
              </span>
            </p>
          )}
          {why && (
            <p className="mt-2.5 text-[13px] leading-[18px] text-film-muted [overflow-wrap:anywhere]">
              {unitsTogether(why)}
              {item.elapsedMs !== undefined && (
                <span>
                  {" "}
                  <span className="whitespace-nowrap">Took {Math.round(item.elapsedMs)} ms.</span>
                </span>
              )}
            </p>
          )}
          {change?.kind === "larger" && (
            <p className="mt-2 text-[13px] font-semibold leading-[18px] text-safelight">
              Larger than the original. Keep the original, or try another format or a lower quality.
            </p>
          )}
          {item.error && (
            <p className="mt-2 rounded-[3px] bg-lightbox px-2.5 py-2 text-[13px] font-semibold leading-[18px] text-grease [overflow-wrap:anywhere]">
              {item.error}
            </p>
          )}
        </div>

        <div className="col-span-2 flex justify-end gap-2 sm:mt-auto sm:pt-1">
          {item.status === "done" && (
            <button type="button" onClick={onDownload} className="film-button px-4" aria-label={`Download ${name}`}>
              <DownloadIcon className="h-4 w-4" />
              Download
            </button>
          )}
          <button
            type="button"
            onClick={onRemove}
            disabled={item.status === "processing"}
            className="film-button w-11"
            aria-label={`Remove ${name}`}
          >
            <CloseIcon className="h-5 w-5" />
          </button>
        </div>
      </div>
    </li>
  );
}
