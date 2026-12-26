"use client";

import { DragEvent, useState } from "react";
import { ActionDock } from "../components/action-dock";
import { BatchSummary } from "../components/batch-summary";
import { useCompressor } from "../components/compressor/use-compressor";
import { DropZone } from "../components/drop-zone";
import { FilmStrip } from "../components/film-strip";
import { LIGHTBOX_GRID } from "../components/lightbox-grid";
import { PreviewDialog } from "../components/preview-dialog";
import { PrivacyNote } from "../components/privacy-note";
import { ReleaseStatus } from "../components/release-status";
import { SettingsPanel } from "../components/settings-panel";
import { SiteHeader } from "../components/site-header";
import { WhyRust } from "../components/why-rust";

export default function Home() {
  const compressor = useCompressor();
  const { items, completed, running, notice, workerStatus, addFiles } = compressor;
  const [dragging, setDragging] = useState(false);
  const [preview, setPreview] = useState<{ id: string; opener: HTMLElement } | null>(null);
  const previewItem = items.find((item) => item.id === preview?.id) ?? null;

  const drop = {
    onDragOver: (event: DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      setDragging(true);
    },
    onDragLeave: (event: DragEvent<HTMLDivElement>) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
    },
    onDrop: (event: DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      setDragging(false);
      void addFiles(Array.from(event.dataTransfer.files));
    },
  };

  return (
    <main className="min-h-screen overflow-x-clip">
      <div className="mx-auto max-w-[1288px] px-2 sm:px-6">
        <div className="px-1 sm:px-0">
          <SiteHeader />
        </div>

        <div id="compressor" className="scroll-mt-2 pb-8 lg:pb-10">
          <div className="px-1 pb-4 pt-2 sm:px-0 lg:pb-6 lg:pt-4">
            <h1 className="max-w-[22ch] text-[30px] font-semibold leading-9 tracking-[-0.022em] lg:text-[48px] lg:leading-[52px]">
              Compress images on your device. Nothing is uploaded.
            </h1>
            <p className="mt-2 max-w-[62ch] text-[16px] leading-6 text-muted">
              Includes our own Rust PNG engine, compiled to WebAssembly, running in this tab.
            </p>
          </div>

          <div className="grid gap-x-6 lg:grid-cols-12 lg:items-start" {...drop}>
            {/* One light table on a phone, so the pixel grid runs unbroken; two panels on a wide screen. */}
            <div className="table-join lightbox lg:contents" style={LIGHTBOX_GRID}>
              <div className="lg:col-span-8 lg:row-start-1">
                <DropZone
                  dragging={dragging}
                  hasItems={items.length > 0}
                  notice={notice}
                  onFiles={(files) => void addFiles(files)}
                  onRetry={workerStatus === "error" ? compressor.retryWorker : undefined}
                />
              </div>

              <div className="lg:sticky lg:top-4 lg:col-span-4 lg:col-start-9 lg:row-span-2 lg:row-start-1">
                <SettingsPanel
                  quality={compressor.quality}
                  onQualityChange={compressor.setQuality}
                  format={compressor.format}
                  onFormatChange={compressor.onFormatChange}
                  engine={compressor.engine}
                  onEngineChange={compressor.onEngineChange}
                  locked={running}
                />
                <BatchSummary items={items} completed={completed} />
              </div>
            </div>

            <div className="mt-3 min-w-0 lg:col-span-8 lg:row-start-2">
              <FilmStrip
                items={items}
                completed={completed}
                onPreview={(id, opener) => setPreview({ id, opener })}
                onDownload={compressor.downloadItem}
                onRemove={compressor.removeItem}
              />
              <ActionDock compressor={compressor} />
            </div>
          </div>
        </div>

        <div className="px-1 sm:px-0">
          <WhyRust usedEngines={new Set(completed.map((item) => item.engineUsed ?? ""))} />
          <footer className="grid gap-10 border-t-2 border-ink pb-10 pt-8 lg:grid-cols-2 lg:gap-6">
            <PrivacyNote />
            <ReleaseStatus />
          </footer>
        </div>
      </div>

      {previewItem && preview && (
        <PreviewDialog item={previewItem} opener={preview.opener} onClose={() => setPreview(null)} />
      )}
    </main>
  );
}
