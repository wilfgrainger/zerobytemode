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
  FILE_ACCEPT,
  OutputFormat,
  createCompressionRequest,
  engineLabel,
  formatSizeDelta,
  normaliseImageFile,
  outputFilename,
  uniqueFilename,
} from "../lib/compression";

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
  request?: CompressionRequest;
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
}

const FORMAT_OPTIONS: Array<{ value: OutputFormat; label: string; hint: string }> = [
  { value: "auto", label: "Auto", hint: "Preserve the source format" },
  { value: "image/jpeg", label: "JPEG", hint: "Compatible photographic output" },
  { value: "image/webp", label: "WebP", hint: "Small, widely supported output" },
  { value: "image/avif", label: "AVIF", hint: "Smallest modern output" },
  { value: "image/png", label: "PNG", hint: "Lossless output" },
];

const ENGINE_OPTIONS: Array<{ value: CompressionEngine; label: string }> = [
  { value: "autopilot", label: "Auto-pilot" },
  { value: "mozjpeg", label: "MozJPEG" },
  { value: "oxipng", label: "OxiPNG" },
  { value: "webp", label: "libwebp" },
  { value: "avif", label: "libavif" },
  { value: "browser", label: "Browser native" },
];

const FIXED_ENGINE_FORMAT: Partial<Record<CompressionEngine, OutputFormat>> = {
  mozjpeg: "image/jpeg",
  oxipng: "image/png",
  webp: "image/webp",
  avif: "image/avif",
};

type QualityPreset = "small" | "balanced" | "sharp";

const QUALITY_PRESETS: Array<{ value: QualityPreset; label: string; quality: number }> = [
  { value: "small", label: "Small", quality: 60 },
  { value: "balanced", label: "Balanced", quality: 82 },
  { value: "sharp", label: "Best", quality: 92 },
];

const ACTION_RESET_MS = 2400;

