const FACTS = [
  ["Local session", "Files are read and compressed inside this tab. Close it and they are gone."],
  ["No upload path", "No upload endpoint, login or analytics. The content security policy only allows this origin."],
  ["Auditable", "Open source. Each frame reports the encoder that actually produced it."],
] as const;

export function PrivacyNote() {
  return (
    <section aria-labelledby="privacy-title">
      <h2 id="privacy-title" className="text-[24px] font-semibold leading-8 tracking-[-0.015em]">
        Private by design
      </h2>
      <p className="mt-2 max-w-[62ch] text-[16px] leading-6">
        No account. No paywall. All unlocked: every codec and control, MIT licensed.
      </p>
      <dl className="mt-4 grid gap-4 text-[14px] leading-5">
        {FACTS.map(([term, detail]) => (
          <div key={term} className="border-t border-ink/15 pt-3">
            <dt className="font-semibold">{term}</dt>
            <dd className="mt-1 max-w-[62ch] text-muted">{detail}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
