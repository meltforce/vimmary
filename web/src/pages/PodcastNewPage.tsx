import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getEpisodePreview, submitEpisode } from "../api.ts";
import Thumb from "../components/Thumb.tsx";
import { Failed } from "../components/states.tsx";
import { Skel } from "../components/LoadingSkeleton.tsx";
import { ExternalIcon, RedoIcon } from "../components/icons.tsx";
import { DEPTHS, DEPTH_LABEL, formatLength, levelOf } from "../reader.ts";
import type { Depth } from "../api.ts";
import "./podcast-new.css";

/**
 * The target of the "Summarize in vimmary" button in cast2md. It takes an
 * episode ID, shows what it is about to summarize, and redirects to the summary
 * once one exists — including immediately, when the episode has been summarized
 * before.
 */
export default function PodcastNewPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const episodeID = parseInt(searchParams.get("episode") || "", 10);
  // Medium is what the service writes unless told otherwise.
  const [depth, setDepth] = useState<Depth>("medium");

  const { data: preview, isLoading, error } = useQuery({
    queryKey: ["episode-preview", episodeID],
    queryFn: () => getEpisodePreview(episodeID),
    enabled: Number.isFinite(episodeID) && episodeID > 0,
    // The answer comes from cast2md through the server; a failure is shown at
    // once with its message instead of after three silent attempts.
    retry: false,
  });

  const submit = useMutation({
    mutationFn: () => submitEpisode(episodeID, levelOf(depth)),
    onSuccess: (video) => {
      queryClient.invalidateQueries({ queryKey: ["podcasts"] });
      navigate(`/podcast/${video.id}`);
    },
  });

  // A second click on the cast2md button lands on the existing summary rather
  // than offering to make another one.
  useEffect(() => {
    if (preview?.existing_id) {
      navigate(`/podcast/${preview.existing_id}`, { replace: true });
    }
  }, [preview?.existing_id, navigate]);

  if (!Number.isFinite(episodeID) || episodeID <= 0) {
    return (
      <div className="page">
        <Failed
          label="New summary"
          title="No episode was given."
          actions={
            <Link to="/channels" className="btn">
              Go to Channels
            </Link>
          }
        >
          This page is opened from cast2md's “Summarize in vimmary” button.
        </Failed>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="page handoff" aria-busy="true" aria-label="Loading the episode">
        <div className="handoff-head">
          <span className="thumb handoff-cover" />
          <div className="handoff-title">
            <Skel w={220} h={12} />
            <div style={{ marginTop: 10 }}>
              <Skel w="80%" h={32} />
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="page">
        <Failed
          label="New summary"
          title="This episode could not be read."
          error={(error as Error).message}
          actions={
            <Link to="/channels" className="btn">
              Go to Channels
            </Link>
          }
        />
      </div>
    );
  }

  if (!preview) return null;

  const notReady = preview.status !== "completed";

  return (
    <div className="page handoff">
      <div className="handoff-head">
        <Thumb source="podcast" src={preview.image_url} label={`Cover of ${preview.feed_title}`} className="handoff-cover" small />
        <div className="handoff-title">
          <div className="handoff-meta">
            <span className="label is-accent">New summary</span>
            <span aria-hidden>·</span>
            <strong>{preview.feed_title}</strong>
            {preview.duration_seconds ? (
              <>
                <span aria-hidden>·</span>
                <span>{formatLength(preview.duration_seconds)}</span>
              </>
            ) : null}
            {preview.published_at ? (
              <>
                <span aria-hidden>·</span>
                <span className="mono">{preview.published_at.slice(0, 10)}</span>
              </>
            ) : null}
          </div>
          <h1>{preview.title}</h1>
        </div>
        <a className="btn" href={preview.source_url} target="_blank" rel="noopener noreferrer">
          Open in cast2md
          <ExternalIcon size={13} />
        </a>
      </div>

      {notReady ? (
        <p className="notice handoff-block" role="status">
          <RedoIcon />
          <span>
            cast2md has not finished transcribing this episode (status: <span className="mono">{preview.status}</span>
            ). Come back once it is done.
          </span>
        </p>
      ) : (
        <div className="handoff-block field">
          <label id="l-depth-episode">Summary depth</label>
          <div role="group" aria-labelledby="l-depth-episode" className="seg">
            {DEPTHS.map((d) => (
              <button key={d} type="button" aria-pressed={d === depth} onClick={() => setDepth(d)}>
                {DEPTH_LABEL[d]}
              </button>
            ))}
          </div>
          <p className="field-hint">
            Medium is the service default. A longer summary costs more tokens and takes longer; a three-hour episode
            is worth the difference, a twenty-minute one usually is not.
          </p>
          <button type="button" className="btn btn-primary" disabled={submit.isPending} onClick={() => submit.mutate()}>
            {submit.isPending ? "Starting…" : "Summarize this episode"}
          </button>
          {submit.isError ? (
            <p className="field-error" role="alert">
              {(submit.error as Error).message}
            </p>
          ) : null}
        </div>
      )}

      {preview.description ? (
        <section aria-labelledby="h-fromfeed" className="handoff-block">
          <h2 id="h-fromfeed" className="label">
            From the feed
          </h2>
          <p className="handoff-description">{preview.description}</p>
        </section>
      ) : null}
    </div>
  );
}
