/**
 * Lucide glyphs (lucide.dev), inlined rather than pulled in as a dependency —
 * the UI uses a handful of them. Stroke width 2, currentColor, and only where
 * language does not suffice.
 */

interface Props {
  size?: number;
  className?: string;
}

function Svg({ size = 16, className, children }: Props & { children: React.ReactNode }) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {children}
    </svg>
  );
}

export function SearchIcon(props: Props) {
  return (
    <Svg {...props}>
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.3-4.3" />
    </Svg>
  );
}

export function AlertIcon(props: Props) {
  return (
    <Svg {...props}>
      <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" />
      <path d="M12 9v4" />
      <path d="M12 17h.01" />
    </Svg>
  );
}

export function CloseIcon(props: Props) {
  return (
    <Svg {...props}>
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </Svg>
  );
}

export function ChevronDownIcon(props: Props) {
  return (
    <Svg {...props}>
      <path d="m6 9 6 6 6-6" />
    </Svg>
  );
}

export function LogOutIcon(props: Props) {
  return (
    <Svg {...props}>
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <path d="m16 17 5-5-5-5" />
      <path d="M21 12H9" />
    </Svg>
  );
}

/* ── Direction 2 glyphs ──────────────────────────────────────────────────────
   Drawn for the mockups in design/direction-2/mockups; stroke 2 unless the
   mockup says otherwise. */

function Glyph({
  size = 16,
  className,
  strokeWidth = 2,
  children,
}: Props & { strokeWidth?: number; children: React.ReactNode }) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {children}
    </svg>
  );
}

export function MagnifierIcon(props: Props) {
  return (
    <Glyph {...props}>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </Glyph>
  );
}

export function PlusIcon(props: Props) {
  return (
    <Glyph strokeWidth={2.4} {...props}>
      <path d="M12 5v14M5 12h14" />
    </Glyph>
  );
}

export function PersonIcon(props: Props) {
  return (
    <Glyph {...props}>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" />
    </Glyph>
  );
}

export function BarsIcon(props: Props) {
  return (
    <Glyph {...props}>
      <path d="M5 20V11M12 20V4M19 20v-6" />
    </Glyph>
  );
}

export function SlidersIcon(props: Props) {
  return (
    <Glyph {...props}>
      <path d="M4 7h10M18 7h2M4 17h4M12 17h8" />
      <circle cx="16" cy="7" r="2" />
      <circle cx="10" cy="17" r="2" />
    </Glyph>
  );
}

export function KeyIcon(props: Props) {
  return (
    <Glyph {...props}>
      <circle cx="8" cy="15" r="4" />
      <path d="M11 12l8-8M16 7l3 3" />
    </Glyph>
  );
}

export function PeopleIcon(props: Props) {
  return (
    <Glyph {...props}>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M3 20c1-3.5 3.3-5 6-5s5 1.5 6 5" />
      <path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 15c1.6.6 2.6 2.2 3 5" />
    </Glyph>
  );
}

export function FeedIcon(props: Props) {
  return (
    <Glyph {...props}>
      <path d="M5 19h.01" />
      <path d="M5 12a7 7 0 0 1 7 7" />
      <path d="M5 5a14 14 0 0 1 14 14" />
    </Glyph>
  );
}

export function SignOutIcon(props: Props) {
  return (
    <Glyph {...props}>
      <path d="M10 4H5v16h5" />
      <path d="M14 8l4 4-4 4M18 12H9" />
    </Glyph>
  );
}

export function MicIcon(props: Props) {
  return (
    <Glyph {...props}>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
    </Glyph>
  );
}

export function ChevronRightIcon(props: Props) {
  return (
    <Glyph {...props}>
      <path d="M9 5l7 7-7 7" />
    </Glyph>
  );
}

export function CheckIcon(props: Props) {
  return (
    <Glyph strokeWidth={2.4} {...props}>
      <path d="M5 12.5l4.5 4.5L19 7" />
    </Glyph>
  );
}

/** The warning triangle of "8 failed" and of an error toast. */
export function WarningIcon(props: Props) {
  return (
    <Glyph {...props}>
      <path d="M12 4l9 16H3z" />
      <path d="M12 10v4M12 17v.5" />
    </Glyph>
  );
}

export function CalendarIcon(props: Props) {
  return (
    <Glyph {...props}>
      <rect x="3.5" y="5" width="17" height="15" rx="2" />
      <path d="M3.5 10h17M8 3v4M16 3v4" />
    </Glyph>
  );
}

export function InboxIcon(props: Props) {
  return (
    <Glyph {...props}>
      <path d="M3.5 13.5h5l1.5 2.5h4l1.5-2.5h5" />
      <path d="M5.5 5h13l2 8.5V19a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1v-5.5z" />
    </Glyph>
  );
}

