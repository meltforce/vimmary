import { useId, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  addChannel,
  deleteChannel,
  fetchVideoFacets,
  followLibraryChannel,
  importChannels,
  listChannels,
  listPodcastFeeds,
  setChannelEnabled,
  type ChannelFacet,
  type ChannelSubscription,
  type PodcastFeed,
} from "../api.ts";
import PageHead from "../components/PageHead.tsx";
import { InlineError } from "../components/states.tsx";
import { Skel } from "../components/LoadingSkeleton.tsx";
import { MicIcon, PlusIcon, WarningIcon } from "../components/icons.tsx";
import { usePodcastsEnabled } from "../features.ts";
import { useInboxCount } from "../hooks/useInboxCount.ts";
import {
  CHANNEL_POLL_MINUTES,
  SHOWS_PATH,
  channelFeedState,
  channelLibraryLink,
  channelPollLine,
  showLibraryLink,
  showPollLine,
} from "../subscriptions.ts";
import "./channels.css";

/**
 * Followed channels as rows on the page ground: who, what the last poll
 * found, and the two things one does with a subscription. Podcast shows are
 * listed below and managed in their own view; the channels that reached the
 * library one video at a time come last, folded, each with a way to follow it.
 */

/** How many followed channels are listed before "Show all". */
const FOLD = 10;

function PausedIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" aria-hidden>
      <path d="M9 5v14M15 5v14" />
    </svg>
  );
}

function ClockIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 8v5l3 2" />
    </svg>
  );
}

function Mark({
  src,
  name,
  show,
  quiet,
  small,
}: {
  src?: string;
  name: string;
  show?: boolean;
  quiet?: boolean;
  small?: boolean;
}) {
  const cls = ["ch-mark", show ? "is-show" : "", quiet ? "is-quiet" : "", small ? "is-sm" : ""].filter(Boolean).join(" ");
  return (
    <span className={cls} aria-hidden>
      {src ? (
        // no-referrer: yt3.googleusercontent answers a CORB-blocked non-image
        // when the request carries a foreign referrer (observed 2026-08-23).
        <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" />
      ) : show ? (
        <MicIcon size={18} />
      ) : (
        name.slice(0, 1).toUpperCase()
      )}
    </span>
  );
}

/** What the last poll left: new items, nothing, or why it did not read the feed. */
function PollOutcome({ channel }: { channel: ChannelSubscription }) {
  const state = channelFeedState(channel);
  switch (state.kind) {
    case "paused":
      return (
        <span className="ch-paused">
          <PausedIcon />
          Paused
        </span>
      );
    case "miss":
      return (
        <span className="ch-note">
          <ClockIcon />
          <span>
            Feed answered 404{state.at ? ` at ${state.at}` : ""} on all three attempts. YouTube does this for live
            channels about half the time{state.next ? `; next poll ${state.next}` : ""}.
          </span>
        </span>
      );
    case "not-found":
      return (
        <span className="ch-note is-alert">
          <WarningIcon size={15} />
          <span>
            <strong>
              Feed not found on {state.polls} polls in a row{state.since ? ` since ${state.since}` : ""}.
            </strong>{" "}
            The channel may have been renamed or deleted.{" "}
            <a href={`https://www.youtube.com/channel/${channel.channel_id}`} target="_blank" rel="noopener noreferrer">
              Check on YouTube
            </a>
          </span>
        </span>
      );
    case "error":
      return (
        <span className="ch-note is-alert">
          <WarningIcon size={15} />
          <span>
            <strong>Last poll failed:</strong> <span className="quoted-inline">{state.message}</span>
          </span>
        </span>
      );
    default:
      return channel.new_count > 0 ? (
        <Link to="/inbox" className="ch-new">
          <span className="badge">{channel.new_count}</span>
          new in the inbox
        </Link>
      ) : (
        <span className="ch-quiet">nothing new</span>
      );
  }
}

