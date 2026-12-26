import { CSSProperties, useState } from "react";
import { CompressionEngine, ENGINE_CHOICES, OutputFormat } from "../lib/compression";
import { ChevronIcon } from "./icons";
import { WATER_PICTURE } from "./lightbox-grid";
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
  /** There are files in the queue: below the wide layout the controls fold into one row. */
  compact: boolean;
}

export function SettingsPanel(props: SettingsPanelProps) {
  const { quality, format, engine, locked, compact } = props;
  const [open, setOpen] = useState(false);
  const formatName = FORMAT_OPTIONS.find((option) => option.value === format)?.label;
  const engineName = ENGINE_CHOICES.find((option) => option.value === engine)?.label;
  const preset = QUALITY_PRESETS.find((option) => option.quality === quality)?.value ?? null;

  return (
    <section aria-label="Compression settings" className="card @container px-3 py-2 sm:px-4">
      {compact && (
        <div className="flex items-center justify-between gap-3 lg:hidden">
          <p className="min-w-0 text-[13px] leading-[18px]">
            {open ? (
              <span className="text-muted">These apply to the next batch you compress.</span>
            ) : (
              <>
                <span className="block font-semibold">
                  Quality {quality}, format {formatName}
                </span>
                <span className="block text-muted">Engine {engineName}</span>
              </>
            )}
          </p>
          <button
            type="button"
            aria-expanded={open}
            aria-controls="settings-controls"
            onClick={() => setOpen((value) => !value)}
            className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border border-ink/40 px-4 text-[14px] font-semibold"
          >
            Settings
            <ChevronIcon className={`h-4 w-4 ${open ? "rotate-180" : ""}`} />
          </button>
        </div>
      )}
      <div id="settings-controls" className={`pb-2 pt-1 ${compact && !open ? "max-lg:hidden" : ""}`}>
        <div className="flex min-h-9 items-center justify-between gap-3">
          <label htmlFor="quality" className="text-[16px] font-semibold">
            Quality
          </label>
          <output htmlFor="quality" className="edge text-[24px]">
            {quality}
          </output>
        </div>

        <div aria-disabled={locked || undefined} className="preset-bed mt-1" style={WATER_PICTURE}>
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
        <p id="quality-hint" className="text-[13px] leading-[18px] text-muted">
          {locked ? "Settings are locked while this batch runs." : "Lower makes smaller files. Lossless PNG ignores it."}
        </p>

        {/* Side by side only where the longest engine name still fits. */}
        <div className="mt-3 grid grid-cols-1 gap-3 @min-[340px]:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
          <div className="min-w-0">
            <label htmlFor="format" className="text-[13px] font-semibold leading-[18px]">Format</label>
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
            <label htmlFor="engine" className="text-[13px] font-semibold leading-[18px]">Engine</label>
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
      </div>
    </section>
  );
}
