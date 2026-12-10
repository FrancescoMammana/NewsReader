import type { ConfiguredFeed } from '../types/tmw';

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function normalizeFeedUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '').toLowerCase();
}

export function buildFeedsOpml(feeds: ConfiguredFeed[]): string {
  const outlines = feeds
    .map((f) => {
      const title = escapeXml(f.label || 'Feed');
      const xmlUrl = escapeXml(f.url || f.source);
      const htmlUrl = escapeXml(f.url || f.source);
      return `    <outline text="${title}" title="${title}" type="rss" xmlUrl="${xmlUrl}" htmlUrl="${htmlUrl}" />`;
    })
    .join('\n');

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<opml version="2.0">',
    '  <head>',
    '    <title>News Reader Feeds</title>',
    `    <dateCreated>${new Date().toUTCString()}</dateCreated>`,
    '  </head>',
    '  <body>',
    outlines,
    '  </body>',
    '</opml>',
  ].join('\n');
}

export interface ParsedOpmlFeed {
  label: string;
  url: string;
}

export function parseOpmlFeeds(xmlText: string): ParsedOpmlFeed[] {
  const doc = new DOMParser().parseFromString(xmlText, 'text/xml');
  if (doc.querySelector('parsererror')) {
    throw new Error('File OPML non valido');
  }

  const outlines = Array.from(doc.querySelectorAll('outline'));
  const seen = new Set<string>();
  const results: ParsedOpmlFeed[] = [];

  for (const node of outlines) {
    const xmlUrl = (node.getAttribute('xmlUrl') || node.getAttribute('xmlurl') || '').trim();
    if (!/^https?:\/\//i.test(xmlUrl)) continue;
    const norm = normalizeFeedUrl(xmlUrl);
    if (seen.has(norm)) continue;
    seen.add(norm);

    let fallbackHost = 'Feed RSS';
    try {
      fallbackHost = new URL(xmlUrl).hostname.replace(/^www\./, '');
    } catch {
      // ignore
    }
    const rawLabel = (
      node.getAttribute('title') ||
      node.getAttribute('text') ||
      fallbackHost
    ).trim();
    results.push({ label: rawLabel || fallbackHost, url: xmlUrl });
  }

  return results;
}
