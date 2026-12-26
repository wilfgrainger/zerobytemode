/** A grease-pencil circle drawn by hand: the stroke overshoots and crosses. */
export function GreaseRing() {
  return (
    <svg
      viewBox="0 0 100 40"
      preserveAspectRatio="none"
      aria-hidden="true"
      data-grease-ring=""
      className="pointer-events-none absolute -left-[11px] -top-[7px] h-[calc(100%+14px)] w-[calc(100%+22px)] overflow-visible text-grease"
    >
      <path
        d="M17 7.5C33 1.5 76 1 91 9.5C103 16.5 99 30 79 34.5C57 39.5 20 39 8 30.5C-3 22.5 2 11 24 6C36 3.5 52 3 66 5"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.75"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}
