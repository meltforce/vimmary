import { Routes, Route, Navigate, useSearchParams } from "react-router-dom";
import { Suspense, lazy } from "react";
import ErrorBoundary from "./components/ErrorBoundary.tsx";
import Layout from "./components/Layout.tsx";
import { Skel } from "./components/LoadingSkeleton.tsx";
import { useFeaturesResolved, usePodcastsEnabled } from "./features.ts";
import { libraryPath } from "./library.ts";

const TodayPage = lazy(() => import("./pages/TodayPage.tsx"));
const LibraryPage = lazy(() => import("./pages/LibraryPage.tsx"));
const SearchPage = lazy(() => import("./pages/SearchPage.tsx"));
const ReaderPage = lazy(() => import("./pages/ReaderPage.tsx"));
const InboxPage = lazy(() => import("./pages/InboxPage.tsx"));
const PodcastNewPage = lazy(() => import("./pages/PodcastNewPage.tsx"));
const PodcastsPage = lazy(() => import("./pages/PodcastsPage.tsx"));
const ChannelsPage = lazy(() => import("./pages/ChannelsPage.tsx"));
const StatsPage = lazy(() => import("./pages/StatsPage.tsx"));
const SettingsPage = lazy(() => import("./pages/SettingsPage.tsx"));

/* The route chunk is loading. Reserve the page header's height with skeleton
   blocks rather than centring a word, so the layout does not jump when the
   real header arrives. */
function Loading() {
  return (
    <div className="page-head">
      <div>
        <Skel w={90} h={10} />
        <div style={{ marginTop: 10 }}>
          <Skel w={220} h={34} />
        </div>
      </div>
    </div>
  );
}

function PodcastsRedirect() {
  const [params] = useSearchParams();
  const to = libraryPath({
    type: "podcasts",
    channel: params.get("channel") ?? undefined,
    topic: params.get("topic") ?? undefined,
  });
  return <Navigate to={to} replace />;
}

export default function App() {
  const podcasts = usePodcastsEnabled();
  const featuresResolved = useFeaturesResolved();

  return (
    <Layout>
      <ErrorBoundary>
        <Suspense fallback={<Loading />}>
          <Routes>
            <Route path="/" element={<TodayPage />} />
            <Route path="/library" element={<LibraryPage />} />
            <Route path="/search" element={<SearchPage />} />
            <Route path="/video/:id" element={<ReaderPage />} />
            <Route path="/inbox" element={<InboxPage />} />
            {/* Without cast2md the podcast routes are not registered at all, so
                a bookmarked or pasted podcast URL lands on the video list
                rather than on an empty page explaining a missing feature. The
                catch-all below does the redirect. */}
            {podcasts && (
              <>
                {/* The podcast list is the Library with its type filter; the
                    old address stays for bookmarks and the Channels page. */}
                <Route path="/podcasts" element={<PodcastsRedirect />} />
                <Route path="/podcasts/new" element={<PodcastNewPage />} />
                {/* The shows view. It takes /podcasts once the episode list
                    there has gone into the merged feed. */}
                <Route path="/podcasts/shows" element={<PodcastsPage />} />
                {/* Podcast summaries reuse the reading view; the route differs
                    so back-links and the RSS entry links point at the right
                    list. */}
                <Route path="/podcast/:id" element={<ReaderPage />} />
              </>
            )}
            {/* Promoted out of Settings by the Shelf redesign — following a
                channel is browsing, not configuration. */}
            <Route path="/channels" element={<ChannelsPage />} />
            <Route path="/stats" element={<StatsPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            {/* The redirect waits for the feature flags. Until they arrive
                `podcasts` is false, the routes above do not exist, and a direct
                hit on /podcasts or /podcasts/new — the cast2md deep link, a
                bookmark, an RSS entry — would match here and lose its URL to
                `replace` before the answer came back. Once resolved this route
                behaves as before. */}
            <Route
              path="*"
              element={featuresResolved ? <Navigate to="/" replace /> : <Loading />}
            />
          </Routes>
        </Suspense>
      </ErrorBoundary>
    </Layout>
  );
}
