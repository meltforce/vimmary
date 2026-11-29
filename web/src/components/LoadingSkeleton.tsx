/**
 * Placeholder blocks the exact height of the text they stand in for, so
 * nothing reflows when the data arrives. No spinner and no "Loading…": the
 * rules, the table head and the group bands paint immediately and only the
 * values are placeholders.
 */

export function Skel({ w, h = 14 }: { w: number | string; h?: number }) {
  return <span className="skel" style={{ width: w, height: h }} />;
}
