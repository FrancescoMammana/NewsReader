import type { Story } from '../types/tmw';
import { getReadableUrl } from '../utils/formatting';
import { offlineDb } from './offlineDb';

export type PiperLang = 'it' | 'en';

export function prepareArticleSpeechText(article: Pick<Story, 'title' | 'subtitle' | 'text'>): string {
  return [article.title, article.subtitle, article.text]
    .filter((part): part is string => Boolean(part && part.trim()))
    .map((part) => {
      const t = part.trim();
      return /[.!?…]$/.test(t) ? t : `${t}.`;
    })
    .join(' ')
    .replace(/<pre><code>[\s\S]*?<\/code><\/pre>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\(\s*https?:\/\/\S+\s*\)/g, '')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;|&gt;/gi, ' ')
    .replace(/\[\d+\]/g, '')
    .replace(/\s+[—–-]\s+/g, ', ')
    .replace(/[*`>#_]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function detectArticleSpeechLang(
  article: Pick<Story, 'title' | 'text'>,
  isTranslated: boolean,
): { speechLang: string; piperLang: PiperLang | null } {
  if (isTranslated) return { speechLang: 'it-IT', piperLang: 'it' };
  const sample = `${article.title || ''} ${article.text || ''}`.toLowerCase();
  const itHits = (
    sample.match(/\b(che|della|degli|dello|delle|nel|nella|con|per|sono|anche|come|sul|sulla)\b/g) ?? []
  ).length;
  if (itHits >= 2) return { speechLang: 'it-IT', piperLang: 'it' };
  const esHits = (
    sample.match(/\b(que|los|las|para|con|una|por|sobre|como)\b/g) ?? []
  ).length;
  if (esHits >= 3) return { speechLang: 'es-ES', piperLang: null };
  const frHits = (
    sample.match(/\b(les|des|une|pour|dans|avec|est|sur|qui)\b/g) ?? []
  ).length;
  if (frHits >= 3) return { speechLang: 'fr-FR', piperLang: null };
  const deHits = (
    sample.match(/\b(der|die|das|und|mit|für|auf|ist|nicht)\b/g) ?? []
  ).length;
  if (deHits >= 3) return { speechLang: 'de-DE', piperLang: null };
  const enHits = (
    sample.match(/\b(the|and|with|for|that|from|this|have|are)\b/g) ?? []
  ).length;
  if (enHits >= 2) return { speechLang: 'en-US', piperLang: 'en' };
  return { speechLang: 'it-IT', piperLang: 'it' };
}

function shortTextHash(text: string): string {
  let h = 2166136261;
  const step = Math.max(1, Math.floor(text.length / 400));
  for (let i = 0; i < text.length; i += step) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `${(h >>> 0).toString(36)}-${text.length}`;
}

export function buildArticleAudioCacheKey(articleId: number, lang: PiperLang, text: string): string {
  return `${articleId}:${lang}:${shortTextHash(text)}`;
}

export class PiperFallbackError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PiperFallbackError';
  }
}

export async function fetchOrCacheArticleAudio(params: {
  article: Story;
  lang: PiperLang;
  text: string;
  signal?: AbortSignal;
}): Promise<{ audioBlob: Blob; cacheKey: string; fromCache: boolean }> {
  const { article, lang, text, signal } = params;
  const cacheKey = buildArticleAudioCacheKey(article.id, lang, text);

  const cached = await offlineDb.getArticleAudio(cacheKey);
  if (cached?.audioBlob && cached.audioBlob.size > 0) {
    return { audioBlob: cached.audioBlob, cacheKey, fromCache: true };
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new PiperFallbackError('Offline: audio non salvato in cache, uso voce locale.');
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 90_000);
  const onParentAbort = () => controller.abort();
  signal?.addEventListener('abort', onParentAbort, { once: true });

  try {
    const res = await fetch('/api/tts/synthesize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, lang }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const payload = (await res.json().catch(() => null)) as { error?: string } | null;
      throw new PiperFallbackError(
        payload?.error || `Sintesi server non disponibile (HTTP ${res.status}).`,
      );
    }

    const audioBlob = await res.blob();
    if (!audioBlob || audioBlob.size < 44) {
      throw new PiperFallbackError('Audio vuoto restituito dal server.');
    }

    await offlineDb.saveArticleAudio({
      key: cacheKey,
      articleId: article.id,
      lang,
      title: article.title || 'Articolo',
      domain: getReadableUrl(article.url) || article.category || 'News Reader',
      audioBlob,
      savedAt: Date.now(),
    });

    return { audioBlob, cacheKey, fromCache: false };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError' && signal?.aborted) {
      throw err;
    }
    if (err instanceof PiperFallbackError) throw err;
    const msg = err instanceof Error ? err.message : 'Sintesi Piper non raggiungibile.';
    throw new PiperFallbackError(msg);
  } finally {
    clearTimeout(timeoutId);
    signal?.removeEventListener('abort', onParentAbort);
  }
}
