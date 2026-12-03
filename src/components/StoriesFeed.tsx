import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Archive, Headphones, Loader2, RefreshCw, WifiOff, X } from 'lucide-react';
import type { Story, StoryType } from '../types/tmw';
import { EMPTY_FEED_BUCKET, useApp } from '../context/AppContext';
import { useOnlineStatus } from '../hooks/usePWAInstall';
import { useScrollRestoration } from '../hooks/useScrollRestoration';
import { filterStoriesInMemory } from '../utils/formatting';
import { PodcastArchiveModal } from './Modals';
import { StoryTile } from './StoryTile';

interface StoriesFeedProps {
  storyType: StoryType;
  isVisible?: boolean;
}

const PULL_THRESHOLD_PX = 44;

export const StoriesFeed: React.FC<StoriesFeedProps> = ({ storyType, isVisible = true }) => {
  const {
    preferences,
    accentHex,
    feeds,
    ensureFeedLoaded,
    refreshFeed,
    loadMoreFeed,
    pinnedStories,
    unpinStory,
    readStoryIds,
    markStoryRead,
    selectedItemArgs,
    openItem,
    podcastAvailable,
    podcastGeneratingForFeed,
    podcastGeneratingStage,
    podcastError,
    dismissPodcastError,
    generateFeedPodcast,
    searchQuery,
    setSearchQuery,
  } = useApp();
  const isOnline = useOnlineStatus();
  const isGeneratingThisPodcast = podcastGeneratingForFeed === storyType;
  const isAnyPodcastGenerating = podcastGeneratingForFeed !== null;

  const bucket = feeds[storyType] ?? EMPTY_FEED_BUCKET;
  const scrollRef = useRef<HTMLDivElement>(null);
  useScrollRestoration(scrollRef, `feed:${storyType}`, isVisible);
  const touchStartYRef = useRef<number | null>(null);
  const pullDistanceRef = useRef(0);
  const [pullDistance, setPullDistance] = useState(0);
  const [archiveOpen, setArchiveOpen] = useState(false);

  useEffect(() => {
    setPullDistance(0);
    pullDistanceRef.current = 0;
    touchStartYRef.current = null;
    ensureFeedLoaded(storyType);
  }, [storyType, ensureFeedLoaded]);

  const handleStoryTap = (story: Story) => {
    openItem({ item: story });
  };

  const isRefreshingBannerVisible = Boolean(bucket.refreshing) && bucket.stories.length > 0;
  const isBusy = bucket.loading || Boolean(bucket.refreshing);
  const trimmedQuery = searchQuery.trim();

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el || !isVisible || el.clientHeight === 0 || trimmedQuery.length > 0) return;
    if (
      !preferences.isManualPaginationEnabled &&
      !bucket.loadingMore &&
      !isBusy &&
      bucket.nextStart !== null &&
      el.scrollHeight - el.scrollTop - el.clientHeight < 280
    ) {
      void loadMoreFeed(storyType);
    }
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    const el = scrollRef.current;
    if (!el || el.scrollTop > 5 || isBusy || e.touches.length !== 1) {
      touchStartYRef.current = null;
      pullDistanceRef.current = 0;
      return;
    }
    touchStartYRef.current = e.touches[0].clientY;
    pullDistanceRef.current = 0;
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (touchStartYRef.current === null || e.touches.length !== 1) return;
    const el = scrollRef.current;
    if (!el) return;
    if (el.scrollTop > 5 && pullDistanceRef.current === 0) {
      touchStartYRef.current = null;
      setPullDistance(0);
      return;
    }
    const delta = e.touches[0].clientY - touchStartYRef.current;
    if (delta > 0 && el.scrollTop <= 0) {
      const dist = Math.min(76, delta * 0.45);
      pullDistanceRef.current = dist;
      setPullDistance(dist);
    } else {
      pullDistanceRef.current = 0;
      setPullDistance(0);
    }
  };

  const handleTouchEnd = () => {
    const shouldRefresh = pullDistanceRef.current >= PULL_THRESHOLD_PX;
    touchStartYRef.current = null;
    pullDistanceRef.current = 0;
    setPullDistance(0);
    if (shouldRefresh && !isBusy) {
      void refreshFeed(storyType);
    }
  };

  const unhiddenStories = useMemo(
    () => bucket.stories.filter((s) => !s.hidden),
    [bucket.stories],
  );
  const filteredStories = useMemo(
    () => (trimmedQuery ? filterStoriesInMemory(unhiddenStories, trimmedQuery) : unhiddenStories),
    [unhiddenStories, trimmedQuery],
  );
  const filteredPinnedStories = useMemo(
    () => (trimmedQuery ? filterStoriesInMemory(pinnedStories, trimmedQuery) : pinnedStories),
    [pinnedStories, trimmedQuery],
  );
  const visibleCount = filteredStories.length;
  const totalCount = unhiddenStories.length;

  return (
    <div className="flex flex-col h-full">
      {!isOnline && (
        <div className="px-3.5 py-1.5 bg-neutral-900 text-white dark:bg-neutral-800 text-xs flex items-center gap-2">
          <WifiOff className="w-3.5 h-3.5" />
          <span>Connessione assente — lettura articoli salvati offline</span>
        </div>
      )}

      {/* Feed Action Bar */}
      <div className="px-3.5 py-1.5 border-b border-neutral-200/70 dark:border-neutral-800/80 flex items-center justify-between gap-2 text-xs text-neutral-500">
        <span className="tabular-nums truncate">
          {trimmedQuery ? `${visibleCount} su ${totalCount} articoli` : `${totalCount} articoli`}
        </span>
        <div className="flex items-center gap-3 shrink-0">
          {podcastAvailable && (
            <button
              type="button"
              disabled={isAnyPodcastGenerating || totalCount === 0}
              onClick={() => void generateFeedPodcast(storyType)}
              title="Ascolta il podcast AI in italiano degli ultimi articoli"
              className="flex items-center gap-1 hover:text-neutral-900 dark:hover:text-neutral-100 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shrink-0 font-medium"
              style={{ color: accentHex }}
            >
              {isGeneratingThisPodcast ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Headphones className="w-3.5 h-3.5" />
              )}
              <span>
                {isGeneratingThisPodcast
                  ? podcastGeneratingStage === 'audio'
                    ? 'Audio...'
                    : 'Copione...'
                  : 'Podcast'}
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setArchiveOpen(true)}
            title="Apri archivio episodi podcast salvati offline"
            className="flex items-center gap-1 text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-neutral-100 cursor-pointer shrink-0"
          >
            <Archive className="w-3.5 h-3.5" />
            <span>Archivio</span>
          </button>
          <button
            type="button"
            onClick={() => void refreshFeed(storyType)}
            className="flex items-center gap-1 hover:text-neutral-900 dark:hover:text-neutral-100 cursor-pointer shrink-0"
            style={{ color: accentHex }}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`} />
            <span>Aggiorna</span>
          </button>
        </div>
      </div>

      {podcastError && (
        <div
          role="alert"
          className="px-3.5 py-2 border-b border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 text-xs text-red-800 dark:text-red-200 flex items-start justify-between gap-2"
        >
          <div className="flex items-start gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600 dark:text-red-400" />
            <span className="break-words leading-relaxed">{podcastError}</span>
          </div>
          <button
            type="button"
            onClick={dismissPodcastError}
            aria-label="Chiudi avviso errore podcast"
            title="Chiudi"
            className="p-0.5 rounded hover:bg-red-100 dark:hover:bg-red-900/50 text-red-600 dark:text-red-300 shrink-0 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <div
        ref={scrollRef}
        onScroll={handleScroll}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
        className="flex-1 overflow-y-auto overscroll-y-contain"
      >
        {pullDistance > 8 && (
          <div
            className="flex items-center justify-center gap-1.5 text-xs text-neutral-500 dark:text-neutral-400 overflow-hidden transition-[height] duration-75"
            style={{ height: `${Math.round(pullDistance)}px` }}
          >
            <RefreshCw
              className={`w-3.5 h-3.5 transition-transform ${
                pullDistance >= PULL_THRESHOLD_PX ? 'rotate-180' : ''
              }`}
              style={{ color: accentHex }}
            />
            <span>
              {pullDistance >= PULL_THRESHOLD_PX
                ? 'Rilascia per aggiornare'
                : 'Trascina per aggiornare'}
            </span>
          </div>
        )}

        {isRefreshingBannerVisible && (
          <div className="py-2.5 px-3 border-b border-neutral-200/70 dark:border-neutral-800/80 bg-neutral-50 dark:bg-neutral-900/50 flex items-center justify-center gap-2 text-xs text-neutral-600 dark:text-neutral-300">
            <RefreshCw className="w-3.5 h-3.5 animate-spin" style={{ color: accentHex }} />
            <span>Aggiornamento articoli in corso...</span>
          </div>
        )}
        {/* Pinned Stories */}
        {filteredPinnedStories.length > 0 && (
          <div className="border-b-2" style={{ borderBottomColor: accentHex }}>
            {filteredPinnedStories.map((story) => (
              <div key={`pin-${story.id}`} className="relative">
                <StoryTile
                  story={story}
                  onTap={() => handleStoryTap(story)}
                  isPinnedTile
                  isSelected={selectedItemArgs?.item.id === story.id}
                  hasRead={preferences.isMarkReadStoriesEnabled && readStoryIds.has(story.id)}
                  showWebPreview={preferences.isComplexStoryTileEnabled}
                  showMetadata={preferences.isMetadataEnabled}
                  showFavicon={preferences.isFaviconEnabled}
                  showUrl={preferences.isUrlEnabled}
                />
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    unpinStory(story.id);
                  }}
                  title="Unpin"
                  className="absolute right-2 bottom-2 p-1 rounded bg-white/80 dark:bg-neutral-900/80 text-neutral-500 hover:text-red-500"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Loading / Error / Empty */}
        {bucket.loading && bucket.stories.length === 0 && (
          <div className="py-16 text-center text-sm text-neutral-500">
            Caricamento articoli...
          </div>
        )}

        {bucket.error && bucket.stories.length === 0 && (
          <div className="py-16 px-6 text-center space-y-3">
            <p className="text-sm text-neutral-500">{bucket.error}</p>
            <button
              type="button"
              onClick={() => void refreshFeed(storyType)}
              className="px-4 py-1.5 rounded-lg text-white text-xs font-medium cursor-pointer"
              style={{ backgroundColor: accentHex }}
            >
              Riprova
            </button>
          </div>
        )}

        {/* Feed Stories */}
        {!bucket.loading &&
          !bucket.error &&
          trimmedQuery.length > 0 &&
          filteredStories.length === 0 &&
          filteredPinnedStories.length === 0 && (
            <div className="py-16 px-6 text-center space-y-3">
              <p className="text-sm text-neutral-500">
                Nessun articolo trovato per "{trimmedQuery}" in questa fonte.
              </p>
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="px-4 py-1.5 rounded-lg text-white text-xs font-medium cursor-pointer"
                style={{ backgroundColor: accentHex }}
              >
                Mostra tutti
              </button>
            </div>
          )}

        {filteredStories.map((story) => (
          <StoryTile
            key={story.id}
            story={story}
            onTap={() => handleStoryTap(story)}
            onScrollSeen={
              preferences.isMarkReadStoriesEnabled && preferences.storyMarkingMode === 'scroll'
                ? () => markStoryRead(story)
                : undefined
            }
            isSelected={selectedItemArgs?.item.id === story.id}
            hasRead={preferences.isMarkReadStoriesEnabled && readStoryIds.has(story.id)}
            showWebPreview={preferences.isComplexStoryTileEnabled}
            showMetadata={preferences.isMetadataEnabled}
            showFavicon={preferences.isFaviconEnabled}
            showUrl={preferences.isUrlEnabled}
          />
        ))}

        {/* Pagination */}
        {!trimmedQuery && bucket.stories.length > 0 && bucket.nextStart !== null && isOnline && (
          <div className="py-5 text-center">
            <button
              type="button"
              disabled={bucket.loadingMore}
              onClick={() => void loadMoreFeed(storyType)}
              className="px-4 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 text-xs font-medium hover:bg-neutral-50 dark:hover:bg-neutral-900"
              style={{ color: accentHex }}
            >
              {bucket.loadingMore ? 'Loading more...' : 'Load more'}
            </button>
          </div>
        )}
      </div>
      <PodcastArchiveModal open={archiveOpen} onClose={() => setArchiveOpen(false)} />
    </div>
  );
};
