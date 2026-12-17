import express, { type Request, type Response } from 'express';
import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export type SupportedTtsLang = 'it' | 'en';

interface VoiceSpec {
  id: string;
  modelUrl: string;
  configUrl: string;
  minModelBytes: number;
}

const PIPER_BINARY_URL =
  'https://github.com/rhasspy/piper/releases/download/2023.11.14-2/piper_linux_x86_64.tar.gz';

export const PIPER_VOICES: Record<SupportedTtsLang, VoiceSpec> = {
  it: {
    id: 'it_IT-paola-medium',
    modelUrl:
      'https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/it/it_IT/paola/medium/it_IT-paola-medium.onnx?download=true',
    configUrl:
      'https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/it/it_IT/paola/medium/it_IT-paola-medium.onnx.json?download=true',
    minModelBytes: 25_000_000,
  },
  en: {
    id: 'en_US-lessac-medium',
    modelUrl:
      'https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/en/en_US/lessac/medium/en_US-lessac-medium.onnx?download=true',
    configUrl:
      'https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/en/en_US/lessac/medium/en_US-lessac-medium.onnx.json?download=true',
    minModelBytes: 25_000_000,
  },
};

export const MAX_TTS_TEXT_CHARS = 18_000;
const MAX_PENDING_QUEUE = 4;
const SYNTH_TIMEOUT_MS = 45_000;
const DOWNLOAD_TIMEOUT_MS = 90_000;
const MIN_HEADROOM_BYTES = 120 * 1024 * 1024;

export function resolveTtsLang(raw: unknown): SupportedTtsLang | null {
  if (typeof raw !== 'string') return null;
  const norm = raw.trim().toLowerCase().replace('_', '-');
  if (norm === 'it' || norm.startsWith('it-')) return 'it';
  if (norm === 'en' || norm.startsWith('en-')) return 'en';
  return null;
}

