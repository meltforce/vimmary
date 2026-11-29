import { useState, type ReactNode } from "react";
import type { ContentSource } from "../api.ts";
import { formatClock } from "../reader.ts";
import { MicIcon } from "./icons.tsx";

interface Props {
  source: ContentSource;
  src?: string;
  /** What the artwork shows, for assistive technology. */
  label: string;
  durationSeconds?: number;
  /** The small radius and badge of a list row. */
  small?: boolean;
  className?: string;
  children?: ReactNode;
}

/**
 * One preview box for both sources: a video still fills it; a podcast cover
 * is pillarboxed, with the same artwork blurred in the side bands.
 */
export default function Thumb({ source, src, label, durationSeconds, small, className, children }: Props) {
  const [failed, setFailed] = useState(false);
  const image = src && !failed ? src : undefined;
  const cover = source === "podcast";
  const classes = ["thumb", cover ? "is-cover" : "", cover && !image ? "is-blank" : "", small ? "is-sm" : "", className ?? ""]
    .filter(Boolean)
    .join(" ");

  return (
    <span className={classes} role="img" aria-label={label}>
      {cover ? (
        image ? (
          <>
            <img className="thumb-blur" src={image} alt="" aria-hidden loading="lazy" referrerPolicy="no-referrer" />
            <img
              className="thumb-art"
              src={image}
              alt=""
              loading="lazy"
              referrerPolicy="no-referrer"
              onError={() => setFailed(true)}
            />
          </>
        ) : (
          <span className="thumb-art is-blank" aria-hidden>
            <MicIcon size={small ? 28 : 40} />
          </span>
        )
      ) : image ? (
        <img src={image} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
      ) : null}
      {durationSeconds ? <span className="thumb-dur">{formatClock(durationSeconds)}</span> : null}
      {children}
    </span>
  );
}
