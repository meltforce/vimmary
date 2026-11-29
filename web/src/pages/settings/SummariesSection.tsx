import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  consolidateTopics,
  fetchSummaryPrompts,
  setSummaryPrompt,
  fetchProviders,
  fetchModels,
  setModel,
} from "../../api.ts";
import type { ContentSource, ModelInfo, ModelsResponse } from "../../api.ts";
import { usePodcastsEnabled } from "../../features.ts";
import ConfirmDialog from "../../components/ConfirmDialog.tsx";
import { Skel } from "../../components/LoadingSkeleton.tsx";
import { Row, Section, SectionError, SectionLoading } from "./primitives.tsx";

function EditedGlyph() {
  return (
    <svg
      width={13}
      height={13}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M4 20h4L19 9l-4-4L4 16v4z" />
      <path d="M13.5 6.5l4 4" />
    </svg>
  );
}

/** One button, one LLM call: merge near-duplicate topic tags library-wide. */
function TopicMaintenance() {
  const queryClient = useQueryClient();
  const [confirm, setConfirm] = useState(false);

  const consolidate = useMutation({
    mutationFn: consolidateTopics,
    onSuccess: () => {
      setConfirm(false);
      queryClient.invalidateQueries({ queryKey: ["facets"] });
      queryClient.invalidateQueries({ queryKey: ["videos"] });
      queryClient.invalidateQueries({ queryKey: ["stats"] });
    },
  });

  return (
    <>
      <button type="button" className="btn" disabled={consolidate.isPending} onClick={() => setConfirm(true)}>
        {consolidate.isPending ? "Consolidating…" : "Consolidate topics"}
      </button>
      <p className="field-hint">
        Merges singular/plural pairs, spelling variants and one-off tags into the tags already in use. New summaries
        are steered toward the existing set on their own. Asks for confirmation; costs one model call.
      </p>
      {consolidate.isSuccess ? (
        <p className="srow-result" role="status">
          {consolidate.data.merged === 0
            ? `Nothing to merge — ${consolidate.data.before} tags stand.`
            : `${consolidate.data.before} → ${consolidate.data.after} tags · ${consolidate.data.merged} merged · ${consolidate.data.updated_videos} videos updated.`}
        </p>
      ) : null}
      {consolidate.error ? (
        <p className="field-error">{(consolidate.error as Error).message}</p>
      ) : null}

      <ConfirmDialog
        open={confirm}
        title="Consolidate topic tags?"
        body="The configured model reads every tag with its usage count and merges near-duplicates into the more-used variant. Summaries and key points stay untouched; only tags are renamed. Costs one model call."
        confirmLabel="Consolidate"
        busy={consolidate.isPending}
        onConfirm={() => consolidate.mutate()}
        onCancel={() => setConfirm(false)}
      />
    </>
  );
}

