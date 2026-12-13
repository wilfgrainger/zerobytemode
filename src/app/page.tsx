"use client";

import Image from "next/image";
import {
  ChangeEvent,
  CSSProperties,
  DragEvent,
  ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import { GlassActionButton } from "../components/liquid-glass/glass-action-button";
import { GlassButton } from "../components/liquid-glass/glass-button";
import { GlassCard } from "../components/liquid-glass/glass-card";
import { GlassTabs } from "../components/liquid-glass/glass-tabs";
import {
  CompressionEngine,
  CompressionRequest,
  ENGINE_CHOICES,
  FILE_ACCEPT,
  OutputFormat,
  createCompressionRequest,
  engineLabel,
  fixedEngineType,
  formatSizeDelta,
  normaliseImageFile,
  outputFilename,
  uniqueFilename,
} from "../lib/compression";
import { RUST_ENGINE_DESCRIPTION, RUST_ENGINE_FACTS, RUST_ENGINE_LABEL } from "../lib/rust-engine";

type FileStatus = "staged" | "pending" | "processing" | "done" | "error";
type WorkerStatus = "starting" | "ready" | "error";

interface ImageItem {
  id: string;
  file: File;
  originalUrl: string;
  outputBlob?: Blob;
  outputUrl?: string;
  outputSize?: number;
  outputType?: string;
  engineUsed?: string;
  engineDetail?: EngineDetail;
  request?: CompressionRequest;
  /** performance.now() when the worker took the file, and how long it took (readouts only). */
  startedAt?: number;
  elapsedMs?: number;
  status: FileStatus;
  error?: string;
}

interface WorkerMessage {
  type?: "log";
  id: string;
  message?: string;
  success?: boolean;
  blob?: Blob;
  size?: number;
  error?: string;
  engineUsed?: string;
  engineDetail?: EngineDetail;
}

/** What the worker reports about a Rust engine encode (see compressor.worker.ts). */
interface EngineDetail {
  colours: number;
  psnr: number;
  lossless: boolean;
  comparedWith?: { engine: string; size: number };
  kept?: "rust" | "lossless";
}

const FORMAT_OPTIONS: Array<{ value: OutputFormat; label: string; hint: string }> = [
  { value: "auto", label: "Auto", hint: "Preserve the source format" },
  { value: "image/jpeg", label: "JPEG", hint: "Compatible photographic output" },
  { value: "image/webp", label: "WebP", hint: "Small, widely supported output" },
  { value: "image/avif", label: "AVIF", hint: "Smallest modern output" },
  { value: "image/png", label: "PNG", hint: "Lossless output" },
];

type QualityPreset = "small" | "balanced" | "sharp";

const QUALITY_PRESETS: Array<{ value: QualityPreset; label: string; quality: number }> = [
  { value: "small", label: "Small", quality: 60 },
  { value: "balanced", label: "Balanced", quality: 82 },
  { value: "sharp", label: "Best", quality: 92 },
];

const ACTION_RESET_MS = 2400;

const STATUS_LED: Record<FileStatus, string> = {
  staged: "bg-[#9c9789]",
  pending: "bg-[#9c9789]",
  processing: "bg-signal led-busy",
  done: "bg-[#2fbf71]",
  error: "bg-[#e5484d]",
};

const formatBytes = (bytes: number) => {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** index).toFixed(index === 0 ? 0 : 2)} ${units[index]}`;
};

const makeId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

function Icon({ children, className = "h-5 w-5" }: { children: ReactNode; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      {children}
    </svg>
  );
}

const CodeIcon = () => (
  <Icon className="h-[18px] w-[18px]">
    <path d="m8.5 7-5 5 5 5M15.5 7l5 5-5 5M14 4l-4 16" />
  </Icon>
);

const UploadIcon = ({ className }: { className?: string }) => (
  <Icon className={className}>
    <path d="M12 15.5V4M7.5 8.5 12 4l4.5 4.5" />
    <path d="M4.5 14.5v2.75A2.75 2.75 0 0 0 7.25 20h9.5a2.75 2.75 0 0 0 2.75-2.75V14.5" />
  </Icon>
);

const DownloadIcon = () => (
  <Icon className="h-4 w-4">
    <path d="M12 4v11.5M7.5 11 12 15.5l4.5-4.5" />
    <path d="M5 20h14" />
  </Icon>
);

const CloseIcon = () => (
  <Icon className="h-5 w-5">
    <path d="m6.5 6.5 11 11M17.5 6.5l-11 11" />
  </Icon>
);

const WarningIcon = () => (
  <Icon className="mt-0.5 h-4 w-4 shrink-0">
    <path d="M12 4 2.75 19.5h18.5L12 4Z" />
    <path d="M12 10v4.25M12 17.1v.15" />
  </Icon>
);

const SELECT =
  "mt-1.5 min-h-11 w-full cursor-pointer appearance-none rounded-[4px] border border-ink/70 bg-[#f7f5ef] py-2 pl-3 pr-9 font-mono text-sm font-semibold text-ink shadow-[inset_0_-2px_0_rgba(20,20,18,0.12)] transition hover:border-ink disabled:cursor-not-allowed disabled:opacity-55";

const ChevronIcon = () => (
  <Icon className="pointer-events-none absolute bottom-3 right-2.5 h-5 w-5 text-ink">
    <path d="m7 10 5 5 5-5" />
  </Icon>
);

// Seven-segment glyph geometry (10 × 18 cell) for the mark.
const SEGMENTS: Record<string, [number, number, number, number]> = {
  a: [1.6, 0, 6.8, 2.4],
  b: [7.6, 1.6, 2.4, 6.6],
  c: [7.6, 9.8, 2.4, 6.6],
  d: [1.6, 15.6, 6.8, 2.4],
  e: [0, 9.8, 2.4, 6.6],
  f: [0, 1.6, 2.4, 6.6],
  g: [1.6, 7.8, 6.8, 2.4],
};

const Glyph = ({ on, x }: { on: string; x: number }) => (
  <g transform={`translate(${x} 7)`}>
    {Object.entries(SEGMENTS).map(([key, [sx, sy, w, h]]) => (
      <rect key={key} x={sx} y={sy} width={w} height={h} rx="1.1" fill="currentColor" opacity={on.includes(key) ? 1 : 0.12} />
    ))}
  </g>
);

/** The mark: "ZB" as two seven-segment digits, with an orange decimal point. */
const Mark = () => (
  <svg viewBox="0 0 32 32" className="h-9 w-9 shrink-0 rounded-[5px] bg-ink text-[#efede6]" aria-hidden="true">
    <Glyph on="abged" x={4.5} />
    <Glyph on="fedcg" x={16.5} />
    <rect x="27.6" y="22.6" width="2.4" height="2.4" rx="1.2" fill="#ff5a1f" />
  </svg>
);

/** A display readout: seven-segment digits and a unit. */
function Readout({ label, value, unit, className = "text-[26px] sm:text-[28px]" }: { label: string; value: string; unit?: string; className?: string }) {
  return (
    <div className="min-w-0">
      <p className="silk text-[#a9a597]">{label}</p>
      <p className="mt-2 flex items-baseline gap-1.5">
        <span className={`seg ${className}`}>{value}</span>
        {unit && <span className="font-mono text-xs font-semibold text-[#a9a597]">{unit}</span>}
      </p>
    </div>
  );
}

function PanelHead({ index, title, note }: { index: string; title: string; note?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-hairline pb-2.5">
      <p className="silk text-ink">
        <span className="mr-2 text-muted">{index}</span>
        {title}
      </p>
      {note && <p className="silk text-muted">{note}</p>}
    </div>
  );
}

const splitBytes = (bytes: number) => {
  const [value, unit] = formatBytes(bytes).split(" ");
  return { value, unit };
};

const percentSaved = (input: number, output: number) =>
  input > 0 ? Math.round((1 - output / input) * 100) : 0;

const formatElapsed = (ms: number) =>
  ms >= 10_000 ? { value: (ms / 1000).toFixed(1), unit: "S" } : { value: String(Math.round(ms)), unit: "MS" };

// Which language each encoder is written in, for the per-file engine tag. The ZeroByte engine
// and OxiPNG are Rust; MozJPEG, libwebp and libavif are C; all run as WebAssembly in the worker.
const RUST_IDS = ["rust", "rust-lossless", "oxipng", "oxipng-fallback"];
const C_IDS = ["mozjpeg", "webp", "avif", "webp-fallback", "avif-fallback"];
const engineLineage = (engineUsed?: string): "Rust" | "C" | "Browser" | null => {
  if (!engineUsed || engineUsed === "original-retained") return null;
  if (RUST_IDS.includes(engineUsed)) return "Rust";
  if (C_IDS.includes(engineUsed)) return "C";
  return "Browser";
};

/** The Rust engine's encode on a result row: palette and PSNR, then what Auto-pilot compared. */
const describeEngineDetail = (detail?: EngineDetail) => {
  if (!detail) return null;
  const encode = detail.lossless
    ? `${detail.colours} colours · exact`
    : `${detail.colours} colours · ${detail.psnr.toFixed(1)} dB`;
  if (!detail.comparedWith) return { encode, compare: null };
  const other = engineLabel(detail.comparedWith.engine) ?? detail.comparedWith.engine;
  return detail.kept === "rust"
    ? { encode, compare: `vs ${other} ${formatBytes(detail.comparedWith.size)}` }
    : { encode: `Rust tried ${encode}`, compare: `kept ${other}` };
};

// Benchmark from the Rust engine branch (PROGRESS.md, "Benchmark"): Chromium worker round-trip,
// quality 82, a synthetic deterministic 1280×720 photo-like fixture drawn in tests/rust-engine.spec.ts.
// Update these numbers only from a new measured run.
const RUST_BENCH = {
  quality: 82,
  fixture: "1280×720 synthetic photo-like PNG",
  input: 2_058_407,
  rust: 446_755,
  psnr: 34.3,
  oxipng: 1_425_524,
};

// The codec stack as printed on the engine module's spec plate. Every row ships today.
const CODEC_PLATE: Array<{ lang: "Rust" | "C" | "JS"; codec: string; job: string; ids: string[] }> = [
  { lang: "Rust", codec: "ZeroByte engine", job: "Palette PNG", ids: ["rust", "rust-lossless"] },
  { lang: "Rust", codec: "OxiPNG", job: "Lossless PNG", ids: ["oxipng", "oxipng-fallback"] },
  { lang: "C", codec: "MozJPEG", job: "JPEG", ids: ["mozjpeg"] },
  { lang: "C", codec: "libwebp", job: "WebP", ids: ["webp", "webp-fallback"] },
  { lang: "C", codec: "libavif", job: "AVIF", ids: ["avif", "avif-fallback"] },
  { lang: "JS", codec: "Browser", job: "Fallback", ids: ["browser", "browser-jpeg-fallback", "browser-png-fallback", "browser-webp-fallback", "browser-avif-fallback"] },
];

export default function Home() {
  const [items, setItems] = useState<ImageItem[]>([]);
  const [dragging, setDragging] = useState(false);
  const [quality, setQuality] = useState(82);
  const [format, setFormat] = useState<OutputFormat>("auto");
  const [engine, setEngine] = useState<CompressionEngine>("autopilot");
  const [processing, setProcessing] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [workerStatus, setWorkerStatus] = useState<WorkerStatus>("starting");
  const [workerGeneration, setWorkerGeneration] = useState(0);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionResetKey, setActionResetKey] = useState(0);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const workerRef = useRef<Worker | null>(null);
  const itemsRef = useRef<ImageItem[]>([]);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const batchWaiterRef = useRef<{ resolve: () => void; seenActive: boolean } | null>(null);
  const actionReleaseRef = useRef<number | null>(null);

  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  useEffect(() => {
    let active = true;
    let worker: Worker | null = null;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- mirrors the lifecycle of the external Web Worker created here
    setWorkerStatus("starting");

    try {
      worker = new Worker(new URL("./compressor.worker.ts", import.meta.url));
      workerRef.current = worker;
      setWorkerStatus("ready");

      worker.onmessage = (event: MessageEvent<WorkerMessage>) => {
        if (!active) return;
        const data = event.data;
        if (data.type === "log") return;

        const currentItem = itemsRef.current.find((item) => item.id === data.id);
        if (!currentItem) return;

        if (!data.success || !data.blob || typeof data.size !== "number") {
          setItems((current) =>
            current.map((item) =>
              item.id === data.id
                ? {
                    ...item,
                    status: "error",
                    error: data.error || "Compression failed",
                  }
                : item,
            ),
          );
          return;
        }

        if (currentItem.outputUrl) URL.revokeObjectURL(currentItem.outputUrl);
        const outputUrl = URL.createObjectURL(data.blob);

        setItems((current) => {
          // The item may have been removed while it was encoding: release the new URL then.
          if (!current.some((item) => item.id === data.id)) {
            URL.revokeObjectURL(outputUrl);
            return current;
          }
          return current.map((item) =>
            item.id === data.id
              ? {
                  ...item,
                  outputBlob: data.blob,
                  outputUrl,
                  outputSize: data.size,
                  outputType: data.blob?.type || item.file.type || "image/webp",
                  engineUsed: data.engineUsed,
                  engineDetail: data.engineDetail,
                  elapsedMs: item.startedAt === undefined ? undefined : performance.now() - item.startedAt,
                  status: "done",
                  error: undefined,
                }
              : item,
          );
        });
      };

      worker.onerror = () => {
        if (!active) return;
        setWorkerStatus("error");
        setNotice("The local compression worker stopped. Retry it without reloading the page.");
        setItems((current) =>
          current.map((item) =>
            item.status === "processing" || item.status === "pending"
              ? {
                  ...item,
                  status: "error",
                  error: "Compression worker stopped unexpectedly",
                }
              : item,
          ),
        );
        setProcessing(false);
        workerRef.current = null;
        worker?.terminate();
      };
    } catch {
      setWorkerStatus("error");
      setNotice("This browser could not start the local compression worker.");
    }

    return () => {
      active = false;
      worker?.terminate();
      if (workerRef.current === worker) workerRef.current = null;
    };
  }, [workerGeneration]);

  useEffect(
    () => () => {
      for (const item of itemsRef.current) {
        URL.revokeObjectURL(item.originalUrl);
        if (item.outputUrl) URL.revokeObjectURL(item.outputUrl);
      }
    },
    [],
  );

  useEffect(() => {
    const next = items.find((item) => item.status === "pending");
    if (!next || processing || workerStatus !== "ready" || !workerRef.current) return;

    if (!next.request) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- the queue scheduler records the outcome of dispatching to the worker
      setItems((current) =>
        current.map((item) =>
          item.id === next.id
            ? { ...item, status: "error", error: "Compression settings were not captured" }
            : item,
        ),
      );
      return;
    }

    setProcessing(true);
    setItems((current) =>
      current.map((item) =>
        item.id === next.id
          ? { ...item, status: "processing", error: undefined, startedAt: performance.now(), elapsedMs: undefined }
          : item,
      ),
    );

    try {
      workerRef.current.postMessage({
        file: next.file,
        ...next.request,
        id: next.id,
      });
    } catch {
      setItems((current) =>
        current.map((item) =>
          item.id === next.id
            ? { ...item, status: "error", error: "Could not send this file to the local worker" }
            : item,
        ),
      );
      setProcessing(false);
    }
  }, [items, processing, workerStatus]);

  useEffect(() => {
    if (processing && !items.some((item) => item.status === "processing")) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- the queue state machine settles itself after a batch ends
      setProcessing(false);
    }
  }, [items, processing]);

  useEffect(() => {
    const waiter = batchWaiterRef.current;
    if (!waiter) return;
    const active = items.some((item) => item.status === "pending" || item.status === "processing");
    if (active) {
      waiter.seenActive = true;
      return;
    }
    if (!waiter.seenActive) return;
    batchWaiterRef.current = null;
    waiter.resolve();
    if (actionReleaseRef.current) window.clearTimeout(actionReleaseRef.current);
    // Matches the action button's resetAfter, so it stays pressable until it returns to idle.
    actionReleaseRef.current = window.setTimeout(() => setActionBusy(false), ACTION_RESET_MS);
  }, [items]);

  useEffect(
    () => () => {
      if (actionReleaseRef.current) window.clearTimeout(actionReleaseRef.current);
    },
    [],
  );

  const releaseAction = () => {
    batchWaiterRef.current?.resolve();
    batchWaiterRef.current = null;
    if (actionReleaseRef.current) window.clearTimeout(actionReleaseRef.current);
    setActionBusy(false);
    setActionResetKey((current) => current + 1);
  };

  useEffect(() => {
    if (!selectedId) return;

    const previousFocus = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const focusTimer = window.setTimeout(() => closeButtonRef.current?.focus(), 0);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setSelectedId(null);
        return;
      }

      if (event.key !== "Tab" || !dialogRef.current) return;
      const focusable = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      );
      if (!focusable.length) return;

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus();
    };
  }, [selectedId]);

  const selected = items.find((item) => item.id === selectedId) ?? null;
  const completed = items.filter(
    (item): item is ImageItem & {
      outputBlob: Blob;
      outputUrl: string;
      outputType: string;
      outputSize: number;
    } =>
      item.status === "done" &&
      Boolean(item.outputBlob && item.outputUrl && item.outputType) &&
      typeof item.outputSize === "number",
  );
  const completedOriginal = completed.reduce((sum, item) => sum + item.file.size, 0);
  const totalOutput = completed.reduce((sum, item) => sum + item.outputSize, 0);
  const hasCompressible = items.some(
    (item) => item.status === "staged" || item.status === "error",
  );
  const savedBytes = completedOriginal - totalOutput;
  const progress = items.length ? completed.length / items.length : 0;
  const qualityPreset = QUALITY_PRESETS.find((preset) => preset.quality === quality)?.value ?? null;

  const addFiles = (files: File[]) => {
    const accepted: File[] = [];
    const rejected: string[] = [];

    for (const file of files) {
      const normalised = normaliseImageFile(file);
      if (normalised) accepted.push(normalised);
      else rejected.push(file.name || "unnamed file");
    }

    if (rejected.length) {
      const preview = rejected.slice(0, 2).join(", ");
      const remainder = rejected.length > 2 ? ` and ${rejected.length - 2} more` : "";
      setNotice(`Skipped unsupported file${rejected.length === 1 ? "" : "s"}: ${preview}${remainder}. Use JPEG, PNG, WebP or AVIF.`);
    } else {
      setNotice(null);
    }

    if (!accepted.length) return;

    const nextItems = accepted.map<ImageItem>((file) => ({
      id: makeId(),
      file,
      originalUrl: URL.createObjectURL(file),
      status: "staged",
    }));

    setItems((current) => [...current, ...nextItems]);
    navigator.vibrate?.(8);
  };

  const onFileInput = (event: ChangeEvent<HTMLInputElement>) => {
    if (event.target.files) addFiles(Array.from(event.target.files));
    event.target.value = "";
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    addFiles(Array.from(event.dataTransfer.files));
  };

  const startCompression = () => {
    if (workerStatus !== "ready") {
      setNotice("The local worker is not ready. Retry it, then start the batch again.");
      throw new Error("Local worker not ready");
    }

    setNotice(null);
    setItems((current) =>
      current.map((item) =>
        item.status === "staged" || item.status === "error"
          ? {
              ...item,
              request: createCompressionRequest(item.file.type, quality, format, engine),
              status: "pending",
              error: undefined,
            }
          : item,
      ),
    );
    navigator.vibrate?.(12);
  };

  // The batch is the action button's work: its promise settles when no file is waiting or running.
  const runBatch = () => {
    startCompression();
    if (actionReleaseRef.current) window.clearTimeout(actionReleaseRef.current);
    setActionBusy(true);
    return new Promise<void>((resolve) => {
      batchWaiterRef.current = { resolve, seenActive: false };
    });
  };

  const cancelCompression = () => {
    workerRef.current?.terminate();
    workerRef.current = null;
    setWorkerStatus("starting");
    setProcessing(false);
    setItems((current) =>
      current.map((item) =>
        item.status === "pending" || item.status === "processing"
          ? { ...item, status: "staged", request: undefined, error: undefined }
          : item,
      ),
    );
    setNotice("Batch cancelled. Your files remain in the local queue.");
    releaseAction();
    setWorkerGeneration((current) => current + 1);
  };

  const retryWorker = () => {
    setNotice(null);
    setWorkerGeneration((current) => current + 1);
  };

  const removeItem = (id: string) => {
    const target = itemsRef.current.find((item) => item.id === id);
    if (!target || target.status === "processing") return;
    URL.revokeObjectURL(target.originalUrl);
    if (target.outputUrl) URL.revokeObjectURL(target.outputUrl);
    setItems((current) => current.filter((item) => item.id !== id));
    if (selectedId === id) setSelectedId(null);
  };

  const clearAll = () => {
    if (processing || items.some((item) => item.status === "pending")) {
      workerRef.current?.terminate();
      workerRef.current = null;
      setProcessing(false);
      setWorkerGeneration((current) => current + 1);
    }

    for (const item of itemsRef.current) {
      URL.revokeObjectURL(item.originalUrl);
      if (item.outputUrl) URL.revokeObjectURL(item.outputUrl);
    }
    setItems([]);
    setSelectedId(null);
    setNotice(null);
    releaseAction();
  };

  const triggerDownload = (href: string, filename: string) => {
    const link = document.createElement("a");
    link.href = href;
    link.download = filename;
    link.hidden = true;
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const downloadItem = (item: ImageItem) => {
    if (!item.outputUrl || !item.outputType) return;
    triggerDownload(
      item.outputUrl,
      outputFilename(item.file.name, item.outputType, item.engineUsed),
    );
  };

  const downloadAll = async () => {
    if (!completed.length) return;

    try {
      const JSZip = (await import("jszip")).default;
      const archive = new JSZip();
      const usedNames = new Set<string>();

      for (const item of completed) {
        const filename = uniqueFilename(
          outputFilename(item.file.name, item.outputType, item.engineUsed),
          usedNames,
        );
        archive.file(filename, item.outputBlob);
      }

      const blob = await archive.generateAsync({ type: "blob" });
      const url = URL.createObjectURL(blob);
      triggerDownload(url, "zerobytemode-images.zip");
      // Long enough for slow devices to start reading a large archive.
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch {
      setNotice("The ZIP could not be created on this device. Download the files one at a time instead.");
    }
  };

  const onFormatChange = (nextFormat: OutputFormat) => {
    setFormat(nextFormat);
    const fixedFormat = fixedEngineType(engine);
    if (fixedFormat && fixedFormat !== nextFormat) setEngine("autopilot");
  };

  const onEngineChange = (nextEngine: CompressionEngine) => {
    setEngine(nextEngine);
    const fixedFormat = fixedEngineType(nextEngine);
    if (fixedFormat) setFormat(fixedFormat);
  };


  const queuedBytes = items.reduce((sum, item) => sum + item.file.size, 0);
  const anyGrew = totalOutput > completedOriginal;
  const elapsedTotal = completed.reduce((sum, item) => sum + (item.elapsedMs ?? 0), 0);
  const zipIsPrimary = completed.length > 1 && !hasCompressible && !actionBusy;
  const currentFormat = FORMAT_OPTIONS.find((option) => option.value === format);
  const usedEngines = new Set(completed.map((item) => item.engineUsed ?? ""));
  const failed = items.some((item) => item.status === "error");

  const displayIn = items.length ? splitBytes(queuedBytes) : { value: "--.--", unit: "B" };
  const displayOut = completed.length ? splitBytes(totalOutput) : { value: "--.--", unit: "B" };
  const displaySaved = completed.length ? String(percentSaved(completedOriginal, totalOutput)) : "--";
  const displayTime = completed.length ? formatElapsed(elapsedTotal) : { value: "----", unit: "MS" };
  const machineState = workerStatus === "error"
    ? "FAULT"
    : processing || (actionBusy && hasCompressible)
      ? "BUSY"
      : !items.length
        ? "READY"
        : completed.length === items.length
          ? "DONE"
          : "LOADED";

  return (
    <main className="min-h-screen overflow-x-clip">
      <div className="mx-auto max-w-[76rem] px-3 sm:px-6 lg:px-8">
        <header className="flex h-16 items-center justify-between gap-3 border-b border-ink">
          <a href="#compressor" className="flex min-h-11 min-w-0 items-center gap-3 rounded-[4px] pr-2">
            <Mark />
            <span className="min-w-0 leading-tight">
              <span className="block text-[17px] font-bold tracking-[-0.02em]">ZeroByteMode</span>
              <span className="silk block truncate text-muted">ZB-1 · Local image compressor</span>
            </span>
          </a>
          <a
            href="https://github.com/wilfgrainger/zerobytemode"
            target="_blank"
            rel="noreferrer"
            className="silk inline-flex min-h-11 items-center gap-2 rounded-[4px] border border-ink/70 px-3 text-ink transition hover:bg-ink hover:text-chassis"
          >
            <CodeIcon />
            <span className="hidden sm:inline">View source</span>
            <span className="sr-only sm:hidden">View source</span>
          </a>
        </header>

        <div
          id="compressor"
          className="grid scroll-mt-2 gap-x-6 gap-y-3 pb-12 pt-4 sm:gap-y-5 sm:pt-6 lg:grid-cols-[minmax(0,1fr)_21rem] lg:items-start lg:pt-8"
        >
          {/* Two columns on a wide screen; below that the wrappers dissolve and `order` sets the sequence. */}
          <div className="contents lg:flex lg:min-w-0 lg:flex-col lg:gap-5">
            {/* Intro and the main display. */}
            <div className="order-1">
              <h1 className="text-[1.75rem] font-bold leading-[1.1] tracking-[-0.035em] sm:text-[2.6rem]">
                Compress images on your device.
              </h1>
              <p className="mt-2 max-w-3xl font-mono text-[13px] leading-5 text-muted sm:text-sm sm:leading-6">
                JPEG, PNG, WebP, AVIF. Our own Rust PNG engine, compiled to WebAssembly. 0 bytes uploaded.
              </p>

              <div className="lcd mt-4 rounded-[6px] p-3.5 sm:mt-5 sm:p-5" role="group" aria-label="Batch readout">
                <div className="flex items-center justify-between gap-3 border-b border-white/10 pb-2.5">
                  <p className="flex items-center gap-2.5">
                    <span
                      aria-hidden="true"
                      className={`h-2 w-2 rounded-full ${machineState === "BUSY" ? "led-busy bg-signal" : machineState === "FAULT" ? "bg-[#e5484d]" : machineState === "DONE" ? "bg-[#2fbf71]" : "bg-signal"}`}
                    />
                    <span className="font-mono text-sm font-bold tracking-[0.08em] text-signal">{machineState}</span>
                  </p>
                  <p className="silk text-right text-[#a9a597]">
                    Local session<span className="hidden sm:inline"> · No upload path</span>
                  </p>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
                  <Readout label="In" value={displayIn.value} unit={displayIn.unit} />
                  <Readout label="Out" value={displayOut.value} unit={displayOut.unit} />
                  <Readout label={anyGrew ? "Grew" : "Saved"} value={displaySaved.replace("-", "")} unit="%" />
                  <Readout label="Time" value={displayTime.value} unit={displayTime.unit} />
                </div>
              </div>
            </div>

            {/* Input */}
            <section aria-labelledby="input-title" className="order-2">
              <PanelHead index="01" title="Input" note="JPEG · PNG · WebP · AVIF" />
              <div
                onDragOver={(event) => {
                  event.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={(event) => {
                  event.preventDefault();
                  if (event.currentTarget === event.target) setDragging(false);
                }}
                onDrop={onDrop}
                data-dragging={dragging || undefined}
                className={`drop-zone crop mt-3 flex flex-col items-center justify-center px-5 text-center transition-colors sm:flex-row sm:justify-between sm:gap-6 sm:text-left ${
                  items.length ? "min-h-28 py-4" : "min-h-44 py-6 sm:min-h-52"
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={FILE_ACCEPT}
                  multiple
                  aria-label="Image files"
                  tabIndex={-1}
                  onChange={onFileInput}
                  className="sr-only"
                />
                <div className="flex flex-col items-center gap-1 sm:flex-row sm:gap-4">
                  <UploadIcon className="hidden h-8 w-8 shrink-0 text-ink sm:block" />
                  <div>
                    <h2 id="input-title" className="text-[17px] font-bold tracking-[-0.01em]">
                      {dragging ? "Release to add" : (
                        <>
                          <span className="sm:hidden">{items.length ? "Add more images" : "Pick images to compress"}</span>
                          <span className="hidden sm:inline">{items.length ? "Drop more images here" : "Drop images here"}</span>
                        </>
                      )}
                    </h2>
                    <p className="mt-0.5 font-mono text-[13px] text-muted">Any number of files. Read locally.</p>
                  </div>
                </div>
                <div className="keybed mt-4 shrink-0 pb-3 sm:mt-0">
                  <GlassButton
                    size="lg"
                    tint={0.82}
                    className="key-signal rounded-[6px] px-7 font-mono text-[15px] font-bold"
                    style={{ "--glass-tint": "#ff5a1f" } as CSSProperties}
                    onClick={() => fileInputRef.current?.click()}
                    icon={<UploadIcon className="h-[18px] w-[18px]" />}
                    iconPosition="start"
                  >
                    Choose images
                  </GlassButton>
                </div>
              </div>
              {notice && (
                <div
                  className="mt-3 flex flex-col gap-3 rounded-[4px] border border-ink bg-[#fff4d6] px-4 py-3 text-sm leading-6 text-ink sm:flex-row sm:items-center sm:justify-between"
                  role="status"
                  aria-live="polite"
                >
                  <p>{notice}</p>
                  {workerStatus === "error" && (
                    <button
                      type="button"
                      onClick={retryWorker}
                      className="min-h-11 shrink-0 rounded-[4px] bg-ink px-4 font-mono text-sm font-bold text-chassis"
                    >
                      Retry worker
                    </button>
                  )}
                </div>
              )}
            </section>

            {/* Output queue */}
            <section className="order-4 min-w-0" aria-labelledby="queue-title">
              <PanelHead
                index="03"
                title="Output"
                note={items.length ? `${completed.length}/${items.length}` : undefined}
              />
              {!items.length && (
                <p className="py-5 font-mono text-[13px] leading-5 text-muted">
                  Queue empty. Each file gets its own before and after readout here.
                </p>
              )}

              {items.length > 0 && (
                <>
                  <div className="flex items-center justify-between gap-4 pb-1 pt-3">
                    <h2 id="queue-title" className="text-[17px] font-bold tracking-[-0.01em]">
                      Batch queue
                    </h2>
                    <p className="font-mono text-[13px] text-muted" aria-live="polite">
                      {completed.length} of {items.length} complete
                    </p>
                  </div>
                  <span aria-hidden="true" className="block h-1 w-full overflow-hidden bg-ink/10">
                    <span
                      className="block h-full bg-signal transition-[width] duration-500"
                      style={{ width: `${progress * 100}%` }}
                    />
                  </span>
                  {anyGrew && (
                    <p className="mt-3 flex gap-2 text-sm leading-5 text-ink">
                      <WarningIcon />
                      Some outputs grew. Keep those originals, or try another format or a lower quality.
                    </p>
                  )}

                  <ul className="divide-y divide-hairline border-b border-hairline">
                    {items.map((item) => {
                      const hasOutput = typeof item.outputSize === "number";
                      const grew = hasOutput && (item.outputSize as number) > item.file.size;
                      const saved = hasOutput ? percentSaved(item.file.size, item.outputSize as number) : null;
                      const encoder = engineLabel(item.engineUsed);
                      const lineage = engineLineage(item.engineUsed);
                    const detail = describeEngineDetail(item.engineDetail);

                      return (
                        <li
                          key={item.id}
                          className="queue-row grid grid-cols-[3.5rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 py-3 sm:grid-cols-[4.5rem_minmax(0,1fr)_auto] sm:gap-x-4"
                        >
                          <button
                            type="button"
                            onClick={() => setSelectedId(item.id)}
                            className="relative h-14 w-14 overflow-hidden rounded-[4px] bg-ink/10 ring-1 ring-ink/20 transition hover:ring-2 hover:ring-ink sm:h-[4.5rem] sm:w-[4.5rem]"
                            aria-label={`Preview ${item.file.name}`}
                          >
                            <Image
                              src={item.outputUrl || item.originalUrl}
                              alt=""
                              fill
                              unoptimized
                              className="object-cover"
                            />
                          </button>

                          <div className="min-w-0">
                            <p className="truncate font-mono text-sm font-semibold">{item.file.name}</p>
                            <p className="mt-0.5 font-mono text-[13px] tabular-nums text-muted">
                              {formatBytes(item.file.size)}
                              {hasOutput ? ` → ${formatBytes(item.outputSize as number)}` : ""}
                            </p>
                            <p className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 font-mono text-xs">
                              <span className="inline-flex items-center gap-1.5">
                                <span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full ${STATUS_LED[item.status]}`} />
                                <span className="font-semibold">{item.status}</span>
                              </span>
                              {encoder && (
                                <span
                                  className={`truncate rounded-[3px] px-1.5 py-px font-semibold ${
                                    lineage === "Rust" ? "bg-ink text-signal" : "border border-ink/30 text-ink"
                                  }`}
                                >
                                  {item.engineUsed === "rust"
                                    ? "Rust engine"
                                    : item.engineUsed === "rust-lossless"
                                      ? "Rust engine · exact"
                                      : `${lineage && !encoder.includes(lineage) ? `${lineage} · ` : ""}${encoder}`}
                                </span>
                              )}
                            </p>
                            {item.status === "done" && (
                              <p className="mt-1 font-mono text-xs leading-4 tabular-nums text-muted">
                                {item.elapsedMs !== undefined && (
                                  <span className="hidden sm:inline">
                                    {Math.round(item.elapsedMs)} ms{detail ? " · " : ""}
                                  </span>
                                )}
                                {detail && (
                                  <>
                                    <span className="whitespace-nowrap">{detail.encode}</span>
                                    {detail.compare && (
                                      <>
                                        {" · "}
                                        <span className="whitespace-nowrap">{detail.compare}</span>
                                      </>
                                    )}
                                  </>
                                )}
                              </p>
                            )}
                          </div>

                          <div className="flex flex-col items-end gap-1.5 sm:flex-row sm:items-center sm:gap-3">
                            <div className={`lcd min-w-[4.75rem] rounded-[4px] px-2 py-1.5 text-right ${hasOutput ? "" : "hidden sm:block"}`}>
                              <span className="seg text-lg">{saved === null ? "--" : String(Math.abs(saved))}</span>
                              <span className="ml-1 font-mono text-xs font-semibold text-[#a9a597]">
                                {saved === null ? "%" : grew ? "% UP" : "% OFF"}
                              </span>
                            </div>
                            <div className="flex items-center gap-1">
                              {item.status === "done" && (
                                <button
                                  type="button"
                                  onClick={() => downloadItem(item)}
                                  className="inline-flex h-11 min-w-11 items-center justify-center gap-2 rounded-[4px] border border-ink bg-[#f7f5ef] font-mono text-[13px] font-bold shadow-[inset_0_-2px_0_rgba(20,20,18,0.15)] transition hover:bg-ink hover:text-chassis sm:px-3.5"
                                >
                                  <DownloadIcon />
                                  <span className="sr-only sm:not-sr-only">Download</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => removeItem(item.id)}
                                disabled={item.status === "processing"}
                                className="grid h-11 w-11 place-items-center rounded-[4px] text-muted transition hover:bg-ink/10 hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
                                aria-label={`Remove ${item.file.name}`}
                              >
                                <CloseIcon />
                              </button>
                            </div>
                          </div>

                          {grew && (
                            <p className="col-span-3 col-start-1 flex gap-1.5 text-[13px] leading-5 sm:col-span-2 sm:col-start-2">
                              <WarningIcon />
                              <span>Larger than the original. Keep the original, or try another format or a lower quality.</span>
                            </p>
                          )}
                          {item.error && (
                            <p className="col-span-3 col-start-1 break-words text-[13px] font-semibold text-[#b4232a] [overflow-wrap:anywhere] sm:col-span-2 sm:col-start-2">
                              {item.error}
                            </p>
                          )}
                        </li>
                      );
                    })}
                  </ul>

                  <GlassCard
                    tint={0.8}
                    style={{ "--glass-tint": "#141412" } as CSSProperties}
                    className="batch-bar fixed inset-x-2 bottom-[calc(0.5rem+env(safe-area-inset-bottom))] z-40 rounded-[10px] p-2 pl-3.5 lg:sticky lg:inset-x-auto lg:bottom-4 lg:mt-4"
                    role="group"
                    aria-label="Batch transport"
                  >
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 lg:flex-nowrap">
                      <p className="flex min-w-0 flex-1 items-center gap-2 font-mono text-[13px] font-semibold tabular-nums">
                        <span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full ${processing ? "led-busy bg-signal" : failed ? "bg-[#e5484d]" : completed.length === items.length ? "bg-[#2fbf71]" : "bg-signal"}`} />
                        {processing
                          ? `RUN ${Math.min(completed.length + 1, items.length)}/${items.length}`
                          : completed.length && !hasCompressible
                            ? `${completed.length} READY · ${savedBytes > 0 ? `−${formatBytes(savedBytes)}` : formatBytes(totalOutput)}`
                            : `${items.length} FILE${items.length === 1 ? "" : "S"} · ${formatBytes(queuedBytes)}`}
                      </p>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={clearAll}
                          className="min-h-11 rounded-[6px] px-3 font-mono text-[13px] font-bold transition hover:bg-white/10"
                        >
                          Clear
                        </button>
                        {processing && (
                          <button
                            type="button"
                            onClick={cancelCompression}
                            className="min-h-11 rounded-[6px] px-3 font-mono text-[13px] font-bold text-[#ff9b8f] transition hover:bg-white/10"
                          >
                            Cancel batch
                          </button>
                        )}
                      </div>
                      <div className="flex w-full items-center justify-end gap-1.5 empty:hidden lg:w-auto">
                        {completed.length > 1 && (
                          <GlassButton
                            size="lg"
                            material="tinted"
                            onClick={downloadAll}
                            icon={<DownloadIcon />}
                            iconPosition="start"
                            className={`rounded-[6px] px-4 font-mono text-sm font-bold ${zipIsPrimary ? "bg-signal text-ink" : "bg-[#46443d] text-chassis"}`}
                          >
                            Download ZIP
                          </GlassButton>
                        )}
                        {(actionBusy || hasCompressible) && (
                          <GlassActionButton
                            size="lg"
                            material="tinted"
                            className="rounded-[6px] bg-signal font-mono text-sm font-bold text-ink"
                            pendingLabel="Compressing"
                            successLabel="Done"
                            errorLabel="Worker not ready"
                            resetAfter={ACTION_RESET_MS}
                            resetKey={actionResetKey}
                            disabled={!actionBusy && workerStatus !== "ready"}
                            onAction={runBatch}
                          >
                            Compress batch
                          </GlassActionButton>
                        )}
                      </div>
                    </div>
                  </GlassCard>
                </>
              )}
            </section>
          </div>

          <div className="contents lg:block">
            {/* Controls */}
            <section className="order-3" aria-labelledby="settings-title">
              <div className="rounded-[6px] border border-ink/25 bg-panel p-4 shadow-[0_1px_0_#fff_inset,0_1px_2px_rgba(20,20,18,0.08)]">
                <h2 id="settings-title" className="sr-only">Compression settings</h2>
                <PanelHead index="02" title="Controls" note={processing ? "Locked" : undefined} />

                <div className="mt-4 flex items-center justify-between gap-3">
                  <label htmlFor="quality" className="silk text-ink">
                    Quality
                  </label>
                  <output htmlFor="quality" className="lcd rounded-[4px] px-2.5 py-1.5">
                    <span className="seg text-lg">{String(quality).padStart(3, "!")}</span>
                  </output>
                </div>
                <GlassTabs
                  aria-label="Quality preset"
                  size="lg"
                  className="mt-3 flex w-full !rounded-[6px] bg-ink/[0.08] font-mono [&>[role=radio]]:h-11 [&>[role=radio]]:flex-1 [&>[role=radio]]:!rounded-[4px] [&>[role=radio][aria-checked=false]]:text-muted"
                  value={qualityPreset}
                  onValueChange={(next) => {
                    if (processing) return;
                    const preset = QUALITY_PRESETS.find((option) => option.value === next);
                    if (preset) setQuality(preset.quality);
                  }}
                  options={QUALITY_PRESETS.map(({ value, label }) => ({ value, label }))}
                />
                <input
                  id="quality"
                  type="range"
                  min="20"
                  max="100"
                  value={quality}
                  disabled={processing}
                  aria-describedby="quality-hint"
                  onChange={(event) => setQuality(Number(event.target.value))}
                  className="zbm-range mt-2"
                  style={{ "--fill": `${((quality - 20) / 80) * 100}%` } as CSSProperties}
                />
                <div aria-hidden="true" className="flex justify-between px-0.5 font-mono text-xs text-muted">
                  {[20, 40, 60, 80, 100].map((tick) => (
                    <span key={tick}>{tick}</span>
                  ))}
                </div>
                <p id="quality-hint" className="mt-2 text-[13px] leading-5 text-muted">
                  Lower is smaller. PNG optimisation stays lossless.
                </p>

                <div className="mt-4 grid grid-cols-2 gap-3 border-t border-hairline pt-4">
                  <div className="relative">
                    <label htmlFor="format" className="silk block text-ink">
                      Format
                    </label>
                    <select
                      id="format"
                      value={format}
                      disabled={processing}
                      aria-describedby="format-hint"
                      onChange={(event) => onFormatChange(event.target.value as OutputFormat)}
                      className={SELECT}
                    >
                      {FORMAT_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                    <ChevronIcon />
                  </div>
                  <div className="relative">
                    <label htmlFor="engine" className="silk block text-ink">
                      Engine
                    </label>
                    <select
                      id="engine"
                      value={engine}
                      disabled={processing}
                      onChange={(event) => onEngineChange(event.target.value as CompressionEngine)}
                      className={SELECT}
                    >
                      {ENGINE_CHOICES.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                    <ChevronIcon />
                  </div>
                </div>
                <p id="format-hint" className="mt-2.5 text-[13px] leading-5 text-muted">
                  {currentFormat?.hint}. Settings lock when a batch starts.
                </p>
              </div>
            </section>

          </div>

          {/* Engine module */}
          <section aria-labelledby="engine-title" className="order-5 lg:col-span-2">
            <div className="lcd rounded-[6px] p-4 text-[#efede6] lg:p-6">
              <div className="flex items-center justify-between gap-3 border-b border-white/10 pb-2.5">
                <p className="silk text-[#a9a597]">
                  <span className="mr-2">04</span>Engine module
                </p>
                <p className="font-mono text-sm font-bold tracking-[0.04em] text-signal">RUST/WASM</p>
              </div>
              <div className="lg:grid lg:grid-cols-3 lg:gap-8 lg:pt-1">
              <div>
              <h2 id="engine-title" className="mt-3.5 text-[17px] font-bold leading-6 tracking-[-0.01em]">
                {RUST_ENGINE_LABEL}
              </h2>
              <p className="mt-1.5 text-[13px] leading-5 text-[#c9c6bb]">{RUST_ENGINE_DESCRIPTION}</p>

              <figure className="mt-4 rounded-[4px] border border-white/10 p-3">
                <figcaption className="silk text-[#a9a597]">
                  Bench · quality {RUST_BENCH.quality} · {RUST_BENCH.fixture}
                </figcaption>
                <p className="mt-2 flex items-baseline gap-2">
                  <span className="seg text-[34px]">{(RUST_BENCH.oxipng / RUST_BENCH.rust).toFixed(1)}</span>
                  <span className="font-mono text-xs font-semibold text-[#a9a597]">× smaller than lossless OxiPNG</span>
                </p>
                <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 font-mono text-[13px] tabular-nums">
                  <dt className="text-[#a9a597]">Input</dt>
                  <dd className="text-right">{RUST_BENCH.input.toLocaleString("en-GB")} B</dd>
                  <dt className="font-bold text-signal">Rust</dt>
                  <dd className="text-right">
                    {RUST_BENCH.rust.toLocaleString("en-GB")} B · {RUST_BENCH.psnr} dB
                  </dd>
                  <dt className="text-[#a9a597]">OxiPNG</dt>
                  <dd className="text-right">{RUST_BENCH.oxipng.toLocaleString("en-GB")} B · lossless</dd>
                </dl>
                <p className="mt-2 text-xs leading-4 text-[#a9a597]">
                  Lossy palette against lossless. Measured in tests/rust-engine.spec.ts.
                </p>
              </figure>
              </div>

              <ul className="mt-4 grid content-start gap-2 text-[13px] leading-5 text-[#dedbd0]">
                {RUST_ENGINE_FACTS.map((fact) => (
                  <li key={fact} className="flex gap-2.5">
                    <span aria-hidden="true" className="mt-[7px] h-1.5 w-1.5 shrink-0 bg-signal" />
                    {fact}
                  </li>
                ))}
              </ul>

              <table className="mt-4 h-fit w-full border-collapse font-mono text-[13px]">
                <caption className="sr-only">Codec stack</caption>
                <thead>
                  <tr className="silk text-left text-[#a9a597]">
                    <th scope="col" className="pb-1.5 font-semibold">Lang</th>
                    <th scope="col" className="pb-1.5 font-semibold">Codec</th>
                    <th scope="col" className="pb-1.5 text-right font-semibold">Job</th>
                  </tr>
                </thead>
                <tbody>
                  {CODEC_PLATE.map((row) => {
                    const used = row.ids.some((id) => usedEngines.has(id));
                    return (
                      <tr key={row.codec} className="border-t border-white/10">
                        <td className={`py-2 pr-2 font-bold ${row.lang === "Rust" ? "text-signal" : "text-[#c9c6bb]"}`}>
                          {row.lang}
                        </td>
                        <td className="py-2 pr-2">
                          <span className="inline-flex items-center gap-2">
                            <span
                              aria-hidden="true"
                              className={`h-1.5 w-1.5 rounded-full ${used ? "bg-[#2fbf71]" : "bg-white/15"}`}
                            />
                            {row.codec}
                            {used && <span className="sr-only"> (used in this session)</span>}
                          </span>
                        </td>
                        <td className="py-2 text-right text-[#c9c6bb]">{row.job}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              </div>
            </div>
          </section>
        </div>

        <section aria-labelledby="privacy-title" className="border-t border-ink py-8">
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] lg:gap-10">
            <div>
              <p className="silk text-muted">05 Privacy</p>
              <h2 id="privacy-title" className="mt-2 text-[17px] font-bold tracking-[-0.01em]">
                Private by design
              </h2>
              <p className="mt-1.5 max-w-sm text-sm leading-6 text-muted">
                No account. No paywall. All unlocked: every codec and control, MIT licensed.
              </p>
            </div>
            <dl className="grid gap-5 text-sm leading-6 sm:grid-cols-3">
              {[
                ["Local session", "Files are read and compressed inside this tab. Close it and they are gone."],
                ["No upload path", "No upload endpoint, login or analytics. The CSP only allows this origin."],
                ["Auditable", "Open source. Each file reports the encoder that actually produced it."],
              ].map(([term, detail]) => (
                <div key={term} className="border-t border-hairline pt-3">
                  <dt className="font-mono text-[13px] font-bold">{term}</dt>
                  <dd className="mt-1 text-muted">{detail}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>
      </div>

      {selected && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/80 p-3 sm:p-6"
          role="dialog"
          aria-modal="true"
          aria-labelledby="preview-title"
          aria-describedby="preview-description"
          onMouseDown={(event) => {
            if (event.currentTarget === event.target) setSelectedId(null);
          }}
        >
          <div
            ref={dialogRef}
            className="flex max-h-full w-full max-w-5xl flex-col overflow-hidden rounded-[8px] border border-ink bg-panel shadow-2xl"
          >
            <div className="flex items-center justify-between gap-4 border-b border-ink/20 px-4 py-3">
              <div className="min-w-0">
                <p id="preview-title" className="truncate font-mono text-sm font-bold">
                  {selected.file.name}
                </p>
                <p id="preview-description" className="font-mono text-[13px] tabular-nums text-muted">
                  Original {formatBytes(selected.file.size)}
                  {typeof selected.outputSize === "number"
                    ? ` · Output ${formatBytes(selected.outputSize)} · ${formatSizeDelta(selected.file.size, selected.outputSize)}`
                    : ""}
                </p>
              </div>
              <button
                ref={closeButtonRef}
                type="button"
                onClick={() => setSelectedId(null)}
                className="min-h-11 shrink-0 rounded-[4px] bg-ink px-5 font-mono text-sm font-bold text-chassis transition hover:bg-black"
              >
                Close
              </button>
            </div>
            <div className="checkerboard grid min-h-[60vh] gap-px bg-ink/20 md:grid-cols-2">
              <figure className="relative min-h-[30vh]">
                <Image
                  src={selected.originalUrl}
                  alt={`Original ${selected.file.name}`}
                  fill
                  unoptimized
                  className="object-contain p-4"
                />
                <figcaption className="silk absolute left-3 top-3 rounded-[3px] bg-ink px-2 py-1 text-chassis">
                  Original
                </figcaption>
              </figure>
              <figure className="relative min-h-[30vh]">
                <Image
                  src={selected.outputUrl || selected.originalUrl}
                  alt={`Compressed ${selected.file.name}`}
                  fill
                  unoptimized
                  className="object-contain p-4"
                />
                <figcaption className="silk absolute left-3 top-3 rounded-[3px] bg-signal px-2 py-1 text-ink">
                  {selected.outputUrl ? "Compressed" : "Awaiting compression"}
                </figcaption>
              </figure>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
