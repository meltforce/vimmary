import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

export interface ToastMessage {
  /** Changing the id restarts the dismiss timer for a repeated message. */
  id: number;
  text: ReactNode;
  action?: { label: string; onClick: () => void };
}

const DISMISS_MS = 6_000;

/**
 * Bottom left, above the phone's tab bar. One at a time, never a stack: two
 * overlapping confirmations say less than the last one alone.
 */
export default function Toast({
  message,
  onDismiss,
}: {
  message: ToastMessage | null;
  onDismiss: () => void;
}) {
  useEffect(() => {
    if (!message) return;
    const t = setTimeout(onDismiss, DISMISS_MS);
    return () => clearTimeout(t);
  }, [message, onDismiss]);

  if (!message) return null;

  return (
    <div role="status" className="toast">
      <span style={{ flex: 1, minWidth: 0 }}>{message.text}</span>
      {message.action ? (
        <button
          type="button"
          className="btn"
          onClick={() => {
            message.action?.onClick();
            onDismiss();
          }}
        >
          {message.action.label}
        </button>
      ) : null}
    </div>
  );
}

/** Holds the single visible toast and hands out a `show(text, action?)`. */
export function useToast() {
  const [message, setMessage] = useState<ToastMessage | null>(null);
  const dismiss = useCallback(() => setMessage(null), []);
  const show = useCallback(
    (text: ReactNode, action?: ToastMessage["action"]) => setMessage({ id: Date.now(), text, action }),
    [],
  );
  return useMemo(() => ({ message, dismiss, show }), [message, dismiss, show]);
}

type Show = (text: ReactNode, action?: ToastMessage["action"]) => void;

const ToastContext = createContext<Show>(() => {});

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

export function useShowToast(): Show {
  return useContext(ToastContext);
}
