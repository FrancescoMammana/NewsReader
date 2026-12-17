# NewsReader — RSS & News Reader PWA

[English](#english) | [Italiano](#italiano)

---

## English

A modern, responsive Progressive Web Application (PWA) built with **React**, **TypeScript**, **Tailwind CSS**, and **Express** to aggregate, read, translate, and listen to TuttoMercatoWeb and any external RSS/Atom feed with offline support and screen-off audio playback.

### Features & Operations
- **TuttoMercatoWeb & Universal RSS/Atom Feeds**: Browse built-in TuttoMercatoWeb sections (`Ultime TMW`, `Serie A`, `Estero`, `Serie B`, `Editoriali`) or add, rename, remove, and reorder any external RSS/Atom feed URL directly from **+** or **Settings**.
- **Responsive Split-View & Navigation**: Dual-pane feed + full article reader on desktop/tablet with expand/collapse toggle and navigation history stack, plus thumb-friendly stacked views on mobile.
- **Interactive Discussion & Comment Trees**: Automatically extracts nested comments from feeds (`<comments>`, `<wfw:commentRss>`, `<link rel="replies">`) and discussion threads with indented levels and per-branch or **Collapse all / Expand all** toggles.
- **One-Tap Italian Translation**: Translate foreign-language articles directly inside the reader (`Languages` button), toggle seamlessly between original and translated text, and save translations offline.
- **Unified Audio Mini-Player & Screen-Off Article Listening (Piper TTS IT/EN)**:
  - Tap the speaker icon in any article to generate or play a real `.wav` audio track powered server-side by **Piper neural TTS** in **Italian** (`it_IT-paola-medium`) or **English** (`en_US-lessac-medium`), chosen automatically from article language or translation state.
  - Plays through the same persistent bottom mini-player used for AI Podcasts with lock-screen `MediaSession` controls (`Play/Pause`, `±15s` seek, scrubbing, `1x / 1.25x / 1.5x` speed, `.wav` download, and quick **Open article** jump) so playback continues smoothly even with the smartphone screen turned off.
  - Caches the latest **25** generated article audio tracks in browser **IndexedDB** for instant offline replay, and automatically falls back to local device voices (`Web Speech API` with priority for Marmalade/Kokoro neural voices) when offline without cache, on other languages, or when the server is busy.
  - Server protections: binary and voice models download lazily on demand to `/tmp/piper-tts` (only the requested language is loaded), serialized through a single-worker FIFO queue with container free-memory checks and strict timeouts to stay safe inside Render Free's 512 MB RAM limit.
- **Italian AI Audio Podcast & Saved Episodes**: When `GEMINI_API_KEY` or `OPENAI_API_KEY` is configured on the server, generate an Italian multi-article audio roundup from any feed tab, jump to source articles from clickable segment chapters, inspect transcripts, replay saved episodes offline, and download episodes.
- **Article AI Q&A Assistant**: Floating assistant inside the article reader (`POST /api/gemini/qa`) to ask questions about the current article and explore details.
- **Automatic Offline Reading & Cache Management**: Automatically saves the latest 15 articles per updated feed, all Favorites, Podcast episodes, and recent article audio tracks in IndexedDB, with an instant offline status indicator per article and cache reset controls in Settings.
- **Search, Favorites, QR Sync & Filtering**: Filter articles in real time within the active feed or Favorites, manage bookmarks, export/import Favorites via JSON or QR code, hide unwanted stories by keywords, and block specific authors.
- **Typography, Themes & Reading Preferences**: Choose among 7 font families (`Roboto Slab`, `Ubuntu`, `Ubuntu Mono`, `Noto Serif`, `Exo 2`, `Atkinson Hyperlegible`, `System`), 5 reader text sizes, global text scale, 10 accent colors, Light/Dark/System mode, optional AMOLED True Black dark mode, date format (`Time ago` or full timestamps), compact/rich story cards, and mark-as-read on tap or scroll.
- **PWA Installable**: Installable on Android, iOS, and desktop browsers with offline shell caching and dynamic theme metadata.

### Server Configuration (AI)
Keep secrets out of Git (`.env` is gitignored; see `.env.example`):

```env
GEMINI_API_KEY=
OPENAI_API_KEY=
```

- **AI Provider Priority (Podcast & Q&A)**: If `GEMINI_API_KEY` is set, Google Gemini (`@google/genai`) takes priority and ignores `OPENAI_API_KEY`. Otherwise, `OPENAI_API_KEY` enables OpenAI-compatible endpoints (`openai`, e.g. OpenRouter). Defaults: Gemini (`gemini-3.1-flash-lite` + `gemini-3.8-flash-lite-tts` / `Kore` / `wav`); OpenRouter (`google/gemma-4-26b-a4b-it:free` + `hexgrad/kokoro-82m` / `if_sara` / `mp3`).
- **In-App Settings & Hybrid Persistence**: Model, voice, base URL, and format overrides live in **Settings -> Podcast e Assistente AI**, saved server-side (`data/ai-settings.json` or `AI_SETTINGS_PATH`) and synced with browser `localStorage` (`tmw_ai_settings_v1`).
- **Piper Article TTS (Zero-Config on Linux x64)**: Works out of the box with no API keys or environment variables required.
- **Render**: Add optional `GEMINI_API_KEY` or `OPENAI_API_KEY` in **Environment -> Environment Variables** and deploy with `npm run build` / `npm start`.

### Scripts
```bash
npm install        # Install dependencies
npm run dev        # Run Express + Vite dev server on port 3000
npm run build      # Build production frontend bundle
npm start          # Start production Express server
npm run lint       # Run ESLint across codebase
npm run typecheck  # Run TypeScript type check
```

---

## Italiano

Una Progressive Web Application (PWA) moderna e reattiva sviluppata con **React**, **TypeScript**, **Tailwind CSS** ed **Express** per aggregare, leggere, tradurre e ascoltare TuttoMercatoWeb e qualsiasi feed RSS/Atom esterno con lettura offline e audio attivo anche a schermo spento.

### Funzionalità e Operazioni Disponibili
- **TuttoMercatoWeb e Gestione Universale Feed RSS / Atom**: Sfoglia le sezioni integrate di TuttoMercatoWeb (`Ultime TMW`, `Serie A`, `Estero`, `Serie B`, `Editoriali`) oppure aggiungi, rinomina, rimuovi e riordina qualsiasi URL RSS o Atom dal pulsante **+** o dalle **Impostazioni**.
- **Vista Split-View Reattiva e Cronologia**: Doppia colonna elenco notizie + lettore articolo su desktop/tablet con pulsante espandi/ripristina e cronologia navigazione, e navigazione ottimizzata a schede su smartphone.
- **Albero Commenti e Discussioni Comprimibili**: Estrae automaticamente commenti nidificati da feed e discussioni (`<comments>`, `<wfw:commentRss>`, `<link rel="replies">`) con livelli indentati, apertura/chiusura per singolo ramo e pulsante **Comprimi tutto / Espandi tutto**.
- **Traduzione Istantanea in Italiano**: Traduci gli articoli in lingua straniera direttamente dal lettore (icona traduzione), alterna con un tocco testo originale e tradotto e salva la traduzione in locale per la lettura offline.
- **Mini-Player Audio Unificato e Ascolto Articoli a Schermo Spento (Piper TTS IT/EN)**:
  - Tocca l'icona altoparlante in qualsiasi articolo per generare o riprodurre una vera traccia audio `.wav` sintetizzata sul server con **Piper neurale** in **Italiano** (`it_IT-paola-medium`) o **Inglese** (`en_US-lessac-medium`), scelta automaticamente in base alla lingua dell'articolo o allo stato tradotto.
  - Utilizza lo **stesso mini-player inferiore** dei Podcast AI con controlli di sistema `MediaSession` su schermata di blocco (`Play/Pausa`, salti `±15s`, barra avanzamento, velocità `1x / 1.25x / 1.5x`, download `.wav` e salto rapido **Apri articolo**), continuando a riprodurre anche a schermo bloccato o mentre sfogli altri feed.
  - Salva automaticamente in **IndexedDB** gli ultimi **25** audio articolo generati per riascoltarli offline all'istante e passa automaticamente alla voce locale del dispositivo (`Web Speech API` con priorità a voci neurali locali come Marmalade/Kokoro) se sei offline senza cache, su altre lingue o se il server è occupato.
  - Protezioni server per Render Free (512 MB RAM): binario e modelli vocali vengono scaricati on-demand in `/tmp/piper-tts` (caricando solo la lingua richiesta), eseguiti in una coda FIFO a processo figlio singolo effimero con controllo RAM disponibile e timeout di sicurezza.
- **Podcast AI in Italiano e Archivio Episodi**: Quando `GEMINI_API_KEY` o `OPENAI_API_KEY` è configurata sul server, genera una rassegna audio AI in italiano per qualsiasi feed attivo, consulta la trascrizione, apri gli articoli citati nei capitoli, riascolta gli episodi salvati offline o scarica il file audio.
- **Assistente AI Q&A sugli Articoli**: Assistente flottante integrato nella vista articolo (`POST /api/gemini/qa`) per fare domande e chiedere approfondimenti sul contenuto letto.
- **Lettura Offline Automatica e Gestione Cache**: Memorizza in IndexedDB gli ultimi 15 articoli per ogni feed aggiornato, tutti i Preferiti, gli episodi Podcast e gli ultimi audio articolo, con icona di stato offline su ogni scheda e pulizia dati nelle Impostazioni.
- **Ricerca Istantanea, Preferiti, Export QR e Filtri**: Cerca in tempo reale dentro il feed attivo o nei Preferiti, salva articoli preferiti, esporta/importa i segnalibri via JSON o QR Code, nascondi notizie per parole chiave e blocca autori indesiderati.
- **Tipografia, Temi e Preferenze di Lettura**: Scegli tra 7 font (`Roboto Slab`, `Ubuntu`, `Ubuntu Mono`, `Noto Serif`, `Exo 2`, `Atkinson Hyperlegible`, `System`), 5 dimensioni articolo, scala testo globale, 10 colori di accento, tema Chiaro / Scuro / Sistema, modalità Vero Nero AMOLED, formato data, card compatte o estese e segnatura automatica letti al tocco o allo scorrimento.
- **Installabile come PWA**: Installabile su Android, iOS e desktop come app nativa con caching offline della shell e tema dinamico.

### Configurazione Server (AI)
Non inserire mai le chiavi API su Git (`.env` è ignorato da Git; `.env.example` funge da modello):

```env
GEMINI_API_KEY=
OPENAI_API_KEY=
```

- **Precedenza Provider AI (Podcast e Q&A)**: Se `GEMINI_API_KEY` è valorizzata, il server usa Google Gemini (`@google/genai`) ignorando `OPENAI_API_KEY`. Altrimenti, `OPENAI_API_KEY` attiva il provider OpenAI-compatible (`openai`, es. OpenRouter). Default integrati: Gemini (`gemini-3.1-flash-lite` + `gemini-3.8-flash-lite-tts`, voce `Kore`, `wav`); OpenRouter (`google/gemma-4-26b-a4b-it:free` + `hexgrad/kokoro-82m`, voce `if_sara`, `mp3`).
- **Impostazioni in App e Persistenza Ibrida**: Modelli, voce, Base URL e formato audio si regolano in **Impostazioni -> Podcast e Assistente AI**, salvati su server (`data/ai-settings.json` o `AI_SETTINGS_PATH`) e sincronizzati con il browser (`tmw_ai_settings_v1`).
- **Piper TTS Articoli (Zero-Config su Linux x64)**: Funziona subito senza alcuna chiave API né variabili d'ambiente aggiuntive.
- **Render**: Aggiungi eventualmente `GEMINI_API_KEY` o `OPENAI_API_KEY` in **Environment -> Environment Variables** ed esegui il deploy con `npm run build` / `npm start`.

### Comandi Disponibili
```bash
npm install        # Installa le dipendenze
npm run dev        # Avvia Express + Vite in sviluppo sulla porta 3000
npm run build      # Compila il bundle frontend di produzione
npm start          # Avvia il server Express di produzione
npm run lint       # Verifica regole ESLint su tutto il progetto
npm run typecheck  # Verifica tipi TypeScript
```
