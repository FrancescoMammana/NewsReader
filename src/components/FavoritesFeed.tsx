import React, { useMemo, useRef } from 'react';
import { Trash2 } from 'lucide-react';
import { type Story } from '../types/tmw';
import { useApp } from '../context/AppContext';
import { useScrollRestoration } from '../hooks/useScrollRestoration';
import { filterStoriesInMemory } from '../utils/formatting';
import { StoryTile } from './StoryTile';

interface FavoritesFeedProps {
  isVisible?: boolean;
}

export const FavoritesFeed: React.FC<FavoritesFeedProps> = ({ isVisible = true }) => {
  const {
    preferences,
    accentHex,
    favItems,
    removeFav,
    openItem,
    selectedItemArgs,
    searchQuery,
    setSearchQuery,
  } = useApp();
  const scrollRef = useRef<HTMLDivElement>(null);
  useScrollRestoration(scrollRef, 'favorites', isVisible);

  const trimmedQuery = searchQuery.trim();
  const filteredFavs = useMemo(
    () => (trimmedQuery ? filterStoriesInMemory(favItems, trimmedQuery) : favItems),
    [favItems, trimmedQuery],
  );

  return (
    <div ref={scrollRef} className="flex-1 overflow-y-auto overscroll-y-contain">
      {trimmedQuery && favItems.length > 0 && (
        <div className="px-3.5 py-1.5 border-b border-neutral-200/70 dark:border-neutral-800/80 text-xs text-neutral-500 tabular-nums">
          {filteredFavs.length} su {favItems.length} preferiti
        </div>
      )}

      {favItems.length === 0 ? (
        <div className="py-20 px-6 text-center text-sm text-neutral-400">
          Your favorite TuttoMercatoWeb articles will show up here.
        </div>
      ) : filteredFavs.length === 0 ? (
        <div className="py-16 px-6 text-center space-y-3">
          <p className="text-sm text-neutral-500">
            Nessun articolo trovato per "{trimmedQuery}" nei preferiti.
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
      ) : (
        filteredFavs.map((item) => (
          <div key={`fav-story-${item.id}`} className="relative group">
            <StoryTile
              story={item as Story}
              onTap={() => openItem({ item })}
              isSelected={selectedItemArgs?.item.id === item.id}
              showWebPreview={preferences.isComplexStoryTileEnabled}
              showMetadata={preferences.isMetadataEnabled}
              showFavicon={preferences.isFaviconEnabled}
              showUrl={preferences.isUrlEnabled}
            />
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                removeFav(item.id);
              }}
              title="Remove from favorites"
              className="absolute right-3 bottom-3 p-1.5 rounded bg-white/90 dark:bg-neutral-900/90 border border-neutral-200 dark:border-neutral-700 opacity-0 group-hover:opacity-100 transition-opacity text-red-500 cursor-pointer shadow-sm"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        ))
      )}
    </div>
  );
};
