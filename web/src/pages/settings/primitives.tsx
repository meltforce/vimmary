import { useState, type CSSProperties, type ReactNode } from "react";
import { Skel } from "../../components/LoadingSkeleton.tsx";
import { InlineError } from "../../components/states.tsx";

/**
 * The building blocks every settings section is made of. They carry the
 * page's layout — the section head with its rule, the label column, the
 * hairline between rows — so that a section file contains its own concern and
 * nothing about how it looks.
 */

/** Tokens render in monospace and are truncated rather than wrapped. */
export const MONO: CSSProperties = {
  fontFamily: "var(--font-mono)",
  fontSize: 13,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};

function CopyGlyph() {
  return (
    <svg
      width={14}
      height={14}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <rect x="8" y="8" width="12" height="12" rx="2" />
      <path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3" />
    </svg>
  );
}

export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="btn"
      onClick={() => {
        navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      }}
    >
      <CopyGlyph />
      {copied ? "Copied" : label}
    </button>
  );
}

function LockGlyph({ size = 12 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  );
}

/** Whom a section's settings apply to, where that is not "you". */
export type SectionScope = "admin" | "everyone";

/**
 * One section of the page: a mono heading whose rule runs to the right edge,
 * one explanatory paragraph, then the rows.
 *
 * `id` is the anchor the section nav and the `?tab=` deep links point at. The
 * nav is built from the sections that actually rendered (SettingsPage reads
 * the data attributes), so a section that is absent — an admin section for a
 * member, Password for an account without one — has no dead entry there.
 */
export function Section({
  id,
  title,
  navTitle,
  scope,
  subtitle,
  children,
}: {
  id: string;
  title: string;
  /** The nav's shorter name, where the heading carries a provider's name. */
  navTitle?: string;
  scope?: SectionScope;
  subtitle: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      className="ssec"
      aria-labelledby={`h-${id}`}
      data-nav-title={navTitle ?? title}
      data-nav-scope={scope}
    >
      <h2 id={`h-${id}`} className="rule-label">
        {title}
        {scope === "admin" ? (
          <span className="ssec-scope">
            <LockGlyph />
            Admin only
          </span>
        ) : scope === "everyone" ? (
          <span className="ssec-scope">Applies to everyone</span>
        ) : null}
      </h2>
      <p className="ssec-lede">{subtitle}</p>
      {children}
    </section>
  );
}

/**
 * A label column and its value. The value and whatever acts on it share a
 * line; a paragraph, a form or a log among the children takes a line of its
 * own (`.srow-val` in settings.css). Below the label column's width the row
 * stacks by itself.
 */
export function Row({
  label,
  value,
  mono = false,
  top = false,
  children,
}: {
  label: ReactNode;
  value?: ReactNode;
  mono?: boolean;
  /** Align the label with the first line of a tall value. */
  top?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className={top ? "srow is-top" : "srow"}>
      <div className="srow-label">{label}</div>
      <div className="srow-val">
        {value !== undefined && value !== null ? (
          <div className="srow-text" style={mono ? MONO : undefined}>
            {value}
          </div>
        ) : null}
        {children}
      </div>
    </div>
  );
}

/** A secret that is set but not shown: dots for the eye, words for a reader. */
export function Hidden({ label, long }: { label: string; long?: boolean }) {
  return (
    <span className="srow-hidden">
      <span aria-hidden>{long ? "••••••••••••••••••••" : "••••••••••••"}</span>
      <span>{label}</span>
    </span>
  );
}

/** "None", "Not configured": a value that is the absence of one. */
export function Absent({ children }: { children: ReactNode }) {
  return <span className="srow-absent">{children}</span>;
}

/**
 * What a section renders when its own query fails. Each section owns its
 * queries, so one failing backend costs one section rather than the page.
 */
export function SectionError({ error, onRetry }: { error: Error; onRetry?: () => void }) {
  return <InlineError error={error} onRetry={onRetry} />;
}

export function SectionLoading() {
  return (
    <div className="srow" aria-busy="true">
      <div className="srow-label">
        <Skel w={90} h={12} />
      </div>
      <div className="srow-val">
        <Skel w="60%" h={14} />
      </div>
    </div>
  );
}

/** 44×26, ink ground when on. */
export function Switch({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      className="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    >
      <span />
    </button>
  );
}

/** 20×20, ink fill when checked. */
export function Checkbox({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      className="check"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    />
  );
}
