"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  CompressionEngine,
  OutputFormat,
  createCompressionRequest,
  fixedEngineType,
  outputFilename,
  uniqueFilename,
} from "../../lib/compression";
import { describeRejections, inspectFile } from "./intake";
import { ImageItem, WorkerMessage, WorkerStatus, isCompleted } from "./types";

export const ACTION_RESET_MS = 2400;

const makeId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

const triggerDownload = (href: string, filename: string) => {
  const link = document.createElement("a");
  link.href = href;
  link.download = filename;
  link.hidden = true;
  document.body.appendChild(link);
  link.click();
  link.remove();
};

/** The queue, the worker behind it and every action the page can take on either. */
export function useCompressor() {
  const [items, setItems] = useState<ImageItem[]>([]);
  const [quality, setQuality] = useState(82);
  const [format, setFormat] = useState<OutputFormat>("auto");
  const [engine, setEngine] = useState<CompressionEngine>("autopilot");
  const [processing, setProcessing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [workerStatus, setWorkerStatus] = useState<WorkerStatus>("starting");
  const [workerGeneration, setWorkerGeneration] = useState(0);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionResetKey, setActionResetKey] = useState(0);
  const [batchSize, setBatchSize] = useState(0);

  const workerRef = useRef<Worker | null>(null);
  // The worker states the size of the Rust engine's PNG only in its log line, which it posts
  // before the result. That line is the only place the figure for a discarded Rust PNG exists.
  const rustSizesRef = useRef(new Map<string, number>());
  const itemsRef = useRef<ImageItem[]>([]);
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
      worker = new Worker(new URL("../../app/compressor.worker.ts", import.meta.url));
      workerRef.current = worker;
      setWorkerStatus("ready");

      worker.onmessage = (event: MessageEvent<WorkerMessage>) => {
        if (!active) return;
        const data = event.data;
        if (data.type === "log") {
          const size = /^Rust engine: (\d+) B /.exec(data.message ?? "")?.[1];
          if (size) rustSizesRef.current.set(data.id, Number(size));
          return;
        }
        const rustSize = rustSizesRef.current.get(data.id);
        rustSizesRef.current.delete(data.id);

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
                  rustSize,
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

  const completed = items.filter(isCompleted);
  const compressible = items.filter((item) => item.status === "staged" || item.status === "error").length;

  /** Files are checked by content before they are queued, so a bad file is named, not queued. */
  const addFiles = useCallback(async (files: File[]) => {
    if (!files.length) return;
    const results = await Promise.all(files.map(inspectFile));
    setNotice(describeRejections(results));

    const nextItems = results.flatMap<ImageItem>((result) =>
      result.ok
        ? [{ id: makeId(), file: result.file, originalUrl: URL.createObjectURL(result.file), status: "staged" }]
        : [],
    );
    if (!nextItems.length) return;
    setItems((current) => [...current, ...nextItems]);
    navigator.vibrate?.(8);
  }, []);

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const files = Array.from(event.clipboardData?.files ?? []);
      if (!files.length) return;
      event.preventDefault();
      void addFiles(files);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [addFiles]);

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
              cancelled: false,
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
    setBatchSize(compressible);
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
          ? { ...item, status: "staged", cancelled: true, request: undefined, error: undefined }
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
    setNotice(null);
    releaseAction();
  };

  const downloadItem = (item: ImageItem) => {
    if (!item.outputUrl || !item.outputType) return;
    triggerDownload(item.outputUrl, outputFilename(item.file.name, item.outputType, item.engineUsed));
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

  return {
    items,
    completed,
    compressible,
    batchSize,
    // True for the whole batch: `processing` alone drops for a moment between two files.
    running: processing || items.some((item) => item.status === "pending"),
    quality,
    setQuality,
    format,
    engine,
    onFormatChange,
    onEngineChange,
    processing,
    notice,
    workerStatus,
    actionBusy,
    actionResetKey,
    addFiles,
    runBatch,
    cancelCompression,
    retryWorker,
    removeItem,
    clearAll,
    downloadItem,
    downloadAll,
  };
}

export type Compressor = ReturnType<typeof useCompressor>;
