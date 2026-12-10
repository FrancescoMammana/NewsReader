const MAX_RAW_CHUNK_CHARS = 1100;
const MAX_ENCODED_CHUNK_CHARS = 3200;
const CHUNK_PAUSE_MS = 90;
const MAX_RETRIES = 2;

class TranslationHttpError extends Error {
  readonly retryable: boolean;
  constructor(message: string, retryable: boolean) {
    super(message);
    this.retryable = retryable;
  }
}

function createAbortError(): Error {
  const err = new Error('Operazione annullata');
  err.name = 'AbortError';
  return err;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(createAbortError());
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(createAbortError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function fitsChunkLimit(value: string): boolean {
  return value.length <= MAX_RAW_CHUNK_CHARS && encodeURIComponent(value).length <= MAX_ENCODED_CHUNK_CHARS;
}

function pushWithSplit(out: string[], segment: string): void {
  if (!segment) return;
  if (fitsChunkLimit(segment)) {
    out.push(segment);
    return;
  }

  // Prova prima a spezzare sulle frasi o sugli spazi per non troncare parole
  const parts = segment.split(/(?<=[.!?])\s+|(?=\s)/).filter(Boolean);
  let buf = '';
  for (const part of parts) {
    const candidate = buf + part;
    if (candidate && fitsChunkLimit(candidate)) {
      buf = candidate;
      continue;
    }
    if (buf) {
      out.push(buf);
      buf = '';
    }
    if (fitsChunkLimit(part)) {
      buf = part;
    } else {
      // Fallback per token lunghissimi (es. URL o blocchi senza spazi)
      let sliceStart = 0;
      while (sliceStart < part.length) {
        let end = Math.min(sliceStart + MAX_RAW_CHUNK_CHARS, part.length);
        while (end > sliceStart + 1 && !fitsChunkLimit(part.slice(sliceStart, end))) {
          end = Math.floor(sliceStart + (end - sliceStart) * 0.75);
        }
        out.push(part.slice(sliceStart, end));
        sliceStart = end;
      }
    }
  }
  if (buf) out.push(buf);
}

function splitTextForTranslation(text: string): string[] {
  if (fitsChunkLimit(text)) return [text];

  const blocks = text.split(/(\n+|(?<=<\/(?:p|li|h[1-6]|div|blockquote)>))/i).filter(Boolean);
  const chunks: string[] = [];
  let current = '';

  for (const block of blocks) {
    const candidate = current + block;
    if (fitsChunkLimit(candidate)) {
      current = candidate;
    } else {
      if (current) {
        chunks.push(current);
        current = '';
      }
      pushWithSplit(chunks, block);
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

async function fetchSingleChunk(
  coreText: string,
  targetLang: string,
  sourceLang: string,
  signal?: AbortSignal,
): Promise<string> {
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${sourceLang}&tl=${targetLang}&dt=t&q=${encodeURIComponent(coreText)}`;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
    if (signal?.aborted) throw createAbortError();
    try {
      const res = await fetch(url, { signal });
      if (!res.ok) {
        if (res.status === 429) {
          throw new TranslationHttpError(
            'Servizio di traduzione temporaneamente occupato. Riprova tra poco.',
            true,
          );
        }
        if (res.status >= 500) {
          throw new TranslationHttpError(
            'Servizio di traduzione momentaneamente non disponibile.',
            true,
          );
        }
        throw new TranslationHttpError('Impossibile tradurre questo contenuto in automatico.', false);
      }
      const data = (await res.json()) as unknown;
      if (!Array.isArray(data) || !Array.isArray(data[0])) {
        return coreText;
      }
      let translated = '';
      for (const piece of data[0]) {
        if (Array.isArray(piece) && typeof piece[0] === 'string') {
          translated += piece[0];
        }
      }
      return translated || coreText;
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') throw err;
      const isRetryable = err instanceof TranslationHttpError ? err.retryable : true;
      if (!isRetryable || attempt === MAX_RETRIES) {
        if (err instanceof TranslationHttpError) throw err;
        throw new Error('Errore di rete durante la traduzione. Controlla la connessione.');
      }
      await sleep(600 * (attempt + 1), signal);
    }
  }
  return coreText;
}

export async function translateTextClient(
  text: string,
  targetLang = 'it',
  sourceLang = 'auto',
  signal?: AbortSignal,
): Promise<string> {
  if (!text || !text.trim()) return text;
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new Error('Sei offline: traduzione disponibile solo per gli articoli già salvati.');
  }

  const chunks = splitTextForTranslation(text);
  const translatedParts: string[] = [];

  for (let i = 0; i < chunks.length; i += 1) {
    if (signal?.aborted) throw createAbortError();
    if (i > 0) await sleep(CHUNK_PAUSE_MS, signal);

    const chunk = chunks[i];
    const match = /^(\s*)([\s\S]*?)(\s*)$/.exec(chunk);
    const leading = match?.[1] ?? '';
    const core = match?.[2] ?? chunk;
    const trailing = match?.[3] ?? '';

    if (!core) {
      translatedParts.push(chunk);
      continue;
    }

    const translatedCore = await fetchSingleChunk(core, targetLang, sourceLang, signal);
    translatedParts.push(`${leading}${translatedCore}${trailing}`);
  }

  return translatedParts.join('') || text;
}
