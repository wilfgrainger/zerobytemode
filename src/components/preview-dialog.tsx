"use client";

import Image from "next/image";
import { KeyboardEvent, PointerEvent, useEffect, useRef, useState } from "react";
import { formatBytes, sizeChange } from "./compressor/format";
import { ImageItem } from "./compressor/types";
import { CompareIcon } from "./icons";
import { GlassButton } from "./liquid-glass/glass-button";
import { repaintGlass } from "./repaint-glass";

const clamp = (value: number) => Math.max(0, Math.min(100, value));

interface PreviewDialogProps {
  item: ImageItem;
  /** The control that opened the dialog, to give focus back to. */
  opener: HTMLElement | null;
  onClose: () => void;
}

export function PreviewDialog({ item, opener, onClose }: PreviewDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<HTMLSpanElement>(null);
  const [split, setSplit] = useState(50);
  const [ratio, setRatio] = useState(4 / 3);
  const output = item.status === "done" ? item.outputUrl : undefined;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    if (!dialog.open) dialog.showModal();
    closeRef.current?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
      dialog.close();
      opener?.focus();
    };
  }, [opener]);

  // The handle's glass pictures what is under it. Moving it, a picture arriving and the dialog
  // finishing its entrance all change that without telling the glass, so say so.
  const look = () => window.requestAnimationFrame(() => repaintGlass(handleRef.current));
  useEffect(() => {
    repaintGlass(handleRef.current);
  }, [split, ratio]);

  // Tab stays inside the dialog instead of leaving for the browser's own controls.
  const keepFocus = (event: KeyboardEvent<HTMLDialogElement>) => {
    if (event.key !== "Tab" || !dialogRef.current) return;
    const focusable = Array.from(dialogRef.current.querySelectorAll<HTMLElement>('button, [tabindex]:not([tabindex="-1"])'));
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first?.focus();
    }
  };

  const moveTo = (clientX: number) => {
    const box = stageRef.current?.getBoundingClientRect();
    if (box?.width) setSplit(Math.round(clamp(((clientX - box.left) / box.width) * 100)));
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!output) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    moveTo(event.clientX);
  };

  const onHandleKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    const step = event.shiftKey ? 10 : 2;
    const next: Record<string, number> = {
      ArrowLeft: split - step,
      ArrowDown: split - step,
      ArrowRight: split + step,
      ArrowUp: split + step,
      Home: 0,
      End: 100,
    };
    if (!(event.key in next)) return;
    event.preventDefault();
    setSplit(clamp(next[event.key]));
  };

  const change = output && item.outputSize !== undefined ? sizeChange(item.file.size, item.outputSize, item.engineUsed) : null;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="preview-title"
      aria-describedby="preview-description"
      className="preview"
      onKeyDown={keepFocus}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      onAnimationEnd={(event) => {
        if (event.target === event.currentTarget) look();
      }}
    >
      {/* On a phone the title, picture and hint sit together in the middle of the sheet. */}
      <div className="flex max-h-[calc(100dvh-1rem)] flex-col max-sm:h-full max-sm:max-h-full max-sm:justify-center">
        <div className="flex items-center justify-between gap-4 px-4 py-3">
          <div className="min-w-0">
            <h2 id="preview-title" className="truncate text-[17px] font-semibold leading-6">
              {item.file.name}
            </h2>
            <p id="preview-description" className="edge text-[14px] leading-5 text-safelight">
              {formatBytes(item.file.size)}
              {change && item.outputSize !== undefined ? ` to ${formatBytes(item.outputSize)}, ${change.words}` : ", not compressed yet"}
            </p>
          </div>
          <button ref={closeRef} type="button" onClick={onClose} className="film-button shrink-0 px-5">
            Close
          </button>
        </div>

        <div className="flex min-h-0 justify-center px-2 pb-2">
          <div
            ref={stageRef}
            className="checkerboard relative select-none overflow-hidden"
            style={{ aspectRatio: ratio, width: `min(100%, calc((100dvh - 11rem) * ${ratio}))`, touchAction: output ? "none" : undefined }}
            onPointerDown={onPointerDown}
            onPointerMove={(event) => {
              if (event.currentTarget.hasPointerCapture(event.pointerId)) moveTo(event.clientX);
            }}
          >
            <Image
              src={item.originalUrl}
              alt={`Original ${item.file.name}`}
              fill
              unoptimized
              draggable={false}
              className="object-contain"
              onLoad={(event) => {
                const { naturalWidth, naturalHeight } = event.currentTarget;
                if (naturalWidth && naturalHeight) setRatio(naturalWidth / naturalHeight);
                look();
              }}
            />
            {output && (
              <>
                <div className="checkerboard absolute inset-0" style={{ clipPath: `inset(0 0 0 ${split}%)` }}>
                  <Image src={output} alt={`Compressed ${item.file.name}`} fill unoptimized draggable={false} className="object-contain" onLoad={look} />
                </div>
                <span aria-hidden="true" className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.45)]" style={{ left: `${split}%` }} />
                <span className="absolute left-2 top-2 rounded-[3px] bg-ink px-2 py-1 text-[13px] font-semibold text-white">Original</span>
                <span className="absolute right-2 top-2 rounded-[3px] bg-ink px-2 py-1 text-[13px] font-semibold text-white">Compressed</span>
                <span
                  ref={handleRef}
                  className="absolute top-[calc(50%-24px)] block h-12 w-12"
                  style={{ left: `clamp(0px, calc(${split}% - 24px), calc(100% - 48px))` }}
                >
                  <GlassButton
                    size="lg"
                    tint={0.35}
                    pull={false}
                    role="slider"
                    aria-label="Compare original and compressed"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={split}
                    aria-valuetext={`${split}% original, ${100 - split}% compressed`}
                    onKeyDown={onHandleKey}
                    className="w-12 cursor-ew-resize !px-0"
                  >
                    <CompareIcon />
                  </GlassButton>
                </span>
              </>
            )}
          </div>
        </div>
        {output && (
          <p className="px-4 pb-4 text-center text-[13px] leading-[18px] text-film-muted sm:hidden">
            Drag the handle to compare.
          </p>
        )}
      </div>
    </dialog>
  );
}
