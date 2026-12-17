import assert from 'node:assert/strict';
import test from 'node:test';
import {
  resolveTtsLang,
  sanitizeTtsText,
  SingleWorkerQueue,
  TtsQueueBusyError,
} from './tts.ts';

test('resolveTtsLang accetta italiano e inglese e rifiuta altre lingue', () => {
  assert.equal(resolveTtsLang('it'), 'it');
  assert.equal(resolveTtsLang('it-IT'), 'it');
  assert.equal(resolveTtsLang('en'), 'en');
  assert.equal(resolveTtsLang('en-US'), 'en');
  assert.equal(resolveTtsLang('en_GB'), 'en');
  assert.equal(resolveTtsLang('es-ES'), null);
  assert.equal(resolveTtsLang('fr'), null);
  assert.equal(resolveTtsLang(undefined), null);
});

test('sanitizeTtsText rimuove HTML, URL e tronca in modo pulito sul confine di frase', () => {
  const dirty = '<p>Ciao <b>mondo</b> (https://example.com/a) [12].</p> <pre><code>x=1</code></pre>';
  assert.equal(sanitizeTtsText(dirty), 'Ciao mondo .');

  const longText = 'Prima frase breve. ' + 'Seconda frase lunga. '.repeat(20);
  const capped = sanitizeTtsText(longText, 90);
  assert.ok(capped.length <= 90);
  assert.ok(capped.endsWith('.'));
});

test('SingleWorkerQueue esegue massimo un job per volta e limita la coda', async () => {
  const queue = new SingleWorkerQueue(2);
  let concurrent = 0;
  let maxConcurrent = 0;

  const makeJob = (delayMs: number, val: string) => () =>
    new Promise<string>((resolve) => {
      concurrent += 1;
      maxConcurrent = Math.max(maxConcurrent, concurrent);
      setTimeout(() => {
        concurrent -= 1;
        resolve(val);
      }, delayMs);
    });

  const p1 = queue.enqueue(makeJob(25, 'a'));
  const p2 = queue.enqueue(makeJob(15, 'b'));
  const p3 = queue.enqueue(makeJob(15, 'c'));

  // Coda piena (1 attivo + 2 in attesa) -> il quarto deve fallire subito
  await assert.rejects(() => queue.enqueue(makeJob(10, 'd')), TtsQueueBusyError);

  assert.deepEqual(await Promise.all([p1, p2, p3]), ['a', 'b', 'c']);
  assert.equal(maxConcurrent, 1);
  assert.deepEqual(queue.stats(), { active: 0, pending: 0 });
});

test('SingleWorkerQueue annulla i job in attesa se AbortSignal scatta', async () => {
  const queue = new SingleWorkerQueue(2);
  const p1 = queue.enqueue(
    () => new Promise<string>((resolve) => setTimeout(() => resolve('first'), 25)),
  );

  const ac = new AbortController();
  const p2 = queue.enqueue(async () => 'never', ac.signal);
  ac.abort();

  await assert.rejects(() => p2, /annullata/);
  assert.equal(await p1, 'first');
});
