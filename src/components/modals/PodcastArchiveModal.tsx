import React, { useEffect, useState } from 'react';
import { Archive, Play, Trash2, X } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { offlineDb } from '../../services/offlineDb';
import type { PodcastEpisode } from '../../types/tmw';

export const PodcastArchiveModal: React.FC<{ open: boolean; onClose: () => void }> = ({
  open,
  onClose,
}) => {
  const { accentHex, playSavedPodcast, showToast } = useApp();
  const [episodes, setEpisodes] = useState<PodcastEpisode[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoading(true);
    void offlineDb
      .getAllPodcasts()
      .then((list) => {
        if (active) setEpisodes(list);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open]);

  if (!open) return null;

  const handleDelete = async (ep: PodcastEpisode) => {
    await offlineDb.deletePodcast(ep.feedId);
    setEpisodes((prev) => prev.filter((item) => item.feedId !== ep.feedId));
    showToast('Episodio rimosso dall’archivio offline');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md max-h-[80vh] flex flex-col rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Archive className="w-4 h-4" style={{ color: accentHex }} />
            <h3 className="text-sm font-bold">Archivio Podcast Offline</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Chiudi archivio podcast"
            className="p-1 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-neutral-200/70 dark:divide-neutral-800/80">
          {loading ? (
            <div className="py-12 text-center text-xs text-neutral-500">Caricamento...</div>
          ) : episodes.length === 0 ? (
            <div className="py-12 px-5 text-center text-xs text-neutral-500 dark:text-neutral-400">
              Nessun episodio podcast salvato offline. Genera un podcast da qualsiasi feed per
              ascoltarlo qui anche senza connessione.
            </div>
          ) : (
            episodes.map((ep) => {
              const sizeMb = (ep.audioBlob.size / (1024 * 1024)).toFixed(1);
              const dateLabel = new Date(ep.generatedAt).toLocaleString('it-IT', {
                day: '2-digit',
                month: '2-digit',
                hour: '2-digit',
                minute: '2-digit',
              });
              return (
                <div
                  key={ep.feedId}
                  className="px-4 py-3 flex items-center justify-between gap-3 hover:bg-neutral-50 dark:hover:bg-neutral-900/60"
                >
                  <button
                    type="button"
                    onClick={() => {
                      playSavedPodcast(ep);
                      onClose();
                    }}
                    className="min-w-0 flex-1 text-left flex items-center gap-3 cursor-pointer"
                  >
                    <span
                      className="w-9 h-9 rounded-full flex items-center justify-center text-white shrink-0"
                      style={{ backgroundColor: accentHex }}
                    >
                      <Play className="w-4 h-4 ml-0.5" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold text-neutral-900 dark:text-neutral-100 truncate">
                        {ep.episodeTitle}
                      </div>
                      <div className="text-[11px] text-neutral-500 dark:text-neutral-400 tabular-nums mt-0.5 truncate">
                        {ep.feedLabel} · {dateLabel} · {sizeMb} MB
                      </div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDelete(ep)}
                    aria-label={`Elimina podcast ${ep.feedLabel}`}
                    title="Elimina episodio offline"
                    className="p-2 rounded-lg text-neutral-400 hover:text-red-500 hover:bg-neutral-100 dark:hover:bg-neutral-800 shrink-0 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