export function sanitizeTtsText(raw: string, maxChars = MAX_TTS_TEXT_CHARS): string {
  const cleaned = raw
    .replace(/<pre><code>[\s\S]*?<\/code><\/pre>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\(\s*https?:\/\/\S+\s*\)/g, '')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/\[\d+\]/g, '')
    .replace(/[*`>#_]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (cleaned.length <= maxChars) return cleaned;
  const sliced = cleaned.slice(0, maxChars);
  const lastSentence = Math.max(
    sliced.lastIndexOf('. '),
    sliced.lastIndexOf('! '),
    sliced.lastIndexOf('? '),
  );
  return (lastSentence > maxChars * 0.6 ? sliced.slice(0, lastSentence + 1) : sliced).trim();
}

export function getContainerFreeMemBytes(): number {
  const hostFree = os.freemem();
  try {
    const v2Max = fs.readFileSync('/sys/fs/cgroup/memory.max', 'utf8').trim();
    const v2Cur = fs.readFileSync('/sys/fs/cgroup/memory.current', 'utf8').trim();
    if (v2Max !== 'max') {
      const limit = Number(v2Max);
      const used = Number(v2Cur);
      if (Number.isFinite(limit) && Number.isFinite(used) && limit > 0) {
        return Math.max(0, Math.min(hostFree, limit - used));
      }
    }
  } catch {
    // Not cgroup v2 or restricted
  }
  try {
    const v1Limit = Number(fs.readFileSync('/sys/fs/cgroup/memory/memory.limit_in_bytes', 'utf8').trim());
    const v1Usage = Number(fs.readFileSync('/sys/fs/cgroup/memory/memory.usage_in_bytes', 'utf8').trim());
    if (Number.isFinite(v1Limit) && Number.isFinite(v1Usage) && v1Limit > 0 && v1Limit < 1e14) {
      return Math.max(0, Math.min(hostFree, v1Limit - v1Usage));
    }
  } catch {
    // Not cgroup v1
  }
  return hostFree;
}

export class TtsQueueBusyError extends Error {
  constructor(message = 'Sintesi vocale temporaneamente occupata, uso voce locale.') {
    super(message);
    this.name = 'TtsQueueBusyError';
  }
}

export class TtsUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TtsUnavailableError';
  }
}

export class SingleWorkerQueue {
  private readonly maxPending: number;
  private active = false;
  private pending: Array<{
    run: () => void;
    reject: (err: Error) => void;
    aborted: boolean;
  }> = [];

  constructor(maxPending = MAX_PENDING_QUEUE) {
    this.maxPending = maxPending;
  }

  stats() {
    return { active: this.active ? 1 : 0, pending: this.pending.length };
  }

  enqueue<T>(task: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (signal?.aborted) {
      return Promise.reject(new Error('Richiesta annullata.'));
    }
    if (this.active && this.pending.length >= this.maxPending) {
      return Promise.reject(new TtsQueueBusyError());
    }

    return new Promise<T>((resolve, reject) => {
      const entry = {
        aborted: false,
        reject,
        run: () => {
          if (entry.aborted) {
            this.drainNext();
            return;
          }
          task()
            .then(resolve, reject)
            .finally(() => this.drainNext());
        },
      };

      const onAbort = () => {
        entry.aborted = true;
        this.pending = this.pending.filter((item) => item !== entry);
        reject(new Error('Richiesta annullata dal client.'));
      };
      signal?.addEventListener('abort', onAbort, { once: true });

      const wrappedRun = entry.run;
      entry.run = () => {
        signal?.removeEventListener('abort', onAbort);
        wrappedRun();
      };

      if (!this.active) {
        this.active = true;
        entry.run();
      } else {
        this.pending.push(entry);
      }
    });
  }

  private drainNext(): void {
    const next = this.pending.shift();
    if (!next) {
      this.active = false;
      return;
    }
    next.run();
  }
}

function getBaseDir(): string {
  return path.resolve(os.tmpdir(), 'piper-tts');
}

function safeSubPath(baseDir: string, ...segments: string[]): string {
  const resolved = path.resolve(baseDir, ...segments);
  if (resolved !== baseDir && !resolved.startsWith(baseDir + path.sep)) {
    throw new Error('Percorso TTS non valido.');
  }
  return resolved;
}

function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
}

async function downloadFileStream(url: string, destPath: string, minBytes: number): Promise<void> {
  const partPath = `${destPath}.part-${crypto.randomUUID()}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DOWNLOAD_TIMEOUT_MS);

  try {
    const res = await fetch(url, {
      redirect: 'follow',
      signal: controller.signal,
      headers: { 'User-Agent': 'NewsReader-TTS/1.0' },
    });
    if (!res.ok || !res.body) {
      throw new TtsUnavailableError(`Download risorsa vocale fallito (HTTP ${res.status}).`);
    }

    ensureDir(path.dirname(destPath));
    const nodeStream = Readable.fromWeb(res.body as unknown as NodeReadableStream);
    await pipeline(nodeStream, fs.createWriteStream(partPath));

    const stat = fs.statSync(partPath);
    if (stat.size < minBytes) {
      throw new TtsUnavailableError('Risorsa vocale scaricata incompleta.');
    }
    fs.renameSync(partPath, destPath);
  } finally {
    clearTimeout(timer);
    if (fs.existsSync(partPath)) {
      try {
        fs.unlinkSync(partPath);
      } catch {
        // Ignore cleanup failure
      }
    }
  }
}

let binaryReadyPromise: Promise<string> | null = null;
const modelReadyPromises = new Map<SupportedTtsLang, Promise<string>>();

function getCachedBinaryPath(): string | null {
  const binPath = safeSubPath(getBaseDir(), 'bin', 'piper', 'piper');
  return fs.existsSync(binPath) ? binPath : null;
}

