"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";

/** How far the picture is scaled down before it is drawn back up, pixel for pixel. */
const LATENT = 8;

/**
 * A frame's picture. Until the file has a result it is a latent image: the original, eight times
 * smaller, drawn with hard pixels. When the result lands it resolves to the real output in
 * steps over 400ms, or at once with reduced motion.
 */
export function DevelopingThumb({ originalUrl, outputUrl }: { originalUrl: string; outputUrl?: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const developed = Boolean(outputUrl);
  const [step, setStep] = useState(LATENT);

  useEffect(() => {
    const still = !developed || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const timers = still
      ? [window.setTimeout(() => setStep(developed ? 0 : LATENT), 0)]
      : [
          window.setTimeout(() => setStep(4), 90),
          window.setTimeout(() => setStep(2), 230),
          window.setTimeout(() => setStep(0), 400),
        ];
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [developed]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !step) return;
    let live = true;
    const image = new window.Image();
    image.onload = () => {
      if (!live) return;
      const box = canvas.getBoundingClientRect();
      const width = Math.max(8, Math.round((box.width || 96) / step));
      const height = Math.max(8, Math.round((box.height || 96) / step));
      canvas.width = width;
      canvas.height = height;
      const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
      const drawnWidth = image.naturalWidth * scale;
      const drawnHeight = image.naturalHeight * scale;
      canvas.getContext("2d")?.drawImage(image, (width - drawnWidth) / 2, (height - drawnHeight) / 2, drawnWidth, drawnHeight);
    };
    image.src = outputUrl ?? originalUrl;
    return () => {
      live = false;
    };
  }, [step, originalUrl, outputUrl]);

  return (
    <span className="absolute inset-0 block" data-developed={step === 0 || undefined}>
      {/* Not draggable: dropped back on the page, the picture would be queued again as a new file. */}
      {outputUrl && <Image src={outputUrl} alt="" fill unoptimized draggable={false} className="object-cover" />}
      {step > 0 && (
        <canvas ref={canvasRef} aria-hidden="true" className="absolute inset-0 h-full w-full object-cover [image-rendering:pixelated]" />
      )}
    </span>
  );
}
