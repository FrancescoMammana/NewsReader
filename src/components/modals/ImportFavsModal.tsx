import React, { useRef, useState } from 'react';
import { FileUp, X } from 'lucide-react';
import { useLibrary, useToasts } from '../../context/AppContext';
import type { Item } from '../../types/tmw';

export const ImportFavsModal: React.FC<{ open: boolean; onClose: () => void }> = ({
  open,
  onClose,
}) => {
  const { importFavItems } = useLibrary();
  const { showToast } = useToasts();
  const [fileName, setFileName] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  if (!open) return null;

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const text = event.target?.result as string;
        const parsed = JSON.parse(text) as unknown;
        if (!Array.isArray(parsed)) {
          showToast('Il file JSON non è valido (formato atteso: lista di articoli)', { variant: 'error' });
          return;
        }
        importFavItems(parsed as Item[]);
        setFileName(null);
        if (fileInputRef.current) fileInputRef.current.value = '';
        onClose();
      } catch {
        showToast('Errore durante la lettura o il parsing del file JSON', { variant: 'error' });
      }
    };
    reader.onerror = () => {
      showToast('Impossibile leggere il file selezionato', { variant: 'error' });
    };
    reader.readAsText(file);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-5 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold">Importa Preferiti da File</h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <p className="text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
          Seleziona un file di backup <code className="font-mono text-[11px] bg-neutral-100 dark:bg-neutral-800 px-1 py-0.5 rounded">.json</code> salvato sul tuo dispositivo. La procedura funziona interamente offline.
        </p>

        <div className="pt-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            onChange={handleFileChange}
            className="hidden"
            id="fav-json-file-input"
          />
          <label
            htmlFor="fav-json-file-input"
            className="w-full py-3 px-4 rounded-xl border-2 border-dashed border-neutral-300 dark:border-neutral-700 hover:border-neutral-400 dark:hover:border-neutral-600 bg-neutral-50 dark:bg-neutral-900/50 flex flex-col items-center justify-center gap-2 cursor-pointer transition-colors text-center"
          >
            <FileUp className="w-6 h-6 text-neutral-400" />
            <span className="text-xs font-medium text-neutral-700 dark:text-neutral-200">
              {fileName ? fileName : 'Seleziona file backup.json'}
            </span>
          </label>
        </div>

        <div className="flex justify-end pt-1">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-lg text-xs font-medium hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
          >
            Annulla
          </button>
        </div>
      </div>
    </div>
  );
};
