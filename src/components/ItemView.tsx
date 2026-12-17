import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import {
  FONT_SIZE_OPTIONS,
  type Comment,
  type FontSizeOption,
  type ItemScreenArgs,
  type Story,
} from '../types/tmw';
import { useLibrary, useNavigation, usePodcast, usePreferences, useToasts } from '../context/AppContext';
import { useArticleLoader } from '../hooks/useArticleLoader';
import {
  detectArticleSpeechLang,
  fetchOrCacheArticleAudio,
  prepareArticleSpeechText,
} from '../services/articleTts';
import { formatTimestamp, getReadableUrl } from '../utils/formatting';
import { translateTextClient } from '../services/translator';
import { ArticleAiAssistant } from './ArticleAiAssistant';
import { CommentTile } from './CommentTile';
import { ItemText } from './ItemText';
import { ItemToolbar } from './ItemToolbar';

interface ItemViewProps {
  args: ItemScreenArgs;
  isSplitView: boolean;
}

function splitIntoSpeechChunks(cleanText: string): string[] {
  if (!cleanText) return [];
  const sentences = cleanText.split(/(?<=[^A-Z0-9][.!?]|[.!?]{2,})\s+/);
  const chunks: string[] = [];
  let current = '';
  const pushPiece = (piece: string) => {
    if ((current + ' ' + piece).trim().length > 360 && current) {
      chunks.push(current);
      current = piece;
    } else {
      current = current ? `${current} ${piece}` : piece;
    }
  };
  for (const s of sentences) {
    const piece = s.trim();
    if (!piece) continue;
    if (piece.length <= 340) {
      pushPiece(piece);
      continue;
    }
    const clauses = piece.split(/(?<=[,;:])\s+/);
    for (const clause of clauses) {
      if (clause.length <= 340) {
        pushPiece(clause);
      } else {
        for (const word of clause.split(' ')) {
          if (word) pushPiece(word);
        }
      }
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

export const ItemView: React.FC<ItemViewProps> = ({ args, isSplitView }) => {
  const { preferences, updatePreference, accentHex } = usePreferences();
  const { showToast } = useToasts();
  const { isFav, toggleFav, isOfflineCached, cacheArticleOffline } = useLibrary();
  const { activeArticleAudio, playArticleAudio, closePodcastPlayer } = usePodcast();
  const {
    openItem,
    goBackItem,
    closeItem,
    itemHistoryStack,
    splitViewExpanded,
    setSplitViewExpanded,
  } = useNavigation();

  const scrollContainerRef = useRef<HTMLDivElement>(null);

  const { article: rawArticle, loading, imgFailed, setImgFailed, reloadArticle } = useArticleLoader({
    item: args.item,
    cacheArticleOffline,
  });

  const [translated, setTranslated] = useState(false);
  const [translating, setTranslating] = useState(false);
  const [translatedArticle, setTranslatedArticle] = useState<Story | null>(null);
  const [localSpeaking, setLocalSpeaking] = useState(false);
  const [audioLoading, setAudioLoading] = useState(false);
  const [collapsedCommentIds, setCollapsedCommentIds] = useState<Set<number>>(() => new Set());
  const speechSessionRef = useRef(0);
  const activeUtterancesRef = useRef<SpeechSynthesisUtterance[]>([]);
  const audioAbortRef = useRef<AbortController | null>(null);
  const translateAbortRef = useRef<AbortController | null>(null);
  const localSpeechSupported =
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof SpeechSynthesisUtterance !== 'undefined';

  const stopLocalSpeech = () => {
    speechSessionRef.current += 1;
    activeUtterancesRef.current = [];
    if (localSpeechSupported) {
      window.speechSynthesis.cancel();
    }
    setLocalSpeaking(false);
  };

  const stopPendingAudio = () => {
    audioAbortRef.current?.abort();
    audioAbortRef.current = null;
    setAudioLoading(false);
  };

  useEffect(() => {
    stopLocalSpeech();
    stopPendingAudio();
    translateAbortRef.current?.abort();
    translateAbortRef.current = null;
    setTranslating(false);
    setTranslated(false);
    setTranslatedArticle(null);
    setCollapsedCommentIds(new Set());
    scrollContainerRef.current?.scrollTo({ top: 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [args]);

  useEffect(() => {
    if (rawArticle.translatedIt) {
      setTranslatedArticle({
        ...rawArticle,
        title: rawArticle.translatedIt.title || rawArticle.title,
        subtitle: rawArticle.translatedIt.subtitle ?? rawArticle.subtitle,
        text: rawArticle.translatedIt.text || rawArticle.text,
      });
    }
  }, [rawArticle]);

  useEffect(() => {
    if (localSpeechSupported) {
      window.speechSynthesis.getVoices();
    }
    return () => {
      translateAbortRef.current?.abort();
      audioAbortRef.current?.abort();
      speechSessionRef.current += 1;
      activeUtterancesRef.current = [];
      if (localSpeechSupported) {
        window.speechSynthesis.cancel();
      }
    };
  }, [localSpeechSupported]);

  const article = translated && translatedArticle ? translatedArticle : rawArticle;
  const isPlayingInPlayer = activeArticleAudio?.story.id === rawArticle.id;
  const speaking = localSpeaking || isPlayingInPlayer;

  const startLocalSpeech = (cleanText: string, lang: string) => {
    if (!localSpeechSupported) {
      showToast('Sintesi vocale locale non supportata su questo browser.', { variant: 'error' });
      return;
    }
    const chunks = splitIntoSpeechChunks(cleanText);
    if (chunks.length === 0) {
      showToast('Nessun testo da leggere ad alta voce');
      return;
    }

    const synth = window.speechSynthesis;
    if (synth.speaking || synth.pending) synth.cancel();
    if (synth.paused) synth.resume();

    const sessionId = speechSessionRef.current + 1;
    speechSessionRef.current = sessionId;
    setLocalSpeaking(true);

    let idx = 0;
    let activeCount = 0;
    let anySpoken = false;
    let candidateIdx = 0;
    const formatSpeechError = (code?: string, hasVoices = true) => {
      if (code === 'not-allowed') {
        return 'Lettura vocale bloccata dal browser o dall\'anteprima: prova ad aprire in una scheda dedicata.';
      }
      if (code === 'synthesis-unavailable' || code === 'audio-hardware') {
        return 'Sintesi vocale non disponibile su questo dispositivo o browser.';
      }
      if (code === 'synthesis-failed') {
        return hasVoices
          ? 'Motore vocale del dispositivo non riuscito (synthesis-failed): verifica Servizi vocali di Google nelle impostazioni Android.'
          : 'Nessuna voce di sintesi attiva in questo browser/dispositivo (synthesis-failed).';
      }
      if (code === 'language-unavailable' || code === 'voice-unavailable') {
        return 'Voce locale richiesta non installata su questo dispositivo.';
      }
      if (code === 'network') {
        return 'Servizio vocale di rete non raggiungibile.';
      }
      return `Impossibile avviare la lettura vocale${code ? ` (${code})` : ''}.`;
    };
    const voices = synth.getVoices();
    const prefix = lang.split('-')[0].toLowerCase();
    const scoreVoice = (v: SpeechSynthesisVoice) => {
      let score = v.localService ? 100 : 0;
      if (v.lang.toLowerCase() === lang.toLowerCase()) score += 25;
      if (/marmalade|kokoro|pocket|kyutai|sherpa|piper/i.test(v.name)) score += 35;
      if (/natural|neural|enhanced|premium|wavenet|eloquence|siri/i.test(v.name)) score += 20;
      if (/google|microsoft|alice|federica|luca|paola|elsa|isabella|cosimo/i.test(v.name)) score += 12;
      if (/espeak|pico|flite|festival/i.test(v.name)) score -= 30;
      if (v.default) score += 15;
      return score;
    };
    const matchedVoices = voices
      .filter((v) => v.lang.toLowerCase().startsWith(prefix))
      .sort((a, b) => scoreVoice(b) - scoreVoice(a));
    const candidates: Array<{ voice: SpeechSynthesisVoice | null; useLang: boolean }> = [
      ...matchedVoices.map((voice) => ({ voice, useLang: true })),
      { voice: null, useLang: true },
      { voice: null, useLang: false },
    ];

    const releaseUtterance = (u: SpeechSynthesisUtterance) => {
      activeUtterancesRef.current = activeUtterancesRef.current.filter((item) => item !== u);
      activeCount = Math.max(0, activeCount - 1);
    };

    const fillLookahead = () => {
      const targetBuffer = anySpoken ? 2 : 1;
      while (activeCount < targetBuffer && idx < chunks.length) {
        enqueueNext();
      }
      if (activeCount === 0 && idx >= chunks.length) {
        activeUtterancesRef.current = [];
        setLocalSpeaking(false);
        if (!anySpoken) {
          showToast('Impossibile avviare la lettura vocale.', { variant: 'error' });
        }
      }
    };

    const enqueueNext = () => {
      if (speechSessionRef.current !== sessionId || idx >= chunks.length) return;
      const candidate = candidates[candidateIdx] ?? { voice: null, useLang: false };
      const utterance = new SpeechSynthesisUtterance(chunks[idx]);
      if (candidate.useLang) utterance.lang = lang;
      if (candidate.voice) utterance.voice = candidate.voice;
      const isNeuralEngineVoice = Boolean(
        candidate.voice && /marmalade|kokoro|pocket|kyutai/i.test(candidate.voice.name),
      );
      utterance.rate = isNeuralEngineVoice ? 1.0 : 1.06;
      utterance.pitch = isNeuralEngineVoice ? 1.0 : 0.97;

      activeUtterancesRef.current.push(utterance);
      activeCount += 1;
      idx += 1;

      utterance.onstart = () => {
        if (speechSessionRef.current !== sessionId) return;
        anySpoken = true;
        fillLookahead();
      };
      utterance.onend = () => {
        if (speechSessionRef.current !== sessionId) return;
        anySpoken = true;
        releaseUtterance(utterance);
        fillLookahead();
      };
      utterance.onerror = (ev) => {
        if (speechSessionRef.current !== sessionId) return;
        releaseUtterance(utterance);
        const code = (ev as SpeechSynthesisErrorEvent | undefined)?.error;
        if (code === 'canceled' || code === 'interrupted') {
          activeUtterancesRef.current = [];
          setLocalSpeaking(false);
          return;
        }
        if (!anySpoken) {
          if (
            candidateIdx + 1 < candidates.length &&
            code !== 'not-allowed' &&
            code !== 'synthesis-unavailable' &&
            code !== 'audio-hardware'
          ) {
            candidateIdx += 1;
            idx = 0;
            activeCount = 0;
            activeUtterancesRef.current = [];
            if (synth.speaking || synth.pending) synth.cancel();
            fillLookahead();
            return;
          }
          activeUtterancesRef.current = [];
          setLocalSpeaking(false);
          showToast(formatSpeechError(code, voices.length > 0), { variant: 'error' });
          return;
        }
        fillLookahead();
      };
      synth.speak(utterance);
    };

    fillLookahead();
  };

  const handleToggleSpeak = async () => {
    if (audioLoading) {
      stopPendingAudio();
      return;
    }
    if (isPlayingInPlayer) {
      closePodcastPlayer();
      return;
    }
    if (localSpeaking) {
      stopLocalSpeech();
      return;
    }

    const cleanText = prepareArticleSpeechText(article);
    if (!cleanText) {
      showToast('Nessun testo da leggere ad alta voce');
      return;
    }

    const { speechLang, piperLang } = detectArticleSpeechLang(
      article,
      translated && Boolean(translatedArticle),
    );

    if (!piperLang) {
      startLocalSpeech(cleanText, speechLang);
      return;
    }

    const controller = new AbortController();
    audioAbortRef.current = controller;
    setAudioLoading(true);

    try {
      const { audioBlob, cacheKey } = await fetchOrCacheArticleAudio({
        article,
        lang: piperLang,
        text: cleanText,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;

      playArticleAudio({
        cacheKey,
        story: rawArticle,
        title: article.title || 'Articolo',
        domain: getReadableUrl(article.url) || article.category || 'News Reader',
        lang: piperLang,
        audioBlob,
        generatedAt: Date.now(),
      });
    } catch (err) {
      if (controller.signal.aborted) return;
      if (localSpeechSupported) {
        const reason =
          err instanceof Error && err.message
            ? err.message
            : 'Audio server non disponibile: uso voce locale.';
        showToast(reason);
        startLocalSpeech(cleanText, speechLang);
      } else {
        showToast('Impossibile generare l\'audio dell\'articolo.', { variant: 'error' });
      }
    } finally {
      if (audioAbortRef.current === controller) {
        audioAbortRef.current = null;
        setAudioLoading(false);
      }
    }
  };

  const handleToggleTranslate = async () => {
    if (audioLoading) stopPendingAudio();
    if (localSpeaking) stopLocalSpeech();
    if (isPlayingInPlayer) closePodcastPlayer();
    if (translating) return;
    if (translated) {
      setTranslated(false);
      return;
    }
    if (translatedArticle) {
      setTranslated(true);
      return;
    }

    translateAbortRef.current?.abort();
    const controller = new AbortController();
    translateAbortRef.current = controller;

    setTranslating(true);
    try {
      const title = rawArticle.title
        ? await translateTextClient(rawArticle.title, 'it', 'auto', controller.signal)
        : '';
      const subtitle = rawArticle.subtitle
        ? await translateTextClient(rawArticle.subtitle, 'it', 'auto', controller.signal)
        : '';
      const text = rawArticle.text
        ? await translateTextClient(rawArticle.text, 'it', 'auto', controller.signal)
        : '';

      if (controller.signal.aborted) return;

      const translatedIt = {
        title: title || rawArticle.title,
        ...(subtitle || rawArticle.subtitle
          ? { subtitle: subtitle || rawArticle.subtitle }
          : {}),
        text: text || rawArticle.text,
      };
      const translatedObj: Story = {
        ...rawArticle,
        ...translatedIt,
        translatedIt,
      };

      setTranslatedArticle(translatedObj);
      setTranslated(true);
      void cacheArticleOffline({ ...rawArticle, translatedIt });
      showToast('Articolo tradotto in italiano', { variant: 'success' });
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'Impossibile tradurre l\'articolo in automatico.';
      showToast(msg, { variant: 'error' });
    } finally {
      if (translateAbortRef.current === controller) {
        translateAbortRef.current = null;
        setTranslating(false);
      }
    }
  };

  const activeFontSizePx = useMemo(() => {
    return FONT_SIZE_OPTIONS.find((f) => f.id === preferences.fontSize)?.px ?? 15;
  }, [preferences.fontSize]);

  const comments = useMemo(() => rawArticle.comments ?? [], [rawArticle.comments]);

  const visibleComments = useMemo(() => {
    if (comments.length === 0) return [];
    const rows: Array<{
      comment: Comment;
      index: number;
      isCollapsed: boolean;
      collapsedCount: number;
    }> = [];
    let i = 0;
    while (i < comments.length) {
      const current = comments[i];
      const currentLevel = Math.max(0, current.level || 0);
      const isCollapsed = collapsedCommentIds.has(current.id);
      if (!isCollapsed) {
        rows.push({ comment: current, index: i, isCollapsed: false, collapsedCount: 0 });
        i += 1;
        continue;
      }
      let j = i + 1;
      while (j < comments.length && Math.max(0, comments[j].level || 0) > currentLevel) {
        j += 1;
      }
      rows.push({
        comment: current,
        index: i,
        isCollapsed: true,
        collapsedCount: j - i - 1,
      });
      i = j;
    }
    return rows;
  }, [comments, collapsedCommentIds]);

  const rootCommentIds = useMemo(
    () => comments.filter((c) => Math.max(0, c.level || 0) === 0).map((c) => c.id),
    [comments],
  );
  const allRootsCollapsed =
    rootCommentIds.length > 0 && rootCommentIds.every((id) => collapsedCommentIds.has(id));

  const toggleCommentCollapse = (commentId: number) => {
    setCollapsedCommentIds((prev) => {
      const next = new Set(prev);
      if (next.has(commentId)) {
        next.delete(commentId);
      } else {
        next.add(commentId);
      }
      return next;
    });
  };

  const toggleAllRootsCollapse = () => {
    if (allRootsCollapsed) {
      setCollapsedCommentIds(new Set());
    } else {
      setCollapsedCommentIds(new Set(rootCommentIds));
    }
  };

  const domain = getReadableUrl(article.url);
  const commentsDomain = getReadableUrl(rawArticle.commentsUrl);
  const faved = isFav(article.id);
  const offlineReady = isOfflineCached(article.id, article.url);

  const handleShare = async () => {
    const shareUrl = article.url || window.location.href;
    const shareData = {
      title: article.title || 'News Reader',
      text: article.subtitle || article.title || undefined,
      url: shareUrl,
    };

    if (
      typeof navigator !== 'undefined' &&
      typeof navigator.share === 'function' &&
      (!navigator.canShare || navigator.canShare(shareData))
    ) {
      try {
        await navigator.share(shareData);
        return;
      } catch (err: unknown) {
        if (err instanceof Error && err.name === 'AbortError') {
          return;
        }
      }
    }

    try {
      await navigator.clipboard.writeText(shareUrl);
      showToast('Link copiato negli appunti');
    } catch {
      showToast('Impossibile condividere il link', { variant: 'error' });
    }
  };

  return (
    <div className="relative flex flex-col h-full bg-white dark:bg-neutral-950">
      <ItemToolbar
        isSplitView={isSplitView}
        historyCount={itemHistoryStack.length}
        splitViewExpanded={splitViewExpanded}
        onToggleExpand={() => setSplitViewExpanded(!splitViewExpanded)}
        onBack={() => (itemHistoryStack.length > 1 ? goBackItem() : closeItem())}
        fontSize={preferences.fontSize}
        onSelectFontSize={(size: FontSizeOption) => updatePreference('fontSize', size)}
        translated={translated}
        onToggleTranslate={() => void handleToggleTranslate()}
        translating={translating}
        speechSupported={true}
        speaking={speaking}
        audioLoading={audioLoading}
        onToggleSpeak={() => void handleToggleSpeak()}
        faved={faved}
        onToggleFav={() => toggleFav(rawArticle)}
        onShare={handleShare}
        loading={loading}
        onReload={() => void reloadArticle()}
        offlineReady={offlineReady}
        accentHex={accentHex}
      />

      {/* Main Scrollable Article */}
      <div ref={scrollContainerRef} className="flex-1 overflow-y-auto pb-20">
        <div className="max-w-3xl mx-auto px-4 py-4 border-b border-neutral-200 dark:border-neutral-800">
          <div className="flex items-center justify-between text-xs mb-2.5 gap-2">
            <div className="flex items-center gap-2 min-w-0">
              {article.category && (
                <span
                  className="px-2 py-0.5 rounded font-semibold uppercase tracking-wide text-[11px]"
                  style={{ backgroundColor: 'var(--tmw-accent-soft)', color: accentHex }}
                >
                  {article.category}
                </span>
              )}
              {article.label && (
                <span className="text-neutral-500 dark:text-neutral-400 font-medium">
                  {article.label}
                </span>
              )}
              <span className="font-medium text-neutral-700 dark:text-neutral-300 truncate">
                {article.by || 'Redazione'}
              </span>
            </div>
            <span className="text-neutral-500 dark:text-neutral-400 tabular-nums shrink-0">
              {formatTimestamp(article.time, preferences.dateFormat)}
            </span>
          </div>

          {article.title && (
            <h1
              className="font-bold text-neutral-900 dark:text-neutral-100 leading-snug mb-2"
              style={{ fontSize: `${activeFontSizePx + 5}px` }}
            >
              {article.title}
            </h1>
          )}

          {article.subtitle && (
            <p
              className="text-neutral-600 dark:text-neutral-300 font-medium leading-snug mb-3"
              style={{ fontSize: `${activeFontSizePx}px` }}
            >
              {article.subtitle}
            </p>
          )}

          {article.image && !imgFailed && (
            <div className="my-3 rounded-lg overflow-hidden border border-neutral-200 dark:border-neutral-800 bg-neutral-100 dark:bg-neutral-900 max-h-80">
              <img
                src={article.image}
                alt={article.title}
                referrerPolicy="no-referrer"
                onError={() => setImgFailed(true)}
                className="w-full h-full max-h-80 object-cover"
              />
            </div>
          )}

          {loading && !article.text && (
            <div className="py-10 text-center text-sm text-neutral-500">
              Caricamento articolo completo...
            </div>
          )}

          {article.text && (
            <div className="mt-4">
              <ItemText
                text={article.text}
                fontSizePx={activeFontSizePx}
                className="text-neutral-800 dark:text-neutral-200"
              />
            </div>
          )}

          {article.url && (
            <div className="mt-5 pt-3 border-t border-neutral-100 dark:border-neutral-900 flex items-center justify-between text-xs text-neutral-500">
              <span>Fonte: {domain || 'fonte originale'}</span>
              <a
                href={article.url}
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium hover:underline flex items-center gap-1"
                style={{ color: accentHex }}
              >
                <span>Leggi su {domain || 'sito originale'}</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          )}
        </div>

        {/* Discussion / Forum Replies */}
        {loading && comments.length === 0 && rawArticle.commentsUrl && (
          <div className="max-w-3xl mx-auto px-4 py-4 text-xs text-neutral-500 dark:text-neutral-400">
            Caricamento risposte della discussione...
          </div>
        )}

        {comments.length > 0 && (
          <div className="max-w-3xl mx-auto border-b border-neutral-200 dark:border-neutral-800">
            <div className="px-4 py-3 border-b border-neutral-200/80 dark:border-neutral-800/80 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-neutral-700 dark:text-neutral-200 min-w-0">
                <span>Discussione</span>
                <span aria-hidden="true" className="text-neutral-400">
                  ·
                </span>
                <span className="text-neutral-500 dark:text-neutral-400 font-medium tabular-nums">
                  {comments.length} {comments.length === 1 ? 'risposta' : 'risposte'}
                </span>
              </div>
              <div className="flex items-center gap-3 shrink-0 text-xs">
                {rawArticle.commentsUrl && rawArticle.commentsUrl !== rawArticle.url && (
                  <a
                    href={rawArticle.commentsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-medium hover:underline flex items-center gap-1 whitespace-nowrap shrink-0"
                    style={{ color: accentHex }}
                  >
                    <span>Apri su {commentsDomain || 'forum'}</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
                {rootCommentIds.length > 1 && (
                  <button
                    type="button"
                    onClick={toggleAllRootsCollapse}
                    className="font-medium text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100 whitespace-nowrap shrink-0 transition-colors"
                  >
                    {allRootsCollapsed ? 'Espandi tutto' : 'Comprimi tutto'}
                  </button>
                )}
              </div>
            </div>

            <div>
              {visibleComments.map(({ comment, index, isCollapsed, collapsedCount }) => (
                <CommentTile
                  key={comment.id}
                  comment={comment}
                  index={index}
                  isCollapsed={isCollapsed}
                  collapsedCount={collapsedCount}
                  fontSizePx={activeFontSizePx}
                  onToggleCollapse={() => toggleCommentCollapse(comment.id)}
                />
              ))}
            </div>
          </div>
        )}

        {/* Related Articles */}
        {article.related && article.related.length > 0 && (
          <div className="max-w-3xl mx-auto px-4 py-4">
            <h2 className="text-xs font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 mb-2.5">
              Notizie correlate
            </h2>
            <div className="divide-y divide-neutral-200/70 dark:divide-neutral-800/80 rounded-lg border border-neutral-200 dark:border-neutral-800 overflow-hidden">
              {article.related.slice(0, 6).map((rel) => (
                <button
                  key={rel.id}
                  type="button"
                  onClick={() => openItem({ item: rel }, true)}
                  className="w-full px-3 py-2.5 text-left hover:bg-neutral-50 dark:hover:bg-neutral-900/60 flex items-center justify-between gap-3 transition-colors"
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold text-neutral-900 dark:text-neutral-100 line-clamp-2">
                      {rel.title}
                    </div>
                    <div className="text-[11px] text-neutral-500 mt-0.5">{rel.category}</div>
                  </div>
                  {rel.image && (
                    <img
                      src={rel.image}
                      alt=""
                      referrerPolicy="no-referrer"
                      className="w-12 h-12 rounded object-cover shrink-0"
                    />
                  )}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      <ArticleAiAssistant article={article} />
    </div>
  );
};