async function ensurePiperBinary(): Promise<string> {
  const existing = getCachedBinaryPath();
  if (existing) return existing;

  if (process.platform !== 'linux' || process.arch !== 'x64') {
    throw new TtsUnavailableError('Motore Piper nativo supportato solo su Linux x64.');
  }

  if (binaryReadyPromise) return binaryReadyPromise;

  binaryReadyPromise = (async () => {
    const baseDir = getBaseDir();
    const binDir = safeSubPath(baseDir, 'bin');
    const archivePath = safeSubPath(baseDir, `piper-${crypto.randomUUID()}.tar.gz`);
    const binPath = safeSubPath(binDir, 'piper', 'piper');

    try {
      await downloadFileStream(PIPER_BINARY_URL, archivePath, 5_000_000);
      ensureDir(binDir);
      await execFileAsync('tar', ['-xzf', archivePath, '-C', binDir], { timeout: 30_000 });
      if (!fs.existsSync(binPath)) {
        throw new TtsUnavailableError('Estrazione binario Piper non riuscita.');
      }
      fs.chmodSync(binPath, 0o755);
      return binPath;
    } finally {
      if (fs.existsSync(archivePath)) {
        try {
          fs.unlinkSync(archivePath);
        } catch {
          // Ignore cleanup
        }
      }
    }
  })().catch((err) => {
    binaryReadyPromise = null;
    throw err;
  });

  return binaryReadyPromise;
}

function isModelCached(lang: SupportedTtsLang): boolean {
  const spec = PIPER_VOICES[lang];
  const modelsDir = safeSubPath(getBaseDir(), 'models');
  const modelPath = safeSubPath(modelsDir, `${spec.id}.onnx`);
  const configPath = safeSubPath(modelsDir, `${spec.id}.onnx.json`);
  try {
    return (
      fs.existsSync(configPath) &&
      fs.existsSync(modelPath) &&
      fs.statSync(modelPath).size >= spec.minModelBytes
    );
  } catch {
    return false;
  }
}

async function ensureVoiceModel(lang: SupportedTtsLang): Promise<string> {
  const spec = PIPER_VOICES[lang];
  const modelsDir = safeSubPath(getBaseDir(), 'models');
  const modelPath = safeSubPath(modelsDir, `${spec.id}.onnx`);
  const configPath = safeSubPath(modelsDir, `${spec.id}.onnx.json`);

  if (isModelCached(lang)) return modelPath;

  const inflight = modelReadyPromises.get(lang);
  if (inflight) return inflight;

  const promise = (async () => {
    ensureDir(modelsDir);
    if (!fs.existsSync(configPath)) {
      await downloadFileStream(spec.configUrl, configPath, 200);
    }
    if (!fs.existsSync(modelPath) || fs.statSync(modelPath).size < spec.minModelBytes) {
      await downloadFileStream(spec.modelUrl, modelPath, spec.minModelBytes);
    }
    return modelPath;
  })().catch((err) => {
    modelReadyPromises.delete(lang);
    throw err;
  });

  modelReadyPromises.set(lang, promise);
  return promise;
}

