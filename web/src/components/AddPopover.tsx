import { useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { submitVideo } from "../api.ts";
import { usePodcastsEnabled } from "../features.ts";
import { useDismiss } from "../hooks/useDismiss.ts";
import { inboxPath, isEditable, pastedURL } from "../inbox.ts";
import { ChevronRightIcon, MicIcon, PlusIcon } from "./icons.tsx";
import { useShowToast } from "./Toast.tsx";
import { ADD_EVENT } from "../today.ts";

/**
 * The Add button and its popover: one URL field, and the way to a podcast
 * subscription where cast2md is configured. Enter submits, Escape or a press
 * outside closes.
 *
 * A URL pasted anywhere in the app that is not a text field opens the popover
 * with the field filled in. It does not submit by itself: a paste can be an
 * accident, and a summary costs a model call.
 */
export default function AddPopover() {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState("");
  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const fieldId = useId();
  const podcasts = usePodcastsEnabled();
  const queryClient = useQueryClient();
  const showToast = useShowToast();

  const close = () => setOpen(false);
  useDismiss(wrapRef, open, close);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  // An empty Today asks for the popover with its own "Add a URL" button.
  useEffect(() => {
    const onAdd = () => setOpen(true);
    window.addEventListener(ADD_EVENT, onAdd);
    return () => window.removeEventListener(ADD_EVENT, onAdd);
  }, []);

  const submit = useMutation({
    mutationFn: (u: string) => submitVideo(u),
    onSuccess: () => {
      setUrl("");
      setOpen(false);
      for (const key of ["videos", "stats", "inbox"]) {
        queryClient.invalidateQueries({ queryKey: [key] });
      }
      showToast("Queued. It shows up in the Inbox.", { label: "Open Inbox", to: inboxPath("summarizing") });
    },
    // The popover stays open with the field as it was, so the link can be
    // corrected; the toast says why it was refused.
    onError: (err) => showToast.error("Not added", (err as Error).message),
  });
  const reset = submit.reset;

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (isEditable(e.target)) return;
      const pasted = pastedURL(e.clipboardData?.getData("text") ?? "");
      if (!pasted) return;
      e.preventDefault();
      reset();
      setUrl(pasted);
      setOpen(true);
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, [reset]);

  return (
    <div ref={wrapRef} style={{ display: "contents" }}>
      <button
        type="button"
        className="btn btn-primary btn-add"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          submit.reset();
          setOpen((v) => !v);
        }}
      >
        <PlusIcon size={14} />
        Add
      </button>
      {open ? (
        <div role="dialog" aria-label="Add" className="pop add-pop">
          <form
            className="field"
            onSubmit={(e) => {
              e.preventDefault();
              const t = url.trim();
              if (t) submit.mutate(t);
            }}
          >
            <label htmlFor={fieldId}>YouTube URL</label>
            <div className="cmdline">
              <input
                id={fieldId}
                ref={inputRef}
                className="input"
                type="url"
                inputMode="url"
                value={url}
                aria-invalid={submit.isError || undefined}
                onChange={(e) => {
                  setUrl(e.target.value);
                  if (submit.isError) submit.reset();
                }}
                placeholder="https://youtu.be/…"
              />
              <button type="submit" className="btn btn-primary" disabled={submit.isPending || !url.trim()}>
                {submit.isPending ? "Adding…" : "Summarize"}
              </button>
            </div>
            <p className="note">
              It shows up in the{" "}
              <Link to={inboxPath("summarizing")} onClick={close}>
                Inbox
              </Link>{" "}
              as summarizing and moves to Today once the summary is ready.
            </p>
          </form>
          {podcasts ? (
            <>
              <div className="menu-sep" style={{ margin: "16px 0 6px" }} />
              {/* Subscriptions live in Settings until the Podcasts view exists. */}
              <Link to="/settings?tab=podcasts" className="add-pop-row" onClick={close}>
                <span className="glyph">
                  <MicIcon size={18} />
                </span>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span className="title">Subscribe to a podcast</span>
                  <span className="sub">Episodes arrive from cast2md, already transcribed.</span>
                </span>
                <ChevronRightIcon />
              </Link>
            </>
          ) : null}
          <p className="foot">Karakeep bookmarks and followed channels arrive without this.</p>
        </div>
      ) : null}
    </div>
  );
}
