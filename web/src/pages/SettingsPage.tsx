import { useEffect, useRef, useState } from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import PageHead from "../components/PageHead.tsx";
import { useAuth, useIdentity, useIsAdmin } from "../features.ts";
import AccountSection from "./settings/AccountSection.tsx";
import IdentitySection from "./settings/IdentitySection.tsx";
import UsersSection from "./settings/UsersSection.tsx";
import KarakeepSection from "./settings/KarakeepSection.tsx";
import LLMSection from "./settings/LLMSection.tsx";
import SummariesSection from "./settings/SummariesSection.tsx";
import RSSSection from "./settings/RSSSection.tsx";
import PodcastSection from "./settings/PodcastSection.tsx";
import AssistantSection from "./settings/AssistantSection.tsx";
import { groupSections, type NavEntry } from "./settings/nav.ts";
import "./settings/settings.css";

const METHOD: Record<string, string> = {
  password: "password",
  oidc: "single sign-on",
  tailscale: "Tailscale",
  token: "token",
};

/** The sections now in the document, in order, as the nav lists them. */
function readSections(root: HTMLElement): NavEntry[] {
  return Array.from(root.querySelectorAll<HTMLElement>("section[data-nav-title]")).map((el) => ({
    id: el.id,
    title: el.dataset.navTitle ?? el.id,
    scope: el.dataset.navScope,
  }));
}

function sameEntries(a: NavEntry[], b: NavEntry[]): boolean {
  return a.length === b.length && a.every((e, i) => e.id === b[i].id && e.title === b[i].title && e.scope === b[i].scope);
}

/**
 * Settings is one page of unrelated concerns, each a section that owns its
 * queries, its state and its own error rendering: a failing Karakeep call
 * costs that section a row, and the sections above and below render as usual.
 *
 * The nav beside them is read from the document rather than declared here.
 * Which sections exist depends on answers only the sections have — an admin
 * section is absent for a member, Password for an account without one, Linked
 * logins without a provider — and a nav declared up front would point at
 * anchors that are not there.
 *
 * `?tab=<section>` and `#<section>` both land on a section; other pages link
 * that way (the empty list at Karakeep, the account menu at LLM and Users).
 */
export default function SettingsPage() {
  const isAdmin = useIsAdmin();
  const auth = useAuth();
  const { userId, login } = useIdentity();
  const [params] = useSearchParams();
  const location = useLocation();

  const contentRef = useRef<HTMLDivElement>(null);
  const [entries, setEntries] = useState<NavEntry[]>([]);
  const [current, setCurrent] = useState("");

  // Sections appear as their queries answer, so the nav follows the document.
  useEffect(() => {
    const root = contentRef.current;
    if (!root) return;
    const sync = () => {
      const next = readSections(root);
      setEntries((prev) => (sameEntries(prev, next) ? prev : next));
    };
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(root, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);

  // A deep link waits for its section — the admin sections render only once
  // their query has answered — and then holds it in place for a moment: the
  // sections above it are still growing as their own queries answer and would
  // push it out of view. The reader's first wheel, key or touch ends the hold.
  const wanted = params.get("tab") || location.hash.replace(/^#/, "");
  useEffect(() => {
    const root = contentRef.current;
    if (!wanted || !root) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const inputs = ["wheel", "touchstart", "keydown", "pointerdown"];
    const release = () => {
      observer.disconnect();
      clearTimeout(timer);
      for (const type of inputs) window.removeEventListener(type, release);
    };
    const land = () => {
      const el = document.getElementById(wanted);
      if (!el) return;
      el.scrollIntoView({ block: "start" });
      setCurrent(wanted);
      // The hold runs from the first landing, however late the section came.
      timer ??= setTimeout(release, 2500);
    };
    // A section appearing or growing changes the column's height.
    const observer = new ResizeObserver(land);
    observer.observe(root);
    for (const type of inputs) window.addEventListener(type, release, { passive: true });
    land();
    return release;
  }, [wanted]);

  // The nav marks the section at the top of the window.
  useEffect(() => {
    if (entries.length === 0) return;
    const onScroll = () => {
      const line = 140;
      let at = entries[0].id;
      for (const e of entries) {
        const el = document.getElementById(e.id);
        if (el && el.getBoundingClientRect().top <= line) at = e.id;
      }
      // At the end of the page the last sections never reach the line.
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2) {
        at = entries[entries.length - 1].id;
      }
      setCurrent(at);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    // A section that grows moves the ones below it without a scroll event.
    const observer = new ResizeObserver(onScroll);
    if (contentRef.current) observer.observe(contentRef.current);
    return () => {
      window.removeEventListener("scroll", onScroll);
      observer.disconnect();
    };
  }, [entries]);

  const account = login || (userId ? `User ${userId}` : "");
  const via = auth.enabled ? METHOD[auth.method] : "Tailscale";

  return (
    <div className="page settings">
      <PageHead label={window.location.host} title="Settings">
        {account ? (
          <span>
            Signed in as <strong>{account}</strong>
          </span>
        ) : null}
        {isAdmin ? (
          <span className="settings-role">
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
              <rect x="5" y="11" width="14" height="10" rx="2" />
              <path d="M8 11V7a4 4 0 0 1 8 0v4" />
            </svg>
            Admin
          </span>
        ) : null}
        {via ? <span className="is-mono">via {via}</span> : null}
      </PageHead>

      <div className="settings-cols">
        <nav aria-label="Settings sections" className="settings-nav">
          {groupSections(entries).map((group) => (
            <div key={group.title}>
              <h2>{group.title}</h2>
              <ul>
                {group.entries.map((e) => (
                  <li key={e.id}>
                    <a href={`#${e.id}`} aria-current={current === e.id ? "true" : undefined}>
                      {e.title}
                      {e.scope ? <span>{e.scope}</span> : null}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>

        <div className="settings-body" ref={contentRef}>
          <IdentitySection />
          {/* Login, sessions and tokens exist only with application login. */}
          {auth.enabled ? <AccountSection /> : null}
          <KarakeepSection />
          <RSSSection />
          {/* Absent rather than disabled when cast2md is not configured. */}
          <PodcastSection />
          <AssistantSection />
          <SummariesSection />
          {/* Service-wide keys and users: the server answers 404 to everyone
              but an admin, so the sections are not rendered for anyone else. */}
          {isAdmin ? <LLMSection /> : null}
          {isAdmin && auth.enabled ? <UsersSection /> : null}
        </div>
      </div>
    </div>
  );
}
