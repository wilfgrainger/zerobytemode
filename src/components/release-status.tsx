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
    "inline-flex min-h-11 items-center font-mono text-[13px] font-bold underline decoration-ink/30 underline-offset-4 hover:decoration-ink";

  return (
    <section
      aria-labelledby="release-status-title"
      className="mx-auto max-w-[76rem] px-3 pb-8 sm:px-6 lg:px-8"
    >
      <div className="rounded-[6px] border border-ink/70 bg-panel p-4 shadow-[inset_0_1px_0_#fff] sm:p-5">
        <div className="flex flex-col gap-3 border-b border-hairline pb-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <p className="silk text-muted">Release provenance</p>
            <h2 id="release-status-title" className="font-mono text-sm font-bold">
              Deployed release v{releaseInfo.version}
            </h2>
            <span className="silk inline-flex items-center gap-2 text-ink">
              <span className="h-2 w-2 rounded-full bg-[#2fbf71]" aria-hidden="true" />
              {statusLabel}
            </span>
          </div>
          <div className="flex flex-wrap gap-x-5">
            <a href={releaseInfo.releasesUrl} target="_blank" rel="noreferrer" className={link}>
              GitHub releases
            </a>
            <a href={releaseInfo.manifestUrl} className={link}>
              Release manifest
            </a>
          </div>
        </div>

        <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
          <div>
            <dt className="silk text-muted">Version</dt>
            <dd className="flex min-h-11 items-center font-mono text-[13px] font-bold">v{releaseInfo.version}</dd>
          </div>
          <div>
            <dt className="silk text-muted">Commit</dt>
            <dd>
              <a href={releaseInfo.commitUrl} target="_blank" rel="noreferrer" className={link}>
                {releaseInfo.shortCommit}
              </a>
            </dd>
          </div>
          <div>
            <dt className="silk text-muted">GitHub workflow</dt>
            <dd>
              <a href={releaseInfo.workflowUrl} target="_blank" rel="noreferrer" className={link}>
                Run #{releaseInfo.runNumber}
              </a>
            </dd>
          </div>
          <div>
            <dt className="silk text-muted">Built</dt>
            <dd className="flex min-h-11 items-center font-mono text-[13px] font-bold">{formatBuiltAt(releaseInfo.builtAt)}</dd>
          </div>
        </dl>

        <p className="mt-2 flex flex-wrap items-center gap-x-4 border-t border-hairline pt-2 text-[13px] text-muted">
          <span>Embedded at build time. No runtime GitHub request, no tracking.</span>
          <a href={releaseInfo.issuesUrl} target="_blank" rel="noreferrer" className={`${link} text-ink`}>
            Report an issue
          </a>
        </p>
      </div>
    </section>
  );
}
