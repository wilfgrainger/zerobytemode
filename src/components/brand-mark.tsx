// "ZB" printed as dot-matrix edge code on a square of film: the same drawing as the app icons.
const GLYPHS = {
  Z: ["11111", "00001", "00010", "00100", "01000", "10000", "11111"],
  B: ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
} as const;

const dots = (glyph: keyof typeof GLYPHS, left: number) =>
  GLYPHS[glyph].flatMap((row, y) =>
    Array.from(row, (cell, x) =>
      cell === "1" ? <circle key={`${glyph}${x}${y}`} cx={left + x * 2.4} cy={11 + y * 2.4} r="1.05" /> : null,
    ),
  );

export function BrandMark() {
  return (
    <svg viewBox="0 0 36 36" className="h-9 w-9 shrink-0" aria-hidden="true">
      <rect width="36" height="36" rx="4" fill="#13212E" />
      <g fill="#EDF1F4">
        {[4, 11, 18, 25].map((x) => (
          <g key={x}>
            <rect x={x} y="3" width="4" height="3.5" rx="1" />
            <rect x={x} y="29.5" width="4" height="3.5" rx="1" />
          </g>
        ))}
      </g>
      <g fill="#F2B33D">
        {dots("Z", 5.4)}
        {dots("B", 21)}
      </g>
    </svg>
  );
}