async function runPiperProcess(
  binPath: string,
  modelPath: string,
  text: string,
  signal?: AbortSignal,
): Promise<Buffer> {
  const baseDir = getBaseDir();
  const outDir = safeSubPath(baseDir, 'tmp');
  ensureDir(outDir);
  const outPath = safeSubPath(outDir, `tts-${crypto.randomUUID()}.wav`);

  const binFolder = path.dirname(binPath);
  const ldPath = [binFolder, process.env.LD_LIBRARY_PATH].filter(Boolean).join(':');

  return await new Promise<Buffer>((resolve, reject) => {
    let settled = false;
    let killEscalation: NodeJS.Timeout | undefined;
    const stderrChunks: Buffer[] = [];

    const child = spawn(binPath, ['--model', modelPath, '--output_file', outPath], {
      cwd: binFolder,
      env: { ...process.env, LD_LIBRARY_PATH: ldPath },
      shell: false,
      stdio: ['pipe', 'ignore', 'pipe'],
    });

    const cleanupFile = () => {
      if (fs.existsSync(outPath)) {
        try {
          fs.unlinkSync(outPath);
        } catch {
          // Ignore cleanup
        }
      }
    };

    const stopChild = () => {
      try {
        if (!child.killed) child.kill('SIGTERM');
      } catch {
        // Ignore
      }
      killEscalation = setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch {
          // Ignore
        }
      }, 1000);
    };

    const timeout = setTimeout(() => {
      if (settled) return;
      settled = true;
      stopChild();
      cleanupFile();
      reject(new TtsUnavailableError('Timeout nella sintesi vocale Piper.'));
    }, SYNTH_TIMEOUT_MS);

    const onAbort = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      stopChild();
      cleanupFile();
      reject(new Error('Sintesi vocale annullata.'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderrChunks.length < 16) stderrChunks.push(chunk);
    });

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (killEscalation) clearTimeout(killEscalation);
      signal?.removeEventListener('abort', onAbort);
      cleanupFile();
      reject(new TtsUnavailableError(`Errore esecuzione Piper: ${err.message}`));
    });

    child.on('close', (code) => {
      if (killEscalation) clearTimeout(killEscalation);
      clearTimeout(timeout);
      signal?.removeEventListener('abort', onAbort);
      if (settled) return;
      settled = true;

      try {
        if (code !== 0 || !fs.existsSync(outPath)) {
          const stderrMsg = Buffer.concat(stderrChunks).toString('utf8').slice(0, 180).trim();
          reject(
            new TtsUnavailableError(
              `Piper terminato con codice ${code ?? 'null'}${stderrMsg ? `: ${stderrMsg}` : ''}`,
            ),
          );
          return;
        }
        const wav = fs.readFileSync(outPath);
        if (wav.length < 44) {
          reject(new TtsUnavailableError('File audio generato vuoto.'));
          return;
        }
        resolve(wav);
      } finally {
        cleanupFile();
      }
    });

    child.stdin?.end(`${text}\n`, 'utf8');
  });
}

const ttsQueue = new SingleWorkerQueue(MAX_PENDING_QUEUE);

export const ttsRouter = express.Router();

ttsRouter.get('/api/tts/status', (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const queueStats = ttsQueue.stats();
  res.json({
    engine: 'piper',
    supportedLangs: ['it', 'en'],
    binaryCached: Boolean(getCachedBinaryPath()),
    cachedModels: (['it', 'en'] as SupportedTtsLang[]).filter((lang) => isModelCached(lang)),
    active: queueStats.active,
    pending: queueStats.pending,
  });
});

ttsRouter.post('/api/tts/synthesize', async (req: Request, res: Response) => {
  const body = (req.body || {}) as { text?: unknown; lang?: unknown };
  const lang = resolveTtsLang(body.lang ?? 'it');
  if (!lang) {
    res.status(400).json({ error: 'Lingua non supportata da Piper su server (usa it oppure en).' });
    return;
  }

  const rawText = typeof body.text === 'string' ? body.text : '';
  const cleanText = sanitizeTtsText(rawText);
  if (!cleanText) {
    res.status(400).json({ error: 'Testo vuoto o non valido per la sintesi vocale.' });
    return;
  }

  const reqAbort = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) reqAbort.abort();
  });

  try {
    const wav = await ttsQueue.enqueue(async () => {
      if (getContainerFreeMemBytes() < MIN_HEADROOM_BYTES) {
        throw new TtsQueueBusyError('Memoria server insufficiente al momento, uso voce locale.');
      }
      const binPath = await ensurePiperBinary();
      const modelPath = await ensureVoiceModel(lang);
      return await runPiperProcess(binPath, modelPath, cleanText, reqAbort.signal);
    }, reqAbort.signal);

    if (reqAbort.signal.aborted || res.writableEnded) return;
    res.setHeader('Content-Type', 'audio/wav');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-TTS-Engine', 'piper');
    res.setHeader('X-TTS-Lang', lang);
    res.send(wav);
  } catch (err) {
    if (reqAbort.signal.aborted || res.writableEnded) return;
    if (err instanceof TtsQueueBusyError || err instanceof TtsUnavailableError) {
      res.status(503).json({ error: err.message });
      return;
    }
    const msg = err instanceof Error ? err.message : 'Errore sintesi vocale Piper.';
    res.status(500).json({ error: msg });
  }
});
