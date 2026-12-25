export const demoWalkthroughSteps = [
  {
    title: "Bekijk de infrastructuur",
    description:
      "Begin bij het landschap van domeinen: Edge, Application en Data.",
  },
  {
    title: "Volg de datalaag",
    description:
      "Open Data Platform om PostgreSQL te vergelijken met zijn gezonde Redis-buur.",
  },
  {
    title: "Volg de impact",
    description:
      "Volg het afhankelijkheidspad van de onbeschikbare database naar de geraakte applicaties.",
  },
  {
    title: "Bekijk de hoofdoorzaak",
    description:
      "Bekijk de directe en effectieve gezondheid van PostgreSQL, de controlegeschiedenis en de impact.",
  },
] as const;

type DemoWalkthroughProps = {
  step: number;
  affectedCount: number;
  busy: boolean;
  onStepChange: (step: number) => void;
  onClose: () => void;
};

export function DemoWalkthrough({
  step,
  affectedCount,
  busy,
  onStepChange,
  onClose,
}: DemoWalkthroughProps) {
  const current = demoWalkthroughSteps[step] ?? demoWalkthroughSteps[0];
  return (
    <section className="demo-walkthrough" aria-label="Demorondleiding">
      <div className="demo-walkthrough-copy">
        <span className="tour-steps" role="img" aria-label={`Stap ${step + 1} van ${demoWalkthroughSteps.length}`}>
          {demoWalkthroughSteps.map((item, index) => <i key={item.title} className={index <= step ? "is-done" : ""} />)}
        </span>
        <strong>{current.title}</strong>
        <p>
          {current.description} Bij de start van het scenario trof de PostgreSQL-storing{" "}
          {affectedCount} afhankelijke services.
        </p>
      </div>
      <div className="demo-walkthrough-actions">
        <button
          className="ghost"
          onClick={() => onStepChange(Math.max(0, step - 1))}
          disabled={step === 0 || busy}
        >
          Terug
        </button>
        <button
          className="ghost"
          onClick={() =>
            onStepChange(
              step === demoWalkthroughSteps.length - 1 ? 0 : step + 1,
            )
          }
          disabled={busy}
        >
          {step === demoWalkthroughSteps.length - 1 ? "Opnieuw" : "Volgende"}
        </button>
        <button className="ghost" onClick={onClose}>
          Rondleiding sluiten
        </button>
      </div>
    </section>
  );
}
