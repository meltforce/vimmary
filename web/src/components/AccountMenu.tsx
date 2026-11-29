import { useRef, useState, type KeyboardEvent } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { fetchFeedInfo } from "../api.ts";
import { useAuth, useIdentity, useIsAdmin } from "../features.ts";
import { useDismiss } from "../hooks/useDismiss.ts";
import { useSignOut } from "../hooks/useSignOut.ts";
import { canSignOut } from "../signout.ts";
import { BarsIcon, FeedIcon, KeyIcon, PeopleIcon, PersonIcon, SignOutIcon, SlidersIcon } from "./icons.tsx";
import { useShowToast } from "./Toast.tsx";

const METHOD_LABEL: Record<string, string> = {
  password: "password",
  oidc: "single sign-on",
  tailscale: "Tailscale",
  token: "token",
};

/**
 * The avatar at the right end of the header: who is signed in, Stats,
 * Settings, the admin sections, the Atom feed, and sign-out where a session
 * exists to end.
 */
export default function AccountMenu() {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const isAdmin = useIsAdmin();
  const auth = useAuth();
  const { userId, login, displayName } = useIdentity();
  const signOut = useSignOut();
  const showToast = useShowToast();
  const feed = useQuery({ queryKey: ["settings", "feed"], queryFn: fetchFeedInfo, enabled: open });

  const close = () => setOpen(false);
  useDismiss(wrapRef, open, () => {
    close();
    buttonRef.current?.focus();
  });

  // Arrow keys move through the items; Home and End jump.
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
    if (items.length === 0) return;
    const at = items.indexOf(document.activeElement as HTMLElement);
    let next = -1;
    if (e.key === "ArrowDown") next = (at + 1) % items.length;
    else if (e.key === "ArrowUp") next = (at - 1 + items.length) % items.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = items.length - 1;
    if (next < 0) return;
    e.preventDefault();
    items[next].focus();
  };

  const account = login || (userId ? `User ${userId}` : "");
  const name = displayName || account || "Signed in";
  const method = auth.enabled ? METHOD_LABEL[auth.method] : "Tailscale";
  const sub = [displayName && displayName !== account ? account : "", method].filter(Boolean).join(" · ");

  return (
    <div ref={wrapRef} style={{ display: "contents" }}>
      <button
        ref={buttonRef}
        type="button"
        className="avatar-btn"
        aria-label="Account, stats and settings"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setOpen(true);
            requestAnimationFrame(() =>
              menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus(),
            );
          }
        }}
      >
        <span className="avatar">
          <PersonIcon size={18} />
        </span>
      </button>
      {open ? (
        <div ref={menuRef} role="menu" aria-label="Account" className="pop menu account-menu" onKeyDown={onKeyDown}>
          <div className="menu-head">
            <span className="avatar is-lg">
              <PersonIcon size={20} />
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="name">{name}</div>
              {sub ? <div className="login">{sub}</div> : null}
            </div>
            {isAdmin ? <span className="tag tag-neutral">Admin</span> : null}
          </div>
          <div className="menu-sep" />
          <Link role="menuitem" to="/stats" className="menu-item" onClick={close}>
            <BarsIcon />
            Stats
          </Link>
          <Link role="menuitem" to="/settings" className="menu-item" onClick={close}>
            <SlidersIcon />
            Settings
          </Link>
          {isAdmin ? (
            <>
              <div className="menu-sep" />
              <div className="menu-label">Admin</div>
              <Link role="menuitem" to="/settings?tab=llm" className="menu-item" onClick={close}>
                <KeyIcon />
                LLM providers and keys
              </Link>
              {/* User management exists only with application login. */}
              {auth.enabled ? (
                <Link role="menuitem" to="/settings?tab=users" className="menu-item" onClick={close}>
                  <PeopleIcon />
                  Users
                </Link>
              ) : null}
            </>
          ) : null}
          <div className="menu-sep" />
          {feed.data ? (
            <a role="menuitem" href={feed.data.urls.videos} className="menu-item" onClick={close}>
              <FeedIcon />
              Atom feed
            </a>
          ) : (
            <Link role="menuitem" to="/settings?tab=feed" className="menu-item" onClick={close}>
              <FeedIcon />
              Atom feed
            </Link>
          )}
          {/* Only a session can be ended; see canSignOut. */}
          {canSignOut(auth) ? (
            <>
              <div className="menu-sep" />
              <button
                type="button"
                role="menuitem"
                className="menu-item"
                disabled={signOut.isPending}
                onClick={() =>
                  signOut.mutate(undefined, {
                    onError: (err) => showToast(`Signing out failed: ${(err as Error).message}`),
                  })
                }
              >
                <SignOutIcon />
                Sign out
              </button>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
