import type { ReactNode } from "react";

type Props = {
  title: string;
  /** One line that says what the workspace currently holds. */
  summary?: ReactNode;
  children?: ReactNode;
};

/** The same opening for every workspace: where you are, what it holds, the main action. */
export function PageHead({ title, summary, children }: Props) {
  return (
    <header className="page-head">
      <div>
        <h2>{title}</h2>
        {summary && <p>{summary}</p>}
      </div>
      {children && <div className="page-head-actions">{children}</div>}
    </header>
  );
}
