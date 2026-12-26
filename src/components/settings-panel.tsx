import type { CSSProperties } from "react";
import { CompressionEngine, ENGINE_CHOICES, OutputFormat } from "../lib/compression";
import { ChevronIcon } from "./icons";
import { SIDE_GRID } from "./lightbox-grid";
import { GlassTabs } from "./liquid-glass/glass-tabs";

const FORMAT_OPTIONS: ReadonlyArray<{ value: OutputFormat; label: string }> = [
  { value: "auto", label: "Auto" },
  { value: "image/jpeg", label: "JPEG" },
  { value: "image/png", label: "PNG" },
  { value: "image/webp", label: "WebP" },
  { value: "image/avif", label: "AVIF" },
];

type QualityPreset = "small" | "balanced" | "sharp";

const QUALITY_PRESETS: Array<{ value: QualityPreset; label: string; quality: number }> = [
  { value: "small", label: "Small", quality: 60 },
  { value: "balanced", label: "Balanced", quality: 82 },
  { value: "sharp", label: "Best", quality: 92 },
];

const MIN_QUALITY = 20;
const MAX_QUALITY = 100;

interface SettingsPanelProps {
  quality: number;
  onQualityChange: (quality: number) => void;
  format: OutputFormat;
  onFormatChange: (format: OutputFormat) => void;
  engine: CompressionEngine;
  onEngineChange: (engine: CompressionEngine) => void;
  /** A batch is running: settings were captured when it started and cannot be changed. */
  locked: boolean;
}

export function SettingsPanel(props: SettingsPanelProps) {
  const { quality, format, engine, locked } = props;
  const preset = QUALITY_PRESETS.find((option) => option.quality === quality)?.value ?? null;

  return (
    <section aria-label="Compression settings" className="lightbox settings px-3 pb-4 pt-3 sm:px-4" style={SIDE_GRID}>
      <div className="flex min-h-11 items-center justify-between gap-3">
        <label htmlFor="quality" className="plate text-[16px] font-semibold">
          Quality
        </label>
        <output htmlFor="quality" className="edge plate text-[24px]">
          {quality}
        </output>
      </div>

      <div aria-disabled={locked || undefined} className="mt-1">
        <GlassTabs
          aria-label="Quality preset"
          size="lg"
          className="quality-tabs flex w-full"
          value={preset}
          onValueChange={(next) => {
            if (locked) return;
            const chosen = QUALITY_PRESETS.find((option) => option.value === next);
            if (chosen) props.onQualityChange(chosen.quality);
          }}
          options={QUALITY_PRESETS.map(({ value, label }) => ({ value, label }))}
        />
      </div>

      <input
        id="quality"
        type="range"
        min={MIN_QUALITY}
        max={MAX_QUALITY}
        value={quality}
        disabled={locked}
        aria-describedby="quality-hint"
        onChange={(event) => props.onQualityChange(Number(event.target.value))}
        className="quality-range mt-1"
        style={{ "--fill": `${((quality - MIN_QUALITY) / (MAX_QUALITY - MIN_QUALITY)) * 100}%` } as CSSProperties}
      />
      <p id="quality-hint" className="plate w-fit text-[13px] leading-[18px]">
        {locked ? "Settings are locked while this batch runs." : "Lower makes smaller files. OxiPNG is always lossless."}
      </p>

      <div className="mt-3 grid grid-cols-2 gap-3">
        <div className="min-w-0">
          <label htmlFor="format" className="plate text-[13px] font-semibold leading-[18px]">Format</label>
          <span className="relative mt-1 block">
            <select
              id="format"
              value={format}
              disabled={locked}
              onChange={(event) => props.onFormatChange(event.target.value as OutputFormat)}
              className="field"
            >
              {FORMAT_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            <ChevronIcon className="pointer-events-none absolute right-2 top-3 h-5 w-5" />
          </span>
        </div>
        <div className="min-w-0">
          <label htmlFor="engine" className="plate text-[13px] font-semibold leading-[18px]">Engine</label>
          <span className="relative mt-1 block">
            <select
              id="engine"
              value={engine}
              disabled={locked}
              onChange={(event) => props.onEngineChange(event.target.value as CompressionEngine)}
              className="field"
            >
              {ENGINE_CHOICES.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            <ChevronIcon className="pointer-events-none absolute right-2 top-3 h-5 w-5" />
          </span>
        </div>
      </div>
    </section>
  );
}
