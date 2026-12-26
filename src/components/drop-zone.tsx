"use client";

import { ChangeEvent, useRef } from "react";
import { FILE_ACCEPT } from "../lib/compression";
import { UploadIcon } from "./icons";
import { LIGHTBOX_PICTURE } from "./lightbox-grid";
import { GlassButton } from "./liquid-glass/glass-button";

interface DropZoneProps {
  dragging: boolean;
  hasItems: boolean;
  notice: string | null;
  onFiles: (files: File[]) => void;
  onRetry?: () => void;
}

/**
 * The picker. Tall while the queue is empty, one row once it has files, so the frames come into
 * view. Drag-and-drop is handled by the page, over the whole table.
 */
export function DropZone({ dragging, hasItems, notice, onFiles, onRetry }: DropZoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  const onChange = (event: ChangeEvent<HTMLInputElement>) => {
    if (event.target.files) onFiles(Array.from(event.target.files));
    event.target.value = "";
  };

  return (
    <div className="card drop-zone" data-dragging={dragging || undefined}>
      <input
        ref={inputRef}
        type="file"
        accept={FILE_ACCEPT}
        multiple
        aria-label="Image files"
        tabIndex={-1}
        onChange={onChange}
        className="sr-only"
      />
      <div className={`lightbox flex items-center justify-center px-4 ${hasItems ? "py-3" : "min-h-40 py-8 sm:min-h-48"}`} style={LIGHTBOX_PICTURE}>
        <GlassButton
          size="lg"
          material="tinted"
          className="bg-grease px-8 text-[16px] text-white"
          icon={<UploadIcon />}
          iconPosition="start"
          onClick={() => inputRef.current?.click()}
        >
          {hasItems ? "Add more images" : "Choose images"}
        </GlassButton>
      </div>
      {(!hasItems || dragging) && (
        <div className="px-4 py-2.5 text-center text-[13px] leading-[18px]">
          <p className="font-semibold">{dragging ? "Release to add" : "JPEG, PNG, WebP or AVIF"}</p>
          {!hasItems && (
            <p className="text-muted">
              <span className="pointer-coarse:hidden">Drop files anywhere on the light table, or paste them.</span>
              <span className="hidden pointer-coarse:inline">As many as you like. They are read in this tab.</span>
            </p>
          )}
        </div>
      )}
      {notice && (
        <div
          role="status"
          className="m-2 flex flex-col items-start gap-3 rounded-[4px] border-2 border-grease bg-white px-4 py-3 text-left text-[14px] font-medium leading-5 [overflow-wrap:anywhere] sm:flex-row sm:items-center sm:justify-between"
        >
          <p className="min-w-0">{notice}</p>
          {onRetry && (
            <button type="button" onClick={onRetry} className="min-h-11 shrink-0 rounded-full bg-ink px-4 text-[14px] font-semibold text-white">
              Retry worker
            </button>
          )}
        </div>
      )}
    </div>
  );
}