export function LibraryIcon(props: Props) {
  return (
    <Glyph {...props}>
      <rect x="3.5" y="4" width="4.5" height="16" rx="1" />
      <rect x="10" y="4" width="4.5" height="16" rx="1" />
      <path d="M16.5 6.2l3.4-1 3 13.6-3.4 1z" />
    </Glyph>
  );
}

export function BroadcastIcon(props: Props) {
  return (
    <Glyph {...props}>
      <circle cx="12" cy="12" r="2" />
      <path d="M8 8a5.7 5.7 0 0 0 0 8M16 8a5.7 5.7 0 0 1 0 8M5.2 5.2a9.6 9.6 0 0 0 0 13.6M18.8 5.2a9.6 9.6 0 0 1 0 13.6" />
    </Glyph>
  );
}

export function ChevronLeftIcon(props: Props) {
  return (
    <Glyph {...props}>
      <path d="M15 5l-7 7 7 7" />
    </Glyph>
  );
}

export function CopyIcon(props: Props) {
  return (
    <Glyph {...props}>
      <rect x="8" y="8" width="12" height="12" rx="2" />
      <path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3" />
    </Glyph>
  );
}

export function ExternalIcon(props: Props) {
  return (
    <Glyph {...props}>
      <path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
    </Glyph>
  );
}

export function BookmarkIcon(props: Props) {
  return (
    <Glyph {...props}>
      <path d="M6 3h12v18l-6-4-6 4z" />
    </Glyph>
  );
}

export function DotsIcon({ size = 16, className }: Props) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <circle cx="5" cy="12" r="1.7" />
      <circle cx="12" cy="12" r="1.7" />
      <circle cx="19" cy="12" r="1.7" />
    </svg>
  );
}

/** Resummarize, and anything that is running. */
export function RedoIcon(props: Props) {
  return (
    <Glyph {...props}>
      <path d="M21 12a9 9 0 1 1-3-6.7" />
      <path d="M21 4v5h-5" />
    </Glyph>
  );
}

export function TrashIcon(props: Props) {
  return (
    <Glyph {...props}>
      <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" />
    </Glyph>
  );
}

export function PlayIcon({ size = 9, className }: Props) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M6 3.5v17l15-8.5z" />
    </svg>
  );
}

export function LinesIcon(props: Props) {
  return (
    <Glyph {...props}>
      <path d="M4 6h16M4 10h16M4 14h10M4 18h7" />
    </Glyph>
  );
}

export function ArrowRightIcon(props: Props) {
  return (
    <Glyph {...props}>
      <path d="M5 12h14M13 6l6 6-6 6" />
    </Glyph>
  );
}

export function ClockIcon(props: Props) {
  return (
    <Glyph {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </Glyph>
  );
}

/** A depth that has not been written: picking it writes one. */
export function DashedPlusIcon(props: Props) {
  return (
    <Glyph {...props}>
      <circle cx="12" cy="12" r="9" strokeDasharray="3 3" />
      <path d="M12 8v8M8 12h8" />
    </Glyph>
  );
}

export function NoCaptionsIcon(props: Props) {
  return (
    <Glyph {...props}>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M7 12h3M7 15h6M3 3l18 18" />
    </Glyph>
  );
}

export function ChevronUpIcon(props: Props) {
  return (
    <Glyph {...props}>
      <path d="m6 15 6-6 6 6" />
    </Glyph>
  );
}

export function XIcon(props: Props) {
  return (
    <Glyph {...props}>
      <path d="M6 6l12 12M18 6L6 18" />
    </Glyph>
  );
}

/** Marks the chapter that is playing. */
export function PauseBarsIcon({ size = 12, className }: Props) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <rect x="3" y="9" width="4" height="12" rx="1" />
      <rect x="10" y="3" width="4" height="18" rx="1" />
      <rect x="17" y="12" width="4" height="9" rx="1" />
    </svg>
  );
}

/** The server cannot be reached. */
export function CloudOffIcon(props: Props) {
  return (
    <Glyph {...props}>
      <path d="M7 18h10a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.2 9.1 4.5 4.5 0 0 0 7 18z" />
      <path d="M3 3l18 18" />
    </Glyph>
  );
}

export function CrossIcon(props: Props) {
  return (
    <Glyph {...props}>
      <path d="M6 6l12 12M18 6L6 18" />
    </Glyph>
  );
}

export function RetryIcon(props: Props) {
  return (
    <Glyph {...props}>
      <path d="M20 11a8 8 0 1 0-2.3 5.7" />
      <path d="M20 5v6h-6" />
    </Glyph>
  );
}

/** An open arc: something is running. Not animated; the word beside it says so. */
export function RunningIcon(props: Props) {
  return (
    <Glyph strokeWidth={2.4} {...props}>
      <path d="M12 3a9 9 0 1 0 9 9" />
    </Glyph>
  );
}

/** Audio bars: transcription with Voxtral. */
export function WaveIcon(props: Props) {
  return (
    <Glyph {...props}>
      <path d="M4 12h2M8 8v8M12 5v14M16 8v8M20 11v2" />
    </Glyph>
  );
}
