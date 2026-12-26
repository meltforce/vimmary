import { ASSISTANTS, useAssistant } from "../../assistant.ts";
import { Row, Section } from "./primitives.tsx";

/** Where the reader opens a summary or a transcript. Stored in this browser,
 *  not on the account: which apps are installed is a property of the device. */
export default function AssistantSection() {
  const [assistant, setAssistant] = useAssistant();
  return (
    <Section
      id="assistant"
      title="Assistant"
      subtitle="Where the reader opens a summary or a transcript in a new chat. The choice is stored in this browser."
    >
      <Row label={<span id="l-assistant">Opens in</span>} top>
        <div role="group" aria-labelledby="l-assistant" className="seg">
          {ASSISTANTS.map((a) => (
            <button key={a.value} type="button" aria-pressed={assistant === a.value} onClick={() => setAssistant(a.value)}>
              {a.label}
            </button>
          ))}
        </div>
        <p className="field-hint">Raycast AI needs Raycast on this Mac.</p>
      </Row>
    </Section>
  );
}
