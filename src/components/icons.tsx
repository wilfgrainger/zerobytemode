import type { ReactNode } from "react";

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
      className={`shrink-0 ${className}`}
    >
      {children}
    </svg>
  );
}

export const CodeIcon = ({ className }: { className?: string }) => (
  <Icon className={className}>
    <path d="m8.5 7-5 5 5 5M15.5 7l5 5-5 5M14 4l-4 16" />
  </Icon>
);

export const UploadIcon = ({ className }: { className?: string }) => (
  <Icon className={className}>
    <path d="M12 15.5V4M7.5 8.5 12 4l4.5 4.5" />
    <path d="M4.5 14.5v2.75A2.75 2.75 0 0 0 7.25 20h9.5a2.75 2.75 0 0 0 2.75-2.75V14.5" />
  </Icon>
);

export const DownloadIcon = ({ className }: { className?: string }) => (
  <Icon className={className}>
    <path d="M12 4v11.5M7.5 11 12 15.5l4.5-4.5" />
    <path d="M5 20h14" />
  </Icon>
);

export const CloseIcon = ({ className }: { className?: string }) => (
  <Icon className={className}>
    <path d="m6.5 6.5 11 11M17.5 6.5l-11 11" />
  </Icon>
);

/** Squeeze: two edges pushed towards the middle. */
export const SqueezeIcon = ({ className }: { className?: string }) => (
  <Icon className={className}>
    <path d="M4 4h16M4 20h16M12 7v3.5M9 8.5l3 2.5 3-2.5M12 17v-3.5M9 15.5l3-2.5 3 2.5" />
  </Icon>
);

export const CompareIcon = ({ className }: { className?: string }) => (
  <Icon className={className}>
    <path d="M9 7 4 12l5 5M15 7l5 5-5 5" />
  </Icon>
);

export const ChevronIcon = ({ className }: { className?: string }) => (
  <Icon className={className}>
    <path d="m7 10 5 5 5-5" />
  </Icon>
);

/** "to", between two byte counts. */
export const ToIcon = () => (
  <svg viewBox="0 0 8 10" className="inline-block h-[10px] w-2 shrink-0" aria-hidden="true">
    <path d="M0 0 8 5 0 10Z" fill="currentColor" />
  </svg>
);
