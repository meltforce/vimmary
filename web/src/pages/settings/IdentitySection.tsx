import { useTheme, type ThemePreference } from "../../theme.tsx";
import { useAuth, useIdentity, useIsAdmin, usePodcastsEnabled } from "../../features.ts";
import { Row, Section } from "./primitives.tsx";
import { ASSISTANTS, useAssistant } from "../../assistant.ts";

const THEMES: { value: ThemePreference; label: string }[] = [
  { value: "auto", label: "Auto" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

/**
 * What this browser and this account are. The appearance preference lives here
 * rather than in the topbar: it is set once and then never again, and a control
 * in the nav costs a slot on every page for that.
 */
export default function IdentitySection() {
  const { theme, setTheme } = useTheme();
  const [assistant, setAssistant] = useAssistant();
  const isAdmin = useIsAdmin();
  const podcasts = usePodcastsEnabled();
  const { userId, login, displayName } = useIdentity();
  const auth = useAuth();

  return (
    <Section
      id="identity"
      title="Identity"
      subtitle={
        auth.enabled
          ? "Who you are to vimmary, and how it looks in this browser. Logins and sessions are under Account."
          : "Who you are to vimmary, and how it looks in this browser. Access is decided by Tailscale; there is no password to set here."
      }
    >
      {/* The account comes first: it is the answer to "whose library is this",
          and the role below only qualifies it. Falls back to the numeric ID,
          which still tells two accounts apart, when the lookup failed. */}
      <Row label="Account" value={login || (userId ? `User ${userId}` : "—")} />
      {displayName && displayName !== login && (
        <Row label="Name" value={displayName} />
      )}
      <Row label="Role" value={isAdmin ? "Admin" : "Member"} />
      {auth.enabled ? (
        <Row
          label="Signed in by"
          value={auth.method === "password" ? "Password" : auth.method === "oidc" ? "Single sign-on" : "Tailscale"}
        />
      ) : null}
      <Row
        label="Podcasts"
        value={podcasts ? "cast2md is configured" : "cast2md is not configured"}
      />
      <Row label={<span id="l-appearance">Appearance</span>} top>
        <div role="group" aria-labelledby="l-appearance" className="seg">
          {THEMES.map((t) => (
            <button key={t.value} type="button" aria-pressed={theme === t.value} onClick={() => setTheme(t.value)}>
              {t.label}
            </button>
          ))}
        </div>
        <p className="field-hint">Auto follows the system setting. The choice is stored in this browser.</p>
      </Row>
      <Row label={<span id="l-assistant">Assistant</span>} top>
        <div role="group" aria-labelledby="l-assistant" className="seg">
          {ASSISTANTS.map((a) => (
            <button key={a.value} type="button" aria-pressed={assistant === a.value} onClick={() => setAssistant(a.value)}>
              {a.label}
            </button>
          ))}
        </div>
        <p className="field-hint">
          Where the reader opens a summary or a transcript. Raycast AI needs Raycast on this Mac. The choice is stored in
          this browser.
        </p>
      </Row>
    </Section>
  );
}
