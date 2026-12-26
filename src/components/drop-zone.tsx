"use client";

import { ChangeEvent, useRef } from "react";
import { FILE_ACCEPT } from "../lib/compression";
import { UploadIcon } from "./icons";
import { LIGHTBOX_GRID } from "./lightbox-grid";
import { GlassButton } from "./liquid-glass/glass-button";

interface DropZoneProps {
  dragging: boolean;
  hasItems: boolean;
  notice: string | null;
  onFiles: (files: File[]) => void;
  onRetry?: () => void;
}

/** The light table's picker. Drag-and-drop is handled by the page, over the whole table. */
export function DropZone({ dragging, hasItems, notice, onFiles, onRetry }: DropZoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  const onChange = (event: ChangeEvent<HTMLInputElement>) => {
    if (event.target.files) onFiles(Array.from(event.target.files));
    event.target.value = "";
  };

  return (
    <div
      className={`lightbox drop-zone flex flex-col items-center justify-center gap-3 px-4 text-center ${
        hasItems ? "py-6" : "py-8 sm:py-12"
      }`}
      style={LIGHTBOX_GRID}
      data-dragging={dragging || undefined}
    >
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
      <GlassButton
        size="lg"
        material="tinted"
        className="bg-grease px-8 text-[16px] text-white"
        icon={<UploadIcon />}
        iconPosition="start"
        onClick={() => inputRef.current?.click()}
      >
        Choose images
      </GlassButton>
      <p className="plate text-[13px] font-semibold leading-[18px]">
        {dragging ? "Release to add" : "JPEG, PNG, WebP or AVIF"}
      </p>
      {!hasItems && (
        <p className="plate text-[13px] leading-[18px]">
          <span className="pointer-coarse:hidden">Drop files anywhere on the light table, or paste them.</span>
          <span className="hidden pointer-coarse:inline">As many as you like. They are read in this tab.</span>
        </p>
      )}
      {notice && (
        <div
          role="status"
          className="mt-1 flex w-full max-w-xl flex-col items-start gap-3 rounded-[4px] border-2 border-grease bg-lightbox px-4 py-3 text-left text-[14px] font-medium leading-5 [overflow-wrap:anywhere] sm:flex-row sm:items-center sm:justify-between"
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
