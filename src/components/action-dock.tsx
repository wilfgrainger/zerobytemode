import { useEffect, useRef } from "react";
import { formatBytes } from "./compressor/format";
import { ACTION_RESET_MS, Compressor } from "./compressor/use-compressor";
import { DownloadIcon, SqueezeIcon } from "./icons";
import { GlassActionButton } from "./liquid-glass/glass-action-button";
import { GlassButtonGroup, GlassButtonGroupItem } from "./liquid-glass/glass-button-group";
import { repaintGlass } from "./repaint-glass";

/**
 * The batch controls: ink glass that stays at the bottom of the screen while the film is in view
 * and comes to rest under the last frame, so it covers nothing for good.
 */
export function ActionDock({ compressor, hidden }: { compressor: Compressor; hidden: boolean }) {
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

  // The bar lies over the film: a control that takes focus underneath it is scrolled clear.
  useEffect(() => {
    let frame = 0;
    const clear = (event: FocusEvent) => {
      const target = event.target as HTMLElement;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const dock = dockRef.current;
        if (!dock || dock.contains(target) || target.closest("dialog")) return;
        const box = target.getBoundingClientRect();
        const bar = dock.getBoundingClientRect();
        if (box.bottom > bar.top && box.top < bar.bottom) window.scrollBy({ top: box.bottom - bar.top + 12 });
      });
    };
    document.addEventListener("focusin", clear);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("focusin", clear);
    };
  }, []);

  // Cancel gives way to Download ZIP, and the action button leaves once nothing is left to
  // compress. A focused control that goes must not leave the keyboard on nothing:
  // focus moves to the first control still in the dock.
  const held = useRef<Element | null>(null);
  useEffect(() => {
    if (!held.current || held.current.isConnected || document.activeElement !== document.body) return;
    held.current = null;
    dockRef.current?.querySelector<HTMLElement>("button:not(:disabled)")?.focus({ preventScroll: true });
  });

  if (!items.length) return null;

  const count = actionBusy ? batchSize : compressible;
  const acting = actionBusy || compressible > 0;
  const saved = completed.reduce((sum, item) => sum + item.file.size - item.outputSize, 0);
  const someFailed = items.some((item) => item.status === "error");

  return (
    <div
      ref={dockRef}
      className={`dock ${hidden ? "invisible" : ""}`}
      inert={hidden}
      // React reports no blur for a node it removes, so only a real move away forgets.
      onFocus={(event) => (held.current = event.target)}
      onBlur={() => (held.current = null)}
    >
      {/* Clear stays pinned to the right in every state: the action button coming and going must
          not move it from under a finger. */}
      {acting ? (
        <GlassActionButton
          size="lg"
          material="tinted"
          className="dock-glass bg-ink text-white max-lg:flex-1"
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
      ) : null}
      <GlassButtonGroup
        material="tinted"
        size="lg"
        aria-label="Batch actions"
        className={`dock-glass bg-ink text-white ${acting ? "" : "max-lg:w-full"}`}
      >
        {!acting && completed.length > 0 && (
          <p className="mr-auto whitespace-nowrap pl-3 pr-4 text-[13px] leading-[18px]">
            <span className="block font-normal text-film-muted">{saved < 0 ? "Grew by" : "Saved"}</span>{" "}
            <span className="block">{formatBytes(Math.abs(saved))}</span>
          </p>
        )}
        {running ? (
          <GlassButtonGroupItem onClick={compressor.cancelCompression} className="!h-11 max-sm:!px-3">
            Cancel
          </GlassButtonGroupItem>
        ) : (
          <GlassButtonGroupItem aria-label="Download ZIP" onClick={() => void compressor.downloadAll()} disabled={!completed.length} className="!h-11 max-sm:!px-3">
            <DownloadIcon className={acting ? "hidden min-[380px]:block" : ""} />
            <span>
              <span className={acting ? "sr-only sm:not-sr-only" : ""}>Download </span>ZIP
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
