/** One section as the settings nav lists it. */
export interface NavEntry {
  id: string;
  title: string;
  /** "admin" or "everyone" where the section's settings are not only yours. */
  scope?: string;
}

export interface NavGroup {
  title: string;
  entries: NavEntry[];
}

/* Which group a section belongs to. A section that is not named here lands in
   "Service", so a new one shows up in the nav without being registered. */
const GROUPS: { title: string; ids: string[] }[] = [
  { title: "You", ids: ["identity", "account", "password", "linked", "sessions", "tokens"] },
  { title: "Integrations", ids: ["karakeep", "feed", "podcasts", "assistant"] },
  { title: "Service", ids: ["summaries", "llm", "users", "new-user", "new-accounts"] },
];

/**
 * Sorts the sections present on the page into the nav's three groups, each in
 * the order above; a group without a section is left out.
 */
export function groupSections(entries: NavEntry[]): NavGroup[] {
  const known = new Set(GROUPS.flatMap((g) => g.ids));
  return GROUPS.map((group, i) => {
    const listed = group.ids.flatMap((id) => entries.filter((e) => e.id === id));
    const rest = i === GROUPS.length - 1 ? entries.filter((e) => !known.has(e.id)) : [];
    return { title: group.title, entries: [...listed, ...rest] };
  }).filter((g) => g.entries.length > 0);
}
