import { ReactNode, useEffect, useRef, useState, type ComponentType } from "react";
import { Link, NavLink, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useInboxCount } from "../hooks/useInboxCount.ts";
import AccountMenu from "./AccountMenu.tsx";
import AddPopover from "./AddPopover.tsx";
import { BroadcastIcon, CalendarIcon, InboxIcon, LibraryIcon, MagnifierIcon } from "./icons.tsx";
import { ToastProvider } from "./Toast.tsx";

/**
 * Publishes the header's height as `--nav-h` so anything that pins below it
 * can offset itself without a hard-coded number. Measured rather than assumed:
 * the header wraps to a second row on a narrow desktop window.
 */
function useNavHeight() {
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const publish = () =>
      document.documentElement.style.setProperty("--nav-h", `${el.offsetHeight}px`);
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return ref;
}

interface NavItem {
  to: string;
  label: string;
  end: boolean;
  icon: ComponentType<{ size?: number }>;
  badge?: number;
}

/**
 * The header's search field. It submits to the Search view; ⌘K or Ctrl+K
 * focuses it from anywhere. A phone has the icon beside it instead.
 */
function HeaderSearch() {
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();
  const current = location.pathname === "/search" ? (params.get("q") ?? "") : "";
  const [value, setValue] = useState(current);
  const inputRef = useRef<HTMLInputElement>(null);

  // The field follows the URL: back, forward and "show all" change the query
  // without touching the field.
  useEffect(() => setValue(current), [current]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <form
      role="search"
      style={{ display: "contents" }}
      onSubmit={(e) => {
        e.preventDefault();
        const q = value.trim();
        navigate(q ? `/search?q=${encodeURIComponent(q)}` : "/search");
      }}
    >
      <label className="header-search">
        <MagnifierIcon />
        <span className="sr-only">Search</span>
        <input
          ref={inputRef}
          type="search"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="Search summaries and transcripts"
        />
        <kbd aria-hidden>⌘K</kbd>
      </label>
    </form>
  );
}

/**
 * The shell: one header row (wordmark, nav, search, Add, account) that wraps
 * on a narrow window, and on a phone a compact header with the nav as a tab
 * bar at the bottom edge.
 */
export default function Layout({ children }: { children: ReactNode }) {
  const inbox = useInboxCount();
  const headerRef = useNavHeight();

  const items: NavItem[] = [
    { to: "/", label: "Today", end: true, icon: CalendarIcon },
    { to: "/inbox", label: "Inbox", end: false, icon: InboxIcon, badge: inbox },
    { to: "/library", label: "Library", end: false, icon: LibraryIcon },
    { to: "/channels", label: "Channels", end: false, icon: BroadcastIcon },
  ];

  return (
    <ToastProvider>
      <div className="shell">
        <header className="header" ref={headerRef}>
          {/* A plain Link: the wordmark points at Today but does not carry the
              active mark, which belongs to the nav item. */}
          <Link to="/" className="wordmark">
            vimmary
          </Link>
          <nav aria-label="Main" className="mainnav">
            {items.map((item) => (
              <NavLink key={item.to} to={item.to} end={item.end}>
                {item.label}
                {item.badge ? <span className="badge">{item.badge}</span> : null}
              </NavLink>
            ))}
          </nav>
          <HeaderSearch />
          {/* The phone's way to search: the field is on the Search view. */}
          <Link to="/search" className="header-iconlink" aria-label="Search summaries and transcripts">
            <MagnifierIcon size={20} />
          </Link>
          <div className="header-actions">
            <AddPopover />
            <AccountMenu />
          </div>
        </header>

        <main className="shell-main">{children}</main>

        <nav aria-label="Main" className="tabbar">
          {items.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              aria-label={item.badge ? `${item.label}, ${item.badge} new` : undefined}
            >
              <span className="tab-icon" aria-hidden>
                <item.icon size={20} />
                {item.badge ? <span className="badge">{item.badge}</span> : null}
              </span>
              {item.label}
            </NavLink>
          ))}
        </nav>
      </div>
    </ToastProvider>
  );
}