function ChannelRow({ channel }: { channel: ChannelSubscription }) {
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const titleId = useId();

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["channels"] });
    queryClient.invalidateQueries({ queryKey: ["inbox"] });
  };

  const toggle = useMutation({
    mutationFn: (enabled: boolean) => setChannelEnabled(channel.id, enabled),
    onSuccess: invalidate,
  });
  const remove = useMutation({
    mutationFn: () => deleteChannel(channel.id),
    onSuccess: () => {
      setConfirming(false);
      invalidate();
    },
  });

  const rowError = (toggle.error ?? remove.error) as Error | undefined;
  const inLibrary = channel.library_count;

  return (
    <li id={`channel-${channel.id}`}>
      <div className="ch-row">
        {/* The row opens the channel's summaries in the library; managing the
            subscription is the two buttons at its end. */}
        <Link to={channelLibraryLink(channel.title)} className="ch-who">
          <Mark src={channel.thumbnail_url} name={channel.title} quiet={!channel.enabled} />
          <span className="ch-who-text">
            <span className="ch-name">{channel.title}</span>
            <span className="ch-meta">
              {inLibrary} in library · {channelPollLine(channel)}
            </span>
          </span>
        </Link>
        <PollOutcome channel={channel} />
        <div className="ch-actions">
          <button
            type="button"
            className="btn"
            aria-label={`${channel.enabled ? "Pause" : "Resume"} ${channel.title}`}
            disabled={toggle.isPending}
            onClick={() => toggle.mutate(!channel.enabled)}
          >
            {channel.enabled ? "Pause" : "Resume"}
          </button>
          <button
            type="button"
            className="btn"
            aria-label={`Unfollow ${channel.title}`}
            aria-expanded={confirming}
            onClick={() => setConfirming((v) => !v)}
          >
            Unfollow
          </button>
        </div>
        {rowError ? (
          <p className="field-error" role="alert">
            {rowError.message}
          </p>
        ) : null}
      </div>
      {confirming ? (
        <div role="alertdialog" aria-labelledby={titleId} className="ch-confirm">
          <div>
            <div id={titleId} className="title">
              Unfollow {channel.title}?
            </div>
            <p>
              Its inbox items go with it.{" "}
              {inLibrary === 1 ? "The one summary stays" : `The ${inLibrary} summaries stay`} in the library; following
              again imports the channel's current videos again.
            </p>
          </div>
          <div className="ch-actions">
            <button type="button" className="btn" onClick={() => setConfirming(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-danger is-solid"
              disabled={remove.isPending}
              onClick={() => remove.mutate()}
            >
              {remove.isPending ? "Working…" : "Unfollow"}
            </button>
          </div>
        </div>
      ) : null}
    </li>
  );
}

function ShowRow({ feed }: { feed: PodcastFeed }) {
  return (
    <li>
      <div className="ch-row">
        <Link to={showLibraryLink(feed.title)} className="ch-who">
          <Mark src={feed.image_url} name={feed.title} show />
          <span className="ch-who-text">
            <span className="ch-name">{feed.title}</span>
            <span className="ch-meta">
              {feed.summarized_count} of {feed.episode_count} episodes summarized · {showPollLine(feed.last_polled_at)}
            </span>
          </span>
        </Link>
        <Link to={`${SHOWS_PATH}#show-${feed.feed_id}`} className="btn ch-manage" aria-label={`Manage ${feed.title}`}>
          Manage
        </Link>
      </div>
    </li>
  );
}

/** A channel the library holds videos of without following it. */
function OneShotRow({ facet }: { facet: ChannelFacet }) {
  const queryClient = useQueryClient();
  const follow = useMutation({
    mutationFn: () => followLibraryChannel(facet.channel),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["channels"] });
      queryClient.invalidateQueries({ queryKey: ["inbox"] });
    },
  });

  return (
    <li>
      <div className="ch-row">
        <Link to={channelLibraryLink(facet.channel)} className="ch-who">
          <Mark src={facet.thumbnail_url} name={facet.channel} quiet small />
          <span className="ch-name">{facet.channel}</span>
          <span className="ch-meta">{facet.count} in library</span>
        </Link>
        <div className="ch-actions">
          <button
            type="button"
            className="btn"
            aria-label={`Follow ${facet.channel}`}
            disabled={follow.isPending}
            onClick={() => follow.mutate()}
          >
            {follow.isPending ? "Resolving…" : "Follow"}
          </button>
        </div>
        {follow.error ? (
          <p className="field-error" role="alert">
            {(follow.error as Error).message}
          </p>
        ) : null}
      </div>
    </li>
  );
}

