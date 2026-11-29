import type { ReactNode } from "react";
import { WarningIcon } from "./icons.tsx";

/**
 * Nothing to list: a label, a heading, one serif paragraph, and the actions
 * that would fill the list. `note` is the quieter line under the actions.
 */
export function Blank({
  label,
  title,
  children,
  actions,
  note,
}: {
  label: string;
  title: string;
  children?: ReactNode;
  actions?: ReactNode;
  note?: ReactNode;
}) {
  return (
    <div className="blank">
      <div className="label">{label}</div>
      <h3>{title}</h3>
      {children ? <p className="lede">{children}</p> : null}
      {actions ? <div className="actions">{actions}</div> : null}
      {note ? <p className="note">{note}</p> : null}
    </div>
  );
}

/**
 * Something did not finish. The state is said by icon and word; `error` is
 * the server's message and is shown verbatim, next to the actions that can
 * fix it.
 */
export function Failed({
  label = "Failed",
  icon,
  title,
  children,
  error,
  actions,
}: {
  label?: string;
  icon?: ReactNode;
  title: string;
  children?: ReactNode;
  error?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="failed" role="alert">
      <div className="label">
        {icon ?? <WarningIcon size={14} />}
        {label}
      </div>
      <h3>{title}</h3>
      {children ? <p>{children}</p> : null}
      {error ? (
        <>
          <p className="is-small">Error message, verbatim:</p>
          <pre className="quoted">{error}</pre>
        </>
      ) : null}
      {actions ? <div className="actions">{actions}</div> : null}
    </div>
  );
}

/**
 * One block's query failed. It takes the block's place as a single row; the
 * rest of the page renders as usual.
 */
export function InlineError({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const message = error instanceof Error ? error.message : String(error);
  return (
    <div className="inline-error" role="alert">
      <WarningIcon size={15} />
      <p>{message}</p>
      {onRetry ? (
        <button type="button" className="btn" onClick={onRetry}>
          Retry
        </button>
      ) : null}
    </div>
  );
}
