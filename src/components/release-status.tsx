import { releaseInfo } from "../lib/release";

const formatBuiltAt = (value: string | null) => {
  if (!value) return "Local build";

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;

  return `${new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(date)} UTC`;
};

export function ReleaseStatus() {
  const isProduction = releaseInfo.channel === "production";
  const statusLabel = isProduction
    ? "Live on production"
    : releaseInfo.channel === "validation"
      ? "Validation build"
      : "Development build";

  const link =
    "inline-flex min-h-11 items-center text-[14px] font-semibold text-register underline underline-offset-4";
  const value = "flex min-h-11 items-center text-[14px] font-semibold";

  return (
    <section aria-labelledby="release-status-title">
      <p className="text-[14px] leading-5 text-muted">Release provenance</p>
      <h2 id="release-status-title" className="mt-1 text-[24px] font-semibold leading-8 tracking-[-0.015em]">
        Deployed release v{releaseInfo.version}
      </h2>
      <p className="mt-2 flex items-center gap-2 text-[16px] leading-6">
        <span className="h-2.5 w-2.5 rounded-full bg-register" aria-hidden="true" />
        {statusLabel}
      </p>

      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 border-t border-ink/15 pt-3 text-[14px]">
        <div>
          <dt className="text-muted">Version</dt>
          <dd className={value}>v{releaseInfo.version}</dd>
        </div>
        <div>
          <dt className="text-muted">Commit</dt>
          <dd>
            <a href={releaseInfo.commitUrl} target="_blank" rel="noreferrer" className={link}>
              {releaseInfo.shortCommit}
            </a>
          </dd>
        </div>
        <div>
          <dt className="text-muted">GitHub workflow</dt>
          <dd>
            <a href={releaseInfo.workflowUrl} target="_blank" rel="noreferrer" className={link}>
              Run #{releaseInfo.runNumber}
            </a>
          </dd>
        </div>
        <div>
          <dt className="text-muted">Built</dt>
          <dd className={value}>{formatBuiltAt(releaseInfo.builtAt)}</dd>
        </div>
      </dl>

      <div className="mt-2 flex flex-wrap gap-x-5 border-t border-ink/15 pt-1">
        <a href={releaseInfo.releasesUrl} target="_blank" rel="noreferrer" className={link}>
          GitHub releases
        </a>
        <a href={releaseInfo.manifestUrl} className={link}>
          Release manifest
        </a>
        <a href={`${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/licenses.txt`} className={link}>
          Third-party licences
        </a>
        <a href={releaseInfo.issuesUrl} target="_blank" rel="noreferrer" className={link}>
          Report an issue
        </a>
      </div>
      <p className="mt-1 text-[13px] leading-[18px] text-muted">
        Embedded at build time. No runtime GitHub request, no tracking.
      </p>
    </section>
  );
}
