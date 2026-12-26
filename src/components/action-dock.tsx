import { useEffect, useRef } from "react";
import { ACTION_RESET_MS, Compressor } from "./compressor/use-compressor";
import { DownloadIcon, SqueezeIcon } from "./icons";
import { GlassActionButton } from "./liquid-glass/glass-action-button";
import { GlassButtonGroup, GlassButtonGroupItem } from "./liquid-glass/glass-button-group";
import { repaintGlass } from "./repaint-glass";

/** The batch controls: fixed to the bottom on phones, sticky under the film on wide screens. */
export function ActionDock({ compressor }: { compressor: Compressor }) {
  const { items, completed, compressible, batchSize, running, actionBusy, actionResetKey, workerStatus } = compressor;
  const dockRef = useRef<HTMLDivElement>(null);

  // The film under the glass changes without the glass moving: ask it to look again, now and
  // once the frames have finished developing.
  useEffect(() => {
    const look = () => repaintGlass(dockRef.current);
    look();
    const later = window.setTimeout(look, 500);
    return () => window.clearTimeout(later);
  }, [items]);

  if (!items.length) return null;

  const count = actionBusy ? batchSize : compressible;
  const someFailed = items.some((item) => item.status === "error");

  return (
    <div ref={dockRef} className="dock">
      {(actionBusy || compressible > 0) && (
        <GlassActionButton
          size="lg"
          material="tinted"
          className="bg-ink text-white"
          icon={<SqueezeIcon />}
          pendingLabel="Compressing"
          successLabel={someFailed ? "Finished" : "Compressed"}
          errorLabel="Worker not ready"
          resetAfter={ACTION_RESET_MS}
          resetKey={actionResetKey}
          disabled={!actionBusy && workerStatus !== "ready"}
          onAction={compressor.runBatch}
        >
          {`Compress ${count}`}
        </GlassActionButton>
      )}
      <GlassButtonGroup material="clear" tint={0.72} size="lg" aria-label="Batch actions">
        {running ? (
          <GlassButtonGroupItem onClick={compressor.cancelCompression} className="!h-11 max-sm:!px-3">
            Cancel
          </GlassButtonGroupItem>
        ) : (
          <GlassButtonGroupItem aria-label="Download ZIP" onClick={() => void compressor.downloadAll()} disabled={!completed.length} className="!h-11 max-sm:!px-3">
            <DownloadIcon className="hidden min-[380px]:block" />
            <span>
              <span className="sr-only sm:not-sr-only">Download </span>ZIP
            </span>
          </GlassButtonGroupItem>
        )}
        <GlassButtonGroupItem onClick={compressor.clearAll} className="!h-11 max-sm:!px-3">
          Clear
        </GlassButtonGroupItem>
      </GlassButtonGroup>
    </div>
  );
}