export default function ChannelsPage() {
  const queryClient = useQueryClient();
  const podcasts = usePodcastsEnabled();
  const inbox = useInboxCount();
  const [input, setInput] = useState("");
  const [importOpen, setImportOpen] = useState(false);
  const [importCSV, setImportCSV] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [oneShotsOpen, setOneShotsOpen] = useState(false);

  const channels = useQuery({ queryKey: ["channels"], queryFn: listChannels });
  const facets = useQuery({ queryKey: ["facets", "youtube"], queryFn: () => fetchVideoFacets("youtube") });
  const feeds = useQuery({
    queryKey: ["podcast-feeds"],
    queryFn: listPodcastFeeds,
    enabled: podcasts,
    retry: false,
  });

  const invalidateAll = () => {
    queryClient.invalidateQueries({ queryKey: ["channels"] });
    queryClient.invalidateQueries({ queryKey: ["inbox"] });
  };

  const follow = useMutation({
    mutationFn: () => addChannel(input.trim()),
    onSuccess: () => {
      setInput("");
      invalidateAll();
    },
  });
  const bulkImport = useMutation({
    mutationFn: () => importChannels(importCSV),
    onSuccess: () => {
      setImportCSV("");
      invalidateAll();
    },
  });

  // The ones that need a look come first; after them the channels the library
  // holds most of.
  const followed = useMemo(() => {
    const list = [...(channels.data?.channels ?? [])];
    return list.sort(
      (a, b) =>
        Number(b.feed_not_found) - Number(a.feed_not_found) ||
        b.library_count - a.library_count ||
        a.title.localeCompare(b.title),
    );
  }, [channels.data]);

  const oneShots = useMemo(() => {
    const names = new Set(followed.map((c) => c.title));
    return (facets.data?.channels ?? []).filter((f) => f.channel && !names.has(f.channel));
  }, [followed, facets.data]);

  const subscribedFeeds = (feeds.data?.feeds ?? []).filter((f) => f.subscribed);
  const paused = followed.filter((c) => !c.enabled).length;
  const notFound = followed.filter((c) => c.enabled && c.feed_not_found);
  const visible = showAll ? followed : followed.slice(0, FOLD);

  return (
    <div className="page">
      <PageHead label={`Subscriptions · polled every ${CHANNEL_POLL_MINUTES} min`} title="Channels">
        {channels.data ? <span>{followed.length} followed</span> : null}
        {inbox > 0 ? <Link to="/inbox">{inbox} new in the inbox</Link> : null}
        {paused > 0 ? <span>{paused} paused</span> : null}
        {notFound.length > 0 ? (
          <a href={`#channel-${notFound[0].id}`} className="is-alert">
            <WarningIcon size={14} />
            {notFound.length} {notFound.length === 1 ? "feed" : "feeds"} not found
          </a>
        ) : null}
        {podcasts && feeds.data ? (
          <span className="is-mono">
            {subscribedFeeds.length} {subscribedFeeds.length === 1 ? "show" : "shows"}
          </span>
        ) : null}
      </PageHead>

      <form
        className="ch-follow"
        onSubmit={(e) => {
          e.preventDefault();
          if (input.trim()) follow.mutate();
        }}
      >
        <label htmlFor="follow-input">Follow a YouTube channel</label>
        <div className="ch-follow-line">
          <input
            id="follow-input"
            className="input"
            type="text"
            placeholder="@handle or channel URL"
            value={input}
            disabled={follow.isPending}
            onChange={(e) => setInput(e.target.value)}
          />
          <button type="submit" className="btn btn-primary" disabled={follow.isPending || !input.trim()}>
            {follow.isPending ? "Resolving…" : "Follow"}
          </button>
          <button type="button" className="btn" aria-expanded={importOpen} onClick={() => setImportOpen((o) => !o)}>
            {importOpen ? "Hide Takeout import" : "Import from Google Takeout"}
          </button>
        </div>
        {follow.error ? (
          <p className="field-error" role="alert">
            {(follow.error as Error).message}
          </p>
        ) : null}
        <p className="hint">
          The first poll runs right away. New uploads land in the Inbox for triage; Shorts and livestreams are skipped.
        </p>

        {importOpen ? (
          <div className="ch-import">
            <label htmlFor="takeout-csv">Paste subscriptions.csv</label>
            <p>
              Export your YouTube data at takeout.google.com (YouTube, then subscriptions), open subscriptions.csv and
              paste its content here. Google gives third parties no access to the subscription list, so this is the
              only import path.
            </p>
            <textarea
              id="takeout-csv"
              className="textarea"
              placeholder={"Channel Id,Channel Url,Channel Title\nUC…,https://…,Some Channel"}
              value={importCSV}
              disabled={bulkImport.isPending}
              onChange={(e) => setImportCSV(e.target.value)}
            />
            <div className="ch-import-line">
              <button
                type="button"
                className="btn btn-primary"
                disabled={bulkImport.isPending || !importCSV.trim()}
                onClick={() => bulkImport.mutate()}
              >
                {bulkImport.isPending ? "Importing…" : "Import"}
              </button>
              {bulkImport.isSuccess ? (
                <span role="status">
                  <span className="mono">
                    {bulkImport.data.imported} followed · {bulkImport.data.skipped} skipped.
                  </span>{" "}
                  The inboxes fill within a few minutes as the channels are polled.
                </span>
              ) : null}
            </div>
            {bulkImport.error ? (
              <p className="field-error" role="alert">
                {(bulkImport.error as Error).message}
              </p>
            ) : null}
          </div>
        ) : null}
      </form>

      <section className="ch-section" aria-labelledby="h-channels">
        <h2 id="h-channels" className="rule-label">
          Video channels{channels.data ? ` · ${followed.length}` : ""}
        </h2>
        {channels.isLoading ? (
          <ul className="ch-list" aria-busy="true" aria-label="Loading channels">
            {[52, 40, 46].map((w) => (
              <li key={w}>
                <div className="ch-row">
                  <span className="ch-who">
                    <span className="ch-mark is-quiet" />
                    <span className="ch-who-text">
                      <Skel w={`${w * 4}px`} h={17} />
                      <Skel w={170} h={12} />
                    </span>
                  </span>
                </div>
              </li>
            ))}
          </ul>
        ) : channels.error ? (
          <InlineError error={channels.error} onRetry={() => channels.refetch()} />
        ) : followed.length === 0 ? (
          <p className="ch-section-note">
            No channel is followed yet. Paste a handle or a channel URL above, or import your YouTube subscriptions.
          </p>
        ) : (
          <>
            <ul className="ch-list">
              {visible.map((channel) => (
                <ChannelRow key={channel.id} channel={channel} />
              ))}
            </ul>
            {followed.length > FOLD ? (
              <button type="button" className="ch-more" aria-expanded={showAll} onClick={() => setShowAll((v) => !v)}>
                {showAll ? "Show fewer" : `Show all ${followed.length} channels`}
              </button>
            ) : null}
          </>
        )}
      </section>

      {/* Without cast2md there are no shows and no place to subscribe to one. */}
      {podcasts ? (
        <section className="ch-section" aria-labelledby="h-shows">
          <h2 id="h-shows" className="rule-label">
            Podcast shows{feeds.data ? ` · ${subscribedFeeds.length}` : ""}
          </h2>
          {feeds.error ? <InlineError error={feeds.error} onRetry={() => feeds.refetch()} /> : null}
          {subscribedFeeds.length > 0 ? (
            <ul className="ch-list">
              {subscribedFeeds.map((feed) => (
                <ShowRow key={feed.feed_id} feed={feed} />
              ))}
            </ul>
          ) : null}
          <Link to={SHOWS_PATH} className="ch-add-show">
            <PlusIcon size={13} />
            Subscribe to a cast2md feed
          </Link>
        </section>
      ) : null}

      {oneShots.length > 0 ? (
        <section className="ch-section" aria-labelledby="h-oneshots">
          <h2 id="h-oneshots" className="rule-label">
            From single videos · {oneShots.length} not followed
          </h2>
          <p className="ch-section-note">
            Channels that reached the library through Karakeep or Add, one video at a time. They are not polled.
          </p>
          {oneShotsOpen ? (
            <>
              <ul className="ch-list is-compact" style={{ marginTop: 8 }}>
                {oneShots.map((facet) => (
                  <OneShotRow key={facet.channel} facet={facet} />
                ))}
              </ul>
              <button type="button" className="ch-more" aria-expanded onClick={() => setOneShotsOpen(false)}>
                Show fewer
              </button>
            </>
          ) : (
            <button type="button" className="btn ch-open" aria-expanded={false} onClick={() => setOneShotsOpen(true)}>
              Show {oneShots.length} {oneShots.length === 1 ? "channel" : "channels"}
            </button>
          )}
        </section>
      ) : null}
    </div>
  );
}
