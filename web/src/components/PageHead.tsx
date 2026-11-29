import type { ReactNode } from "react";

interface Props {
  /** The mono line above the title: a date, a scope, what the page lists. */
  label: ReactNode;
  /** The accent variant marks the date on Today. */
  accent?: boolean;
  title: ReactNode;
  /** The status line: plain spans, links, `.is-alert` for what needs
   * attention, `.is-mono` for a count. */
  children?: ReactNode;
}

/**
 * The head every Direction 2 view opens with. Sizes and the heavy rule live in
 * `.phead`; a page that needs something other than a status line on the right
 * passes it as children all the same.
 */
export default function PageHead({ label, accent, title, children }: Props) {
  return (
    <div className="phead">
      <div style={{ minWidth: 0 }}>
        <div className={accent ? "label is-accent" : "label"}>{label}</div>
        <h1>{title}</h1>
      </div>
      {children ? <div className="phead-status">{children}</div> : null}
    </div>
  );
}
