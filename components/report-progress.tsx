export const stages = ["Photo", "Details", "Review"] as const;

export function ReportProgress({ step }: { step: number }) {
  return <aside className="step-progress" aria-label="Report progress">
    <span>Step {step} of {stages.length} · {stages[step - 1]}</span>
    <div aria-hidden>{stages.map((name, index) => <i key={name} className={index < step ? "active" : ""} />)}</div>
  </aside>;
}