const STATUS_STYLE: Record<FileStatus, string> = {
  staged: "bg-slate-900/[0.06] text-slate-700",
  pending: "bg-sky-100 text-sky-900",
  processing: "bg-violet-100 text-violet-900",
  done: "bg-emerald-100 text-emerald-900",
  error: "bg-rose-100 text-rose-900",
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

const ShieldIcon = ({ className }: { className?: string }) => (
  <Icon className={className}>
    <path d="M12 3.25 19 6v5.2c0 4.15-2.62 7.95-7 9.55-4.38-1.6-7-5.4-7-9.55V6l7-2.75Z" />
    <path d="m9 12 2 2 4-4" />
  </Icon>
);

const CodeIcon = () => (
  <Icon>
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

const PANEL =
  "rounded-[28px] border border-white/80 bg-white/75 shadow-[0_24px_60px_-28px_rgba(46,16,101,0.35)] backdrop-blur-2xl backdrop-saturate-150";

const SELECT =
  "mt-2 min-h-12 w-full cursor-pointer appearance-none rounded-2xl border border-slate-900/10 bg-white/90 py-3 pl-4 pr-11 text-sm font-semibold text-slate-900 shadow-[inset_0_1px_0_rgba(255,255,255,0.9),0_1px_2px_rgba(15,23,42,0.06)] transition hover:border-violet-400/60 disabled:cursor-not-allowed disabled:opacity-60";

const ChevronIcon = () => (
  <Icon className="pointer-events-none absolute bottom-3.5 right-4 h-5 w-5 text-slate-600">
    <path d="m7 10 5 5 5-5" />
  </Icon>
);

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
        item.id === next.id ? { ...item, status: "processing", error: undefined } : item,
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

  const summary = [
    { label: "Queued", value: String(items.length) },
    { label: "Ready", value: String(completed.length) },
    {
      label: "Processed input",
      value: completed.length ? formatBytes(completedOriginal) : "—",
    },
    { label: "Output", value: completed.length ? formatBytes(totalOutput) : "—" },
  ];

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
    const fixedFormat = FIXED_ENGINE_FORMAT[engine];
    if (fixedFormat && fixedFormat !== nextFormat) setEngine("autopilot");
  };

  const onEngineChange = (nextEngine: CompressionEngine) => {
    setEngine(nextEngine);
    const fixedFormat = FIXED_ENGINE_FORMAT[nextEngine];
    if (fixedFormat) setFormat(fixedFormat);
  };


  return (
    <main className="relative min-h-screen overflow-x-clip text-slate-950">
      <div className="relative z-10 mx-auto max-w-7xl px-4 pb-12 sm:px-8 lg:px-10">
        <header className="flex min-h-20 items-center justify-between gap-4 pt-2">
          <a
            href="#compressor"
            className="group flex min-h-11 min-w-0 items-center gap-3 rounded-2xl pr-2"
          >
            <span className="brand-mark grid h-11 w-11 shrink-0 place-items-center rounded-[14px] text-sm font-black tracking-[-0.06em] text-white shadow-lg shadow-violet-900/25 transition group-hover:-translate-y-0.5">
              ZB
            </span>
            <span className="min-w-0">
              <span className="block truncate text-base font-black tracking-[-0.025em]">
                ZeroByteMode
              </span>
              <span className="block truncate text-xs font-semibold text-slate-700">
                Open source · local only
              </span>
            </span>
          </a>

          <GlassButton asChild size="lg" icon={<CodeIcon />} iconPosition="start">
            <a href="https://github.com/wilfgrainger/zerobytemode" target="_blank" rel="noreferrer">
              <span className="hidden sm:inline">View source</span>
              <span className="sr-only sm:hidden">View source</span>
            </a>
          </GlassButton>
        </header>

        <section className="grid items-center gap-12 pb-12 pt-10 sm:pt-16 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,0.75fr)] lg:gap-12 lg:pb-16 lg:pt-20">
          <div>
            <p className="inline-flex min-h-9 items-center gap-2 rounded-full border border-white/80 bg-white/70 px-3.5 text-sm font-bold text-emerald-900 shadow-sm backdrop-blur-xl">
              <ShieldIcon className="h-4 w-4 text-emerald-700" />
              Images never leave your device
            </p>

            <h1 className="mt-7 max-w-4xl text-[2.7rem] font-black leading-[0.95] tracking-[-0.055em] sm:text-7xl lg:text-[4.6rem] xl:text-[5rem]">
              Serious image compression.
              <span className="hero-gradient mt-2 block pb-2">Private by design.</span>
            </h1>

            <p className="mt-6 max-w-2xl text-lg leading-8 text-slate-700 sm:text-xl sm:leading-9">
              Batch-compress JPEG, PNG, WebP and AVIF in your browser with open codecs,
              honest results and full controls.
            </p>

            <p className="mt-5 text-xl font-black tracking-[-0.025em] text-slate-950 sm:text-2xl">
              No account. No paywall.
            </p>

            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <GlassButton
                asChild
                size="lg"
                material="tinted"
                className="bg-slate-950 text-white"
                icon={<UploadIcon className="h-5 w-5" />}
              >
                <a href="#compressor">Compress images</a>
              </GlassButton>
              <GlassButton asChild size="lg">
                <a href="#how-it-works">See how it works</a>
              </GlassButton>
            </div>

            <p className="mt-5 text-sm leading-6 text-slate-700">
              Nothing to install. Your queue disappears when this tab closes.
            </p>
          </div>

          <div className="relative mx-auto w-full max-w-md lg:mr-0">
            <div aria-hidden="true" className="absolute inset-0 -z-0">
              <span className="orb orb-violet absolute -left-8 -top-10 h-44 w-44 rounded-full sm:h-52 sm:w-52" />
              <span className="orb orb-cyan absolute -right-6 top-1/3 h-36 w-36 rounded-full sm:h-44 sm:w-44" />
              <span className="orb orb-pink absolute -bottom-10 left-1/4 h-40 w-40 rounded-full" />
            </div>
            <GlassCard className="relative p-5 sm:p-7" role="group" aria-label="Local session">
              <div className="flex items-center justify-between gap-3">
                <p className="flex items-center gap-2 text-sm font-bold">
                  <span className="h-2.5 w-2.5 rounded-full bg-emerald-500 shadow-[0_0_0_4px_rgba(16,185,129,0.18)]" />
                  Local session
                </p>
                <span className="font-mono text-xs font-semibold uppercase tracking-[0.12em] opacity-75">
                  No upload path
                </span>
              </div>

              <p className="mt-6 text-xs font-black uppercase tracking-[0.18em] text-violet-800">
                The whole journey
              </p>
              <ol className="mt-4 grid gap-3">
                {[
                  ["01", "Choose", "Read from your device"],
                  ["02", "Compress", "Process inside a Web Worker"],
                  ["03", "Download", "Save the result or a ZIP"],
                ].map(([number, title, detail]) => (
                  <li
                    key={number}
                    className="grid grid-cols-[2.75rem_1fr] items-center gap-3 rounded-2xl border border-slate-900/[0.07] bg-white/55 p-3"
                  >
                    <span className="grid h-11 w-11 place-items-center rounded-xl bg-slate-950 font-mono text-xs font-bold text-white">
                      {number}
                    </span>
                    <span>
                      <span className="block text-sm font-black">{title}</span>
                      <span className="block text-sm leading-5 opacity-80">{detail}</span>
                    </span>
                  </li>
                ))}
              </ol>

              <div className="mt-5 flex flex-wrap gap-2">
                {["MozJPEG", "OxiPNG", "libwebp", "libavif"].map((codec) => (
                  <span
                    key={codec}
                    className="rounded-full border border-slate-900/10 bg-white/70 px-3 py-1.5 font-mono text-xs font-semibold"
                  >
                    {codec}
                  </span>
                ))}
              </div>
            </GlassCard>
          </div>
        </section>

        <dl className={`${PANEL} grid grid-cols-2 overflow-hidden sm:grid-cols-4`}>
          {[
            ["Uploads", "None"],
            ["Accounts", "None"],
            ["Paid tier", "None"],
            ["Licence", "Open source"],
          ].map(([term, detail], index) => (
            <div
              key={term}
              className={`p-4 sm:p-5 ${index % 2 === 0 ? "border-r border-slate-900/[0.08]" : ""} ${index < 2 ? "border-b border-slate-900/[0.08] sm:border-b-0" : ""} ${index > 0 ? "sm:border-l sm:border-slate-900/[0.08]" : ""}`}
            >
              <dt className="text-xs font-bold uppercase tracking-[0.14em] text-slate-700">
                {term}
              </dt>
              <dd className="mt-1 text-lg font-black tracking-[-0.025em]">{detail}</dd>
            </div>
          ))}
        </dl>

        <section id="compressor" className="mt-16 scroll-mt-6 sm:mt-24" aria-labelledby="compressor-title">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-xs font-black uppercase tracking-[0.18em] text-violet-800">
                Local compressor
              </p>
              <h2 id="compressor-title" className="mt-2 text-3xl font-black tracking-[-0.045em] sm:text-4xl">
                Turn large images into useful files
              </h2>
            </div>
            <span className="inline-flex min-h-9 w-fit items-center gap-2 rounded-full bg-slate-950 px-4 text-xs font-black uppercase tracking-[0.14em] text-white shadow-lg shadow-slate-950/20">
              <span className="h-2 w-2 rounded-full bg-emerald-400" aria-hidden="true" />
              All unlocked
            </span>
          </div>

          <div className="mt-6 grid gap-4 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] lg:gap-5">
            <aside className={`${PANEL} p-5 sm:p-6 lg:sticky lg:top-6 lg:self-start`} aria-labelledby="settings-title">
              <p className="text-xs font-black uppercase tracking-[0.18em] text-violet-800">Output</p>
              <h3 id="settings-title" className="mt-2 text-2xl font-black tracking-[-0.035em]">
                Compression settings
              </h3>
              <p className="mt-2 text-sm leading-6 text-slate-700">
                Choose the balance you need, or leave Auto-pilot to decide.
              </p>

              <div className="mt-6 rounded-[22px] border border-slate-900/[0.07] bg-white/70 p-4">
                <div className="flex items-center justify-between gap-3">
                  <label htmlFor="quality" className="text-sm font-black">
                    Quality
                  </label>
                  <output
                    htmlFor="quality"
                    className="rounded-lg bg-violet-100 px-2.5 py-1 font-mono text-sm font-bold text-violet-900"
                  >
                    {quality}%
                  </output>
                </div>
                <GlassTabs
                  aria-label="Quality preset"
                  size="lg"
                  className="mt-4 flex w-full [&>[role=radio]]:h-11 [&>[role=radio]]:flex-1 [&>[role=radio][aria-checked=false]]:text-neutral-700"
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
                  className="zbm-range mt-3"
                  style={{ "--fill": `${((quality - 20) / 80) * 100}%` } as CSSProperties}
                />
                <p id="quality-hint" className="mt-1 text-sm leading-5 text-slate-700">
                  Lower values create smaller files. PNG optimisation stays lossless.
                </p>
              </div>

              <div className="relative mt-4">
                <label htmlFor="format" className="block text-sm font-black">
                  Format
                </label>
                <select
                  id="format"
                  value={format}
                  disabled={processing}
                  onChange={(event) => onFormatChange(event.target.value as OutputFormat)}
                  className={SELECT}
                >
                  {FORMAT_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label} — {option.hint}
                    </option>
                  ))}
                </select>
                <ChevronIcon />
              </div>

              <div className="relative mt-4">
                <label htmlFor="engine" className="block text-sm font-black">
                  Engine
                </label>
                <select
                  id="engine"
                  value={engine}
                  disabled={processing}
                  onChange={(event) => onEngineChange(event.target.value as CompressionEngine)}
                  className={SELECT}
                >
                  {ENGINE_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
                <ChevronIcon />
              </div>

              <p className="mt-3 text-sm leading-5 text-slate-700">
                Settings are captured when a batch starts, so every file in that batch is consistent.
              </p>

              <div className="mt-5 flex gap-3 rounded-[22px] border border-emerald-700/15 bg-emerald-50/90 p-4 text-sm leading-6 text-emerald-950">
                <ShieldIcon className="mt-1 h-4 w-4 shrink-0 text-emerald-700" />
                <p>
                  Processing happens on this device. There is no image-upload endpoint, login
                  system or analytics tracker.
                </p>
              </div>
            </aside>

            <div className={`${PANEL} min-w-0 p-4 sm:p-6`}>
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
                className={`drop-zone group relative flex flex-col items-center justify-center overflow-hidden rounded-[24px] border-2 border-dashed px-5 text-center transition ${
                  items.length ? "min-h-56 py-8" : "min-h-80 py-12"
                } ${
                  dragging
                    ? "border-violet-500 bg-violet-50/90"
                    : "border-violet-300/80 bg-white/55 hover:border-violet-400"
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
                <span className="drop-icon grid h-16 w-16 place-items-center rounded-[20px] text-white shadow-xl shadow-violet-700/30 transition group-hover:-translate-y-1">
                  <UploadIcon className="h-7 w-7" />
                </span>
                <h2 className="mt-5 text-2xl font-black tracking-[-0.035em] sm:text-3xl">
                  {dragging ? "Release to add" : "Drop images here"}
                </h2>
                <p className="mt-2 max-w-md text-sm leading-6 text-slate-700 sm:text-base">
                  One image or a full batch. Files stay in this tab and are processed one at a time.
                </p>
                <GlassButton
                  size="lg"
                  material="tinted"
                  className="mt-6 bg-violet-700 text-white"
                  onClick={() => fileInputRef.current?.click()}
                >
                  Choose images
                </GlassButton>
                <p className="mt-4 text-xs font-bold uppercase tracking-[0.16em] text-slate-700">
                  JPEG · PNG · WebP · AVIF
                </p>
              </div>

              {notice && (
                <div
                  className="mt-4 flex flex-col gap-3 rounded-2xl border border-amber-700/20 bg-amber-50/95 px-4 py-3 text-sm leading-6 text-amber-950 sm:flex-row sm:items-center sm:justify-between"
                  role="status"
                  aria-live="polite"
                >
                  <p>{notice}</p>
                  {workerStatus === "error" && (
                    <button
                      type="button"
                      onClick={retryWorker}
                      className="min-h-11 shrink-0 rounded-xl bg-amber-950 px-4 text-sm font-black text-white"
                    >
                      Retry worker
                    </button>
                  )}
                </div>
              )}

              {items.length > 0 && (
                <div className="mt-6">
                  <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
                    <div className="min-w-0">
                      <h3 className="text-xl font-black tracking-[-0.025em]">Batch queue</h3>
                      <p className="text-sm font-semibold text-slate-700" aria-live="polite">
                        {completed.length} of {items.length} complete
                      </p>
                      <span aria-hidden="true" className="mt-2 block h-1.5 w-48 max-w-full overflow-hidden rounded-full bg-slate-900/10">
                        <span
                          className="progress-fill block h-full rounded-full transition-[width] duration-500"
                          style={{ width: `${progress * 100}%` }}
                        />
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
                      <GlassButton size="lg" onClick={clearAll}>
                        Clear
                      </GlassButton>
                      {completed.length > 1 && (
                        <GlassButton size="lg" onClick={downloadAll} icon={<DownloadIcon />} iconPosition="start">
                          Download ZIP
                        </GlassButton>
                      )}
                      {processing && (
                        <GlassButton size="lg" material="tinted" className="bg-rose-700 text-white" onClick={cancelCompression}>
                          Cancel batch
                        </GlassButton>
                      )}
                      {(actionBusy || hasCompressible) && (
                        <GlassActionButton
                          size="lg"
                          material="tinted"
                          className="bg-slate-950 text-white"
                          pendingLabel="Compressing"
                          successLabel="Batch finished"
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

                  <ul className="mt-5 space-y-3">
                    {items.map((item) => {
                      const hasOutput = typeof item.outputSize === "number";
                      const delta = hasOutput
                        ? formatSizeDelta(item.file.size, item.outputSize as number)
                        : null;
                      const grew = hasOutput && (item.outputSize as number) > item.file.size;
                      const ratio = hasOutput
                        ? Math.min(1, (item.outputSize as number) / Math.max(1, item.file.size))
                        : 1;
                      const encoder = engineLabel(item.engineUsed);

                      return (
                        <li
                          key={item.id}
                          className={`queue-row grid grid-cols-[4rem_minmax(0,1fr)] items-start sm:items-center gap-x-4 gap-y-3 rounded-[22px] border bg-white/80 p-3 shadow-sm sm:grid-cols-[4rem_minmax(0,1fr)_auto] ${
                            grew ? "border-amber-500/40" : "border-slate-900/[0.07]"
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => setSelectedId(item.id)}
                            className="relative h-16 w-16 overflow-hidden rounded-2xl bg-slate-100 ring-1 ring-slate-900/10 transition hover:ring-violet-500"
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
                            <div className="flex min-w-0 items-center gap-2">
                              <p className="truncate text-sm font-black sm:text-base">{item.file.name}</p>
                              <span
                                className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-black capitalize ${STATUS_STYLE[item.status]}`}
                              >
                                {item.status}
                              </span>
                            </div>
                            <p className="mt-1 text-sm text-slate-700">
                              {formatBytes(item.file.size)}
                              {hasOutput ? ` → ${formatBytes(item.outputSize as number)}` : ""}
                              {delta ? (
                                <>
                                  {" · "}
                                  <strong className={`whitespace-nowrap ${grew ? "text-amber-900" : "text-emerald-800"}`}>{delta}</strong>
                                </>
                              ) : null}
                            </p>
                            {hasOutput && (
                              <span aria-hidden="true" className="mt-2 block h-1.5 max-w-xs overflow-hidden rounded-full bg-slate-900/10">
                                <span
                                  className={`block h-full rounded-full ${grew ? "bg-amber-500" : "progress-fill"}`}
                                  style={{ width: `${ratio * 100}%` }}
                                />
                              </span>
                            )}
                            {encoder && (
                              <p className="mt-1.5 text-xs font-bold uppercase tracking-[0.1em] text-violet-800">
                                {encoder}
                              </p>
                            )}
                            {grew && (
                              <p className="mt-2 flex gap-1.5 rounded-xl bg-amber-50 px-2.5 py-1.5 text-sm font-semibold leading-5 text-amber-950">
                                <WarningIcon />
                                <span>
                                  Output is larger than the original. Keep the original, or try another
                                  format or a lower quality.
                                </span>
                              </p>
                            )}
                            {item.error && (
                              <p className="mt-1 break-words text-sm font-bold text-rose-800 [overflow-wrap:anywhere]">{item.error}</p>
                            )}
                          </div>

                          <div className="col-span-2 flex items-center justify-end gap-2 sm:col-span-1">
                            {item.status === "done" && (
                              <button
                                type="button"
                                onClick={() => downloadItem(item)}
                                className="inline-flex min-h-11 items-center gap-2 rounded-full bg-slate-950 px-4 text-sm font-black text-white transition hover:bg-violet-800"
                              >
                                <DownloadIcon />
                                Download
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => removeItem(item.id)}
                              disabled={item.status === "processing"}
                              className="grid h-11 w-11 place-items-center rounded-full text-slate-700 transition hover:bg-rose-50 hover:text-rose-800 disabled:cursor-not-allowed disabled:opacity-40"
                              aria-label={`Remove ${item.file.name}`}
                            >
                              <CloseIcon />
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </div>
          </div>

          <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:mt-5 lg:gap-5">
            {summary.map((item) => (
              <GlassCard key={item.label} className="rounded-[22px] p-4 sm:p-5">
                <dt className="text-xs font-bold uppercase tracking-[0.14em] opacity-80">{item.label}</dt>
                <dd className="mt-1 text-xl font-black tracking-[-0.03em] sm:text-2xl">{item.value}</dd>
              </GlassCard>
            ))}
          </dl>

          {completed.length > 0 && (
            <div
              data-grew={totalOutput > completedOriginal || undefined}
              className="results-banner mt-4 flex flex-col gap-4 rounded-[28px] p-5 text-white shadow-[0_24px_60px_-24px_rgba(6,78,59,0.6)] sm:flex-row sm:items-center sm:justify-between sm:p-6">
              <div>
                <p className="text-sm font-bold uppercase tracking-[0.14em] text-white">Results</p>
                <p className="mt-1 text-lg leading-7 sm:text-xl">
                  <strong>
                    {completed.length} file{completed.length === 1 ? "" : "s"}
                  </strong>{" "}
                  ready locally · {formatSizeDelta(completedOriginal, totalOutput)} overall
                  {savedBytes > 0 ? ` · ${formatBytes(savedBytes)} saved` : ""}.
                </p>
                {totalOutput > completedOriginal && (
                  <p className="mt-1 text-sm font-semibold text-white">
                    Some outputs grew. Keep those originals, or try another format or a lower quality.
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={downloadAll}
                className="inline-flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-full bg-white px-5 text-sm font-black text-emerald-950 shadow-lg transition hover:bg-emerald-50"
              >
                <DownloadIcon />
                Download completed files as ZIP
              </button>
            </div>
          )}
        </section>

        <section id="how-it-works" className="scroll-mt-8 py-16 sm:py-24" aria-labelledby="how-title">
          <div className="max-w-2xl">
            <p className="text-xs font-black uppercase tracking-[0.18em] text-violet-800">
              Why it is different
            </p>
            <h2 id="how-title" className="mt-3 text-3xl font-black tracking-[-0.045em] sm:text-4xl">
              A useful tool, not a funnel.
            </h2>
            <p className="mt-4 text-base leading-7 text-slate-700 sm:text-lg">
              The product is the compressor. There is no registration journey, artificial quota
              or hidden edition behind it.
            </p>
          </div>

          <div className="mt-8 grid gap-4 md:grid-cols-3">
            {[
              [
                "Open codecs",
                "MozJPEG, OxiPNG, libwebp and libavif run through WebAssembly in your browser.",
              ],
              [
                "Honest batch results",
                "Each file reports its real encoder and size change. Duplicate ZIP names are kept safely.",
              ],
              [
                "Auditable privacy",
                "No account database, analytics script or image-upload service is present in the application.",
              ],
            ].map(([title, description], index) => (
              <article key={title} className={`${PANEL} p-6`}>
                <span className="grid h-11 w-11 place-items-center rounded-xl bg-violet-100 font-mono text-sm font-bold text-violet-900">
                  0{index + 1}
                </span>
                <h3 className="mt-6 text-lg font-black tracking-[-0.025em]">{title}</h3>
                <p className="mt-2 text-sm leading-6 text-slate-700">{description}</p>
              </article>
            ))}
          </div>
        </section>

        <footer className="flex flex-col gap-3 border-t border-slate-900/10 py-6 text-sm text-slate-700 sm:flex-row sm:items-center sm:justify-between">
          <p>ZeroByteMode processes images locally. Source available under the repository licence.</p>
          <div className="flex gap-2">
            <a
              href="https://github.com/wilfgrainger/zerobytemode"
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-11 items-center rounded-xl px-3 font-black text-slate-900 hover:bg-white/60 hover:text-violet-800"
            >
              GitHub
            </a>
            <a
              href="https://github.com/wilfgrainger/zerobytemode/blob/main/PRIVACY.md"
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-11 items-center rounded-xl px-3 font-black text-slate-900 hover:bg-white/60 hover:text-violet-800"
            >
              Privacy
            </a>
          </div>
        </footer>
      </div>

      {selected && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-3 backdrop-blur-md sm:p-6"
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
            className="flex max-h-full w-full max-w-5xl flex-col overflow-hidden rounded-[28px] border border-white/70 bg-white/90 shadow-2xl backdrop-blur-2xl"
          >
            <div className="flex items-center justify-between gap-4 border-b border-slate-900/10 px-5 py-3">
              <div className="min-w-0">
                <p id="preview-title" className="truncate text-base font-black">
                  {selected.file.name}
                </p>
                <p id="preview-description" className="text-sm text-slate-700">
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
                className="min-h-11 shrink-0 rounded-full bg-slate-950 px-5 text-sm font-black text-white transition hover:bg-violet-800"
              >
                Close
              </button>
            </div>
            <div className="checkerboard grid min-h-[60vh] gap-px bg-slate-200 md:grid-cols-2">
              <figure className="relative min-h-[30vh]">
                <Image
                  src={selected.originalUrl}
                  alt={`Original ${selected.file.name}`}
                  fill
                  unoptimized
                  className="object-contain p-4"
                />
                <figcaption className="absolute left-4 top-4 rounded-full bg-slate-950/90 px-3 py-1 text-xs font-black uppercase tracking-[0.12em] text-white">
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
                <figcaption className="absolute left-4 top-4 rounded-full bg-violet-800/95 px-3 py-1 text-xs font-black uppercase tracking-[0.12em] text-white">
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
