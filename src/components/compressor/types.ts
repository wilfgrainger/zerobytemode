import type { CompressionRequest } from "../../lib/compression";

export type FileStatus = "staged" | "pending" | "processing" | "done" | "error";
export type WorkerStatus = "starting" | "ready" | "error";

/** What the worker reports about a Rust engine encode (see compressor.worker.ts). */
export interface EngineDetail {
  colours: number;
  psnr: number;
  lossless: boolean;
  comparedWith?: { engine: string; size: number };
  kept?: "rust" | "lossless";
}

export interface ImageItem {
  id: string;
  file: File;
  originalUrl: string;
  outputBlob?: Blob;
  outputUrl?: string;
  outputSize?: number;
  outputType?: string;
  engineUsed?: string;
  engineDetail?: EngineDetail;
  /** Size of the Rust engine's PNG when Auto-pilot compared it, kept or not. */
  rustSize?: number;
  request?: CompressionRequest;
  /** performance.now() when the worker took the file, and how long it took (readouts only). */
  startedAt?: number;
  elapsedMs?: number;
  status: FileStatus;
  /** True after the batch it was waiting in was cancelled, until the next batch starts. */
  cancelled?: boolean;
  error?: string;
}

export interface WorkerMessage {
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

export type CompletedItem = ImageItem & {
  outputBlob: Blob;
  outputUrl: string;
  outputType: string;
  outputSize: number;
};

export const isCompleted = (item: ImageItem): item is CompletedItem =>
  item.status === "done" &&
  Boolean(item.outputBlob && item.outputUrl && item.outputType) &&
  typeof item.outputSize === "number";
