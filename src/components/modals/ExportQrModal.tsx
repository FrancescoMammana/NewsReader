import React from 'react';
import { Download, X } from 'lucide-react';
import { useLibrary, usePreferences, useToasts } from '../../context/AppContext';

export const ExportQrModal: React.FC<{ open: boolean; onClose: () => void }> = ({
  open,
  onClose,
}) => {
  const { favItems } = useLibrary();
  const { accentHex } = usePreferences();
  const { showToast } = useToasts();
  if (!open) return null;

  const jsonPayload = JSON.stringify(favItems, null, 2);

  const handleDownload = () => {
    try {
      const blob = new Blob([jsonPayload], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `newsreader-favorites-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      showToast('File di backup scaricato con successo', { variant: 'success' });
    } catch {
      showToast('Impossibile scaricare il file di backup', { variant: 'error' });
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-5 space-y-4 text-center"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold">Esporta Preferiti ({favItems.length})</h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {favItems.length === 0 ? (
          <p className="text-xs text-neutral-500 py-6">Non hai ancora salvato alcun articolo preferito.</p>
        ) : (
          <div className="space-y-3">
            <p className="text-xs text-neutral-500 dark:text-neutral-400 text-left leading-relaxed">
              Esporta i tuoi preferiti in formato JSON per averne una copia di backup completa di testi e immagini, utilizzabile offline su qualsiasi dispositivo.
            </p>
            <button
              type="button"
              onClick={handleDownload}
              className="w-full py-2.5 rounded-lg text-white text-xs font-medium flex items-center justify-center gap-2 cursor-pointer shadow-sm"
              style={{ backgroundColor: accentHex }}
            >
              <Download className="w-4 h-4" />
              <span>Scarica file backup.json</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