function ModelSelector() {
  const queryClient = useQueryClient();

  const { data, isLoading } = useQuery<ModelsResponse>({
    queryKey: ["models"],
    queryFn: () => fetchModels(),
  });

  const [selected, setSelected] = useState<string | null>(null);

  const currentKey =
    data?.selected_provider && data?.selected_model
      ? `${data.selected_provider}:${data.selected_model}`
      : "";
  const displaySelected = selected ?? currentKey;

  const save = useMutation({
    mutationFn: (key: string) => {
      if (!key) return setModel("", "");
      const [provider, ...rest] = key.split(":");
      return setModel(provider, rest.join(":"));
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["models"] });
      queryClient.invalidateQueries({ queryKey: ["providers"] });
    },
  });

  const hasChanges = displaySelected !== currentKey;

  if (isLoading) {
    return <Skel w={220} h={14} />;
  }
  if (!data?.models?.length) {
    return <span className="srow-absent">No models available.</span>;
  }

  const byProvider = new Map<string, ModelInfo[]>();
  const seen = new Set<string>();
  for (const m of data.models as ModelInfo[]) {
    const k = `${m.provider}:${m.id}`;
    if (seen.has(k)) continue;
    seen.add(k);
    const list = byProvider.get(m.provider) || [];
    list.push(m);
    byProvider.set(m.provider, list);
  }

  return (
    <>
      <div className="srow-controls">
        <select
          value={displaySelected}
          onChange={(e) => setSelected(e.target.value)}
          className="select"
          style={{ flex: "1 1 220px", maxWidth: 360 }}
          aria-label="Summary model"
        >
          <option value="">Provider default</option>
          {[...byProvider.entries()].map(([provider, models]) => (
            <optgroup key={provider} label={provider.charAt(0).toUpperCase() + provider.slice(1)}>
              {models.map((m) => (
                <option key={`${provider}:${m.id}`} value={`${provider}:${m.id}`}>
                  {m.display_name || m.id}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <button
          type="button"
          className="btn"
          disabled={!hasChanges || save.isPending}
          onClick={() => save.mutate(displaySelected)}
        >
          {save.isPending ? "Saving…" : "Save"}
        </button>
      </div>
      {save.isError ? <p className="field-error">{(save.error as Error).message}</p> : null}
    </>
  );
}

function PromptEditor({
  source,
  level,
  label,
  adds,
  currentPrompt,
  defaultPrompt,
}: {
  source: ContentSource;
  level: string;
  label: string;
  /** What this depth adds to the one before it. */
  adds: string;
  currentPrompt: string;
  defaultPrompt: string;
}) {
  const queryClient = useQueryClient();
  const [value, setValue] = useState(currentPrompt);
  const [open, setOpen] = useState(false);
  const fieldId = `prompt-${level}`;
  const isCustom = currentPrompt !== defaultPrompt;

  const save = useMutation({
    mutationFn: (prompt: string) => setSummaryPrompt(source, level, prompt),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["settings", "prompts"] }),
  });

  const reset = useMutation({
    mutationFn: () => setSummaryPrompt(source, level, ""),
    onSuccess: () => {
      setValue(defaultPrompt);
      queryClient.invalidateQueries({ queryKey: ["settings", "prompts"] });
    },
  });

  const hasChanges = value !== currentPrompt;

  return (
    <Row
      label={label}
      top={open}
      value={
        <>
          {isCustom ? (
            <span className="sprompt-edited">
              <EditedGlyph />
              Edited
            </span>
          ) : (
            "Default"
          )}{" "}
          <span className="srow-meta">· {adds}</span>
        </>
      }
    >
      <button type="button" className="btn" aria-expanded={open} aria-controls={fieldId} onClick={() => setOpen(!open)}>
        {open ? "Close" : "Edit"}
      </button>

      {open ? (
        <div className="sprompt">
          <label htmlFor={fieldId} className="sr-only">
            {label}
          </label>
          <textarea
            id={fieldId}
            className="textarea"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            rows={14}
          />
          <div className="srow-controls">
            <button
              type="button"
              className="btn"
              disabled={!hasChanges || save.isPending}
              onClick={() => save.mutate(value)}
            >
              {save.isPending ? "Saving…" : "Save"}
            </button>
            {isCustom ? (
              <button
                type="button"
                className="btn"
                disabled={reset.isPending}
                onClick={() => reset.mutate()}
              >
                {reset.isPending ? "Resetting…" : "Reset to default"}
              </button>
            ) : null}
          </div>
          {save.isError ? <p className="field-error">{(save.error as Error).message}</p> : null}
        </div>
      ) : null}
    </Row>
  );
}

/**
 * The model choice and the two prompts. The prompts are per content source — a
 * podcast transcript and a talk transcript want different instructions — which
 * is what promptSource selects; the switch only appears when podcasts are
 * configured.
 */
export default function SummariesSection() {
  const [promptSource, setPromptSource] = useState<ContentSource>("youtube");
  const podcastsEnabled = usePodcastsEnabled();

  const { data: prompts, isLoading, error, refetch } = useQuery({
    queryKey: ["settings", "prompts", promptSource],
    queryFn: () => fetchSummaryPrompts(promptSource),
  });
  const { data: providers } = useQuery({ queryKey: ["providers"], queryFn: fetchProviders });

  // The sharing is stated rather than left to be discovered: a summary is
  // stored once per video and reused by every user, so these two settings are
  // service-wide and the last change wins for everybody.
  const subtitle =
    "Which model writes the summary, and what it is asked for at each depth. Both apply to everyone: a summary is stored once per video and depth, and shared. A change applies to the next summary written; depths already stored stay as they are until someone resummarizes them.";

  return (
    <Section id="summaries" title="Summaries" scope="everyone" subtitle={subtitle}>
      {providers && providers.providers.length > 0 ? (
        <Row label="Model">
          <ModelSelector />
        </Row>
      ) : null}

      <Row label="Topics" top>
        <TopicMaintenance />
      </Row>

      {podcastsEnabled ? (
        <Row label={<span id="l-prompt-source">Prompts for</span>}>
          <div role="group" aria-labelledby="l-prompt-source" className="seg">
            {(["youtube", "podcast"] as ContentSource[]).map((src) => (
              <button
                key={src}
                type="button"
                aria-pressed={promptSource === src}
                onClick={() => setPromptSource(src)}
              >
                {src === "youtube" ? "Videos" : "Podcasts"}
              </button>
            ))}
          </div>
        </Row>
      ) : null}

      {isLoading ? <SectionLoading /> : null}
      {error ? <SectionError error={error as Error} onRetry={() => refetch()} /> : null}

      {prompts ? (
        <>
          {/* user_prompts admits medium and deep only, so the short depth
              always runs on the built-in prompt and has nothing to edit. */}
          <Row
            label="Short prompt"
            value={
              <>
                Built-in <span className="srow-meta">· in short + key points · not editable</span>
              </>
            }
          />
          <PromptEditor
            key={`${promptSource}-medium`}
            source={promptSource}
            level="medium"
            label="Medium prompt"
            adds="adds chapters"
            currentPrompt={prompts.medium}
            defaultPrompt={prompts.default_medium}
          />
          <PromptEditor
            key={`${promptSource}-deep`}
            source={promptSource}
            level="deep"
            label="Long prompt"
            adds="adds paragraphs per chapter"
            currentPrompt={prompts.deep}
            defaultPrompt={prompts.default_deep}
          />
          <Row label="Placeholders">
            <span className="mono">
              {"{{TITLE}}"} · {"{{LANGUAGE}}"} · {"{{TRANSCRIPT}}"}
            </span>
          </Row>
        </>
      ) : null}
    </Section>
  );
}
