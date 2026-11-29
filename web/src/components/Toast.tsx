import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { CheckIcon, CrossIcon, WarningIcon } from "./icons.tsx";

/** What a toast offers beside its text: a callback, or a place to go. */
export type ToastAction = { label: string; onClick: () => void } | { label: string; to: string };

export interface ToastMessage {
  /** Changing the id restarts the dismiss timer for a repeated message. */
  id: number;
  /** A confirmation closes by itself; an error stays until dismissed. */
  kind: "success" | "error";
  /** The bold first line of an error. */
  title?: ReactNode;
  text: ReactNode;
  action?: ToastAction;
}

const DISMISS_MS = 6_000;

/**
 * Bottom left, above the phone's tab bar. One at a time, never a stack: two
 * overlapping confirmations say less than the last one alone.
 *
 * A confirmation is ink with a check and closes after six seconds. An error
 * is a card with the warning triangle and stays until it is dismissed: it
 * names something that still has to be dealt with.
 */
export default function Toast({
  message,
  onDismiss,
}: {
  message: ToastMessage | null;
  onDismiss: () => void;
}) {
  useEffect(() => {
    if (!message || message.kind === "error") return;
    const t = setTimeout(onDismiss, DISMISS_MS);
    return () => clearTimeout(t);
  }, [message, onDismiss]);

  if (!message) return null;

  if (message.kind === "error") {
    return (
      <div role="alert" className="toast is-error">
        <WarningIcon size={16} />
        <div className="toast-body">
          {message.title ? <div className="toast-title">{message.title}</div> : null}
          <div className="toast-detail">{message.text}</div>
        </div>
        <button type="button" className="toast-dismiss" aria-label="Dismiss" onClick={onDismiss}>
          <CrossIcon size={14} />
        </button>
      </div>
    );
  }

  const action = message.action;
  return (
    <div role="status" className="toast">
      <CheckIcon size={16} />
      <span className="toast-body">{message.text}</span>
      {action && "to" in action ? (
        <Link className="btn" to={action.to} onClick={onDismiss}>
          {action.label}
        </Link>
      ) : action ? (
        <button
          type="button"
          className="btn"
          onClick={() => {
            action.onClick();
            onDismiss();
          }}
        >
          {action.label}
        </button>
      ) : null}
    </div>
  );
}

/**
 * `show(text, action?)` confirms something; `show.error(title, detail)` reports
 * a failure that stays on screen.
 */
export interface ShowToast {
  (text: ReactNode, action?: ToastAction): void;
  error: (title: ReactNode, detail: ReactNode) => void;
}

/** Holds the single visible toast and hands out `show`. */
export function useToast() {
  const [message, setMessage] = useState<ToastMessage | null>(null);
  const dismiss = useCallback(() => setMessage(null), []);
  const show = useMemo<ShowToast>(() => {
    const confirm = (text: ReactNode, action?: ToastAction) =>
      setMessage({ id: Date.now(), kind: "success", text, action });
    const error = (title: ReactNode, detail: ReactNode) =>
      setMessage({ id: Date.now(), kind: "error", title, text: detail });
    return Object.assign(confirm, { error });
  }, []);
  return useMemo(() => ({ message, dismiss, show }), [message, dismiss, show]);
}

const ToastContext = createContext<ShowToast>(Object.assign(() => {}, { error: () => {} }));

/** The shell's toast: one for the whole app, shown by anything below Layout. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const toast = useToast();
  return (
    <ToastContext value={toast.show}>
      {children}
      <Toast message={toast.message} onDismiss={toast.dismiss} />
    </ToastContext>
  );
}

export function useShowToast(): ShowToast {
  return useContext(ToastContext);
}
