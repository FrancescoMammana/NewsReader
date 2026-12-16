import * as cheerio from 'cheerio';

export const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

export interface TmwCommentDto {
  id: number;
  time: number;
  parent: number;
  hidden: boolean;
  by: string;
  text: string;
  url: string;
  title: string;
  type: 'comment';
  level: number;
}

export interface TmwStoryDto {
  id: number;
  time: number;
  parent: number;
  hidden: boolean;
  by: string;
  text: string;
  url: string;
  title: string;
  type: 'story';
  image?: string;
  category?: string;
  label?: string;
  subtitle?: string;
  commentsUrl?: string;
  comments?: TmwCommentDto[];
  related?: TmwStoryDto[];
}

export function resolveUrl(base: string, relative?: string): string | undefined {
  if (!relative) return undefined;
  const trimmed = relative.trim();
  if (!trimmed) return undefined;
  try {
    return new URL(trimmed, base).toString();
  } catch {
    return undefined;
  }
}

export function extractArticleId(url: string): number {
  const m = url.match(/-(\d{5,9})(?:[/?#]|$)/);
  if (m && m[1]) {
    const n = Number(m[1]);
    if (!Number.isNaN(n)) return n;
  }
  let hash = 0;
  for (let i = 0; i < url.length; i++) {
    hash = (hash * 31 + url.charCodeAt(i)) >>> 0;
  }
  return hash || 1;
}

export function isAllowedPublicUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '::1' ||
      host.endsWith('.local') ||
      /^127\./.test(host) ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^169\.254\./.test(host) ||
      /^0\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function htmlToReadableBlocks(rawHtml: string, baseUrl: string): {
  text: string;
  excerpt: string;
  firstImage?: string;
} {
  if (!rawHtml) return { text: '', excerpt: '' };
  const $ = cheerio.load(rawHtml);
  const firstImgRaw = $('img').first().attr('src') || $('img').first().attr('data-src');
  const firstImage = resolveUrl(baseUrl, firstImgRaw);
  $('script, style, iframe, ins').remove();

  const blocks: string[] = [];
  const blockNodes = $('p, h1, h2, h3, h4, li, blockquote');
  if (blockNodes.length > 0) {
    blockNodes.each((_, el) => {
      const node = $(el);
      const tag = el.tagName?.toLowerCase();
      node.find('a').each((__, a) => {
        const anchor = $(a);
        const linkText = anchor.text().trim();
        const href = resolveUrl(baseUrl, anchor.attr('href'));
        if (linkText && href) {
          anchor.replaceWith(`${linkText} (${href})`);
        }
      });
      const content = node.text().replace(/\s+/g, ' ').trim();
      if (!content) return;
      if (tag === 'h1' || tag === 'h2' || tag === 'h3' || tag === 'h4') {
        blocks.push(`**${content}**`);
      } else if (tag === 'blockquote') {
        blocks.push(`> ${content}`);
      } else {
        blocks.push(content);
      }
    });
  }

  const text = blocks.join('\n\n') || $.text().replace(/\s+/g, ' ').trim();
  const excerpt = $.text().replace(/\s+/g, ' ').trim().slice(0, 260);
  return { text, excerpt, firstImage };
}

export interface JsonLdArticleMeta {
  headline?: string;
  subtitle?: string;
  author?: string;
  category?: string;
  image?: string;
  publishedTime?: number;
  articleBody?: string;
}

export function extractJsonLdArticleMeta(
  $: cheerio.CheerioAPI,
  options?: {
    articleTypes?: string[];
    includeImage?: boolean;
    includeWebPageDescription?: boolean;
  },
): JsonLdArticleMeta {
  const allowedTypes = new Set(options?.articleTypes ?? ['NewsArticle']);
  const result: JsonLdArticleMeta = {};

  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      const raw = $(el).text();
      const data = JSON.parse(raw) as { '@graph'?: Array<Record<string, unknown>> };
      const graph = Array.isArray(data['@graph']) ? data['@graph'] : [data as Record<string, unknown>];
      for (const node of graph) {
        const nodeType = typeof node['@type'] === 'string' ? node['@type'] : '';
        if (allowedTypes.has(nodeType)) {
          if (typeof node.headline === 'string' && node.headline.trim()) {
            result.headline = node.headline.trim();
          }
          if (typeof node.articleSection === 'string' && node.articleSection.trim()) {
            result.category = node.articleSection.trim();
          }
          if (typeof node.articleBody === 'string' && node.articleBody.trim()) {
            result.articleBody = node.articleBody.trim();
          }
          if (typeof node.datePublished === 'string') {
            const parsed = Date.parse(node.datePublished);
            if (!Number.isNaN(parsed)) {
              result.publishedTime = Math.floor(parsed / 1000);
            }
          }
          const authObj = node.author as { name?: string } | Array<{ name?: string }> | undefined;
          if (Array.isArray(authObj) && authObj[0]?.name) {
            result.author = authObj[0].name.trim();
          } else if (authObj && !Array.isArray(authObj) && authObj.name) {
            result.author = authObj.name.trim();
          }
          if (options?.includeImage) {
            const imgObj = node.image as { url?: string } | string | undefined;
            if (typeof imgObj === 'string') {
              result.image = imgObj;
            } else if (imgObj && typeof imgObj.url === 'string') {
              result.image = imgObj.url;
            }
          }
        } else if (
          options?.includeWebPageDescription &&
          nodeType === 'WebPage' &&
          !result.subtitle &&
          typeof node.description === 'string'
        ) {
          result.subtitle = node.description.trim();
        }
      }
    } catch {
      // Ignore malformed JSON-LD blocks
    }
  });

  return result;
}

export function richHtmlToText(rawHtml: string, baseUrl: string): string {
  if (!rawHtml) return '';
  const $ = cheerio.load(`<div class="__root">${rawHtml}</div>`);
  const root = $('.__root');
  root.find('script, style, iframe, ins, svg').remove();

  root.find('pre').each((_, el) => {
    const pre = $(el);
    const code = pre.text().replace(/\r\n/g, '\n').trim();
    if (code) {
      pre.replaceWith(`\n\n<pre><code>${code}</code></pre>\n\n`);
    } else {
      pre.remove();
    }
  });

  root.find('code').each((_, el) => {
    const code = $(el);
    if (code.parents('pre').length > 0) return;
    const content = code.text().replace(/\s+/g, ' ').trim();
    if (content) code.replaceWith(`\`${content}\``);
  });

  root.find('em, i').each((_, el) => {
    const em = $(el);
    const content = em.text().replace(/\s+/g, ' ').trim();
    if (content) em.replaceWith(`*${content}*`);
  });

  root.find('a').each((_, el) => {
    const anchor = $(el);
    const linkText = anchor.text().replace(/\s+/g, ' ').trim();
    const href = resolveUrl(baseUrl, anchor.attr('href'));
    if (href && linkText) {
      const normalizedText = linkText.replace(/^https?:\/\//, '').replace(/\/$/, '');
      const normalizedHref = href.replace(/^https?:\/\//, '').replace(/\/$/, '');
      anchor.replaceWith(normalizedText === normalizedHref ? href : `${linkText} (${href})`);
    } else if (href) {
      anchor.replaceWith(href);
    }
  });

  const blocks: string[] = [];
  const blockNodes = root.children('p, h1, h2, h3, h4, blockquote, ul, ol');
  if (blockNodes.length > 0) {
    root.contents().each((_, node) => {
      if (node.type === 'text') {
        const t = (node.data || '').replace(/[ \t]+/g, ' ').trim();
        if (t) blocks.push(t);
        return;
      }
      if (node.type !== 'tag') return;
      const el = $(node);
      const tag = node.tagName?.toLowerCase();
      if (tag === 'ul' || tag === 'ol') {
        el.children('li').each((__, li) => {
          const item = $(li).text().replace(/\s+/g, ' ').trim();
          if (item) blocks.push(`- ${item}`);
        });
        return;
      }
      el.find('br').replaceWith('\n');
      const rawText = el.text();
      if (rawText.includes('<pre><code>')) {
        blocks.push(rawText.trim());
        return;
      }
      const cleaned = rawText
        .split('\n')
        .map((line) => line.replace(/[ \t]+/g, ' ').trim())
        .filter(Boolean)
        .join('\n');
      if (!cleaned) return;
      if (tag === 'h1' || tag === 'h2' || tag === 'h3' || tag === 'h4') {
        blocks.push(`**${cleaned}**`);
      } else if (tag === 'blockquote') {
        blocks.push(`> ${cleaned.replace(/\n/g, '\n> ')}`);
      } else {
        blocks.push(cleaned);
      }
    });
  } else {
    root.find('br').replaceWith('\n');
    const rawText = root.text();
    const parts = rawText.split(/\n{2,}/);
    for (const part of parts) {
      if (part.includes('<pre><code>')) {
        blocks.push(part.trim());
        continue;
      }
      const cleaned = part
        .split('\n')
        .map((line) => line.replace(/[ \t]+/g, ' ').trim())
        .filter(Boolean)
        .join('\n');
      if (cleaned) blocks.push(cleaned);
    }
  }

  return blocks
    .join('\n\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function parseTimestampSec(raw?: string): number {
  if (!raw) return 0;
  const trimmed = raw.trim();
  if (!trimmed) return 0;
  if (/^\d{9,11}$/.test(trimmed)) return Number(trimmed);
  const parsed = Date.parse(trimmed);
  return Number.isNaN(parsed) ? 0 : Math.floor(parsed / 1000);
}

function parseEntityId(rawId: string | undefined, fallbackSeed: string): number {
  if (rawId) {
    const m = rawId.match(/(\d{1,12})/);
    if (m && m[1]) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n > 0) return n;
    }
  }
  return extractArticleId(fallbackSeed);
}

export function extractDiscussionFromHtml(
  html: string,
  pageUrl: string,
): {
  leadText?: string;
  headline?: string;
  externalUrl?: string;
  comments: TmwCommentDto[];
} {
  if (!html) return { comments: [] };
  const $ = cheerio.load(html);

  const headline =
    $('section.lead .headline, .lead .headline, h1.topic-title, h1').first().text().replace(/\s+/g, ' ').trim() ||
    undefined;
  const headlineHref = resolveUrl(pageUrl, $('section.lead .headline, .lead .headline').first().attr('href'));
  const externalUrl = headlineHref && headlineHref !== pageUrl ? headlineHref : undefined;

  const leadEl = $('section.lead .body, .lead .body, .topic-body .cooked, .selftext, .post-message').first();
  const leadText = leadEl.length > 0 ? richHtmlToText(leadEl.html() || '', pageUrl) || undefined : undefined;

  const comments: TmwCommentDto[] = [];
  const seenIds = new Set<number>();

  // Strategy 1: Semantic nested or flat comment elements (Macchina Zero, WordPress, Lobsters, Lemmy, forums)
  const treeSelectors = [
    'section.comments article.comment',
    '[data-discussion] article.comment',
    '.comments article.comment',
    'ol.comment-list li.comment',
    'ol.commentlist li.comment',
    '.comment-tree .comment',
    '#comments article.comment',
    '#comments .comment',
  ];

  let commentNodes = $('');
  for (const selector of treeSelectors) {
    const found = $(selector);
    if (found.length > 0) {
      commentNodes = found;
      break;
    }
  }

  if (commentNodes.length > 0) {
    const nodeSet = new Set(commentNodes.toArray());
    const idByEl = new Map<unknown, number>();

    commentNodes.each((idx, el) => {
      const node = $(el);
      const authorEl = node
        .find('> .comment-row .author, > .comment-heading .author, .comment-author .fn, .comment-author, .author, [rel="author"], .username, .user-name')
        .first()
        .clone();
      authorEl.find('.mod-badge, .badge, svg').remove();
      const by = authorEl.text().replace(/\s+/g, ' ').trim() || 'Utente';

      const id = parseEntityId(
        node.attr('id') || node.attr('data-id') || node.attr('data-comment-id'),
        `${pageUrl}#c-${idx}-${by}`,
      );
      idByEl.set(el, id);

      const ancestorComments = node.parents().filter((_, p) => nodeSet.has(p));
      const directParentEl = ancestorComments.first().get(0);
      const parent = directParentEl ? (idByEl.get(directParentEl) ?? 0) : 0;

      const explicitDepth = node.attr('data-depth') ?? node.attr('data-level') ?? node.attr('aria-level');
      const level =
        explicitDepth && !Number.isNaN(Number(explicitDepth))
          ? Math.max(0, node.attr('aria-level') ? Number(explicitDepth) - 1 : Number(explicitDepth))
          : ancestorComments.length;

      const timeEl = node
        .find('> .comment-row .comment-time, > .comment-heading time, time, .comment-time, .age, [data-time]')
        .first();
      const time =
        parseTimestampSec(timeEl.attr('datetime')) ||
        parseTimestampSec(timeEl.attr('title')) ||
        parseTimestampSec(timeEl.attr('data-time')) ||
        parseTimestampSec(timeEl.text());

      const clone = node.clone();
      clone
        .find('article.comment, li.comment, .branch, ol.children, ul.children, .replies, .comment-children, .nested-comments')
        .remove();

      const bodyNode = clone
        .find('.comment-content > .body, .comment-body, .comment-content, .comment-text, .commtext, .md, .entry-content, .body')
        .first();

      let rawBodyHtml = '';
      if (bodyNode.length > 0) {
        const bodyClone = bodyNode.clone();
        bodyClone.find('.comment-heading, .comment-meta, .meta, .score, .comment-links, .reply, button, nav').remove();
        rawBodyHtml = bodyClone.html() || '';
      } else {
        clone.find('.comment-heading, .comment-meta, .meta, .score, .comment-links, .reply, button, nav, .author, time').remove();
        rawBodyHtml = clone.html() || '';
      }

      const text = richHtmlToText(rawBodyHtml, pageUrl);
      if (!text || seenIds.has(id)) return;
      seenIds.add(id);

      const anchorId = node.attr('id');
      comments.push({
        id,
        time,
        parent,
        hidden: false,
        by,
        text,
        url: anchorId ? `${pageUrl.split('#')[0]}#${anchorId}` : pageUrl,
        title: '',
        type: 'comment',
        level,
      });
    });

    if (comments.length > 0) {
      return { leadText, headline, externalUrl, comments };
    }
  }

  // Strategy 2: Hacker News / Lobsters table-row flat comment trees
  const hnRows = $('tr.athing.comtr, table.comment-tree tr.comtr');
  if (hnRows.length > 0) {
    const stack: Array<{ level: number; id: number }> = [];
    hnRows.each((idx, el) => {
      const row = $(el);
      const id = parseEntityId(row.attr('id'), `${pageUrl}#hn-${idx}`);
      const indentAttr = row.find('td.ind').attr('indent');
      const imgWidth = Number(row.find('td.ind img').attr('width') || 0);
      const level = indentAttr !== undefined ? Math.max(0, Number(indentAttr)) : Math.max(0, Math.round(imgWidth / 40));

      while (stack.length > 0 && stack[stack.length - 1].level >= level) {
        stack.pop();
      }
      const parent = stack.length > 0 ? stack[stack.length - 1].id : 0;
      stack.push({ level, id });

      const by = row.find('.hnuser, .author').first().text().trim() || 'Utente';
      const ageEl = row.find('.age, time').first();
      const time =
        parseTimestampSec(ageEl.attr('title')) ||
        parseTimestampSec(ageEl.attr('datetime')) ||
        parseTimestampSec(ageEl.text());
      const text = richHtmlToText(row.find('.commtext, .comment').first().html() || '', pageUrl);
      if (!text || seenIds.has(id)) return;
      seenIds.add(id);

      comments.push({
        id,
        time,
        parent,
        hidden: false,
        by,
        text,
        url: row.attr('id') ? `${pageUrl.split('#')[0]}#${row.attr('id')}` : pageUrl,
        title: '',
        type: 'comment',
        level,
      });
    });

    if (comments.length > 0) {
      return { leadText, headline, externalUrl, comments };
    }
  }

  // Strategy 3: Schema.org JSON-LD Comment / DiscussionForumPosting fallback
  const walkJsonLdComments = (items: unknown, level: number, parentId: number) => {
    const list = Array.isArray(items) ? items : items ? [items] : [];
    for (let i = 0; i < list.length; i++) {
      const node = list[i] as Record<string, unknown> | null;
      if (!node || typeof node !== 'object') continue;
      const rawText = typeof node.text === 'string' ? node.text : '';
      const cleaned = rawText.includes('<') ? richHtmlToText(rawText, pageUrl) : rawText.trim();
      const id = extractArticleId(
        typeof node['@id'] === 'string' ? node['@id'] : `${pageUrl}#ld-${level}-${parentId}-${i}-${cleaned.slice(0, 24)}`,
      );
      if (cleaned && !seenIds.has(id)) {
        seenIds.add(id);
        const authorObj = node.author as { name?: string } | string | undefined;
        const by =
          (typeof authorObj === 'string' ? authorObj : authorObj?.name)?.trim() || 'Utente';
        const time = parseTimestampSec(
          typeof node.dateCreated === 'string'
            ? node.dateCreated
            : typeof node.datePublished === 'string'
              ? node.datePublished
              : undefined,
        );
        comments.push({
          id,
          time,
          parent: parentId,
          hidden: false,
          by,
          text: cleaned,
          url: typeof node.url === 'string' ? node.url : pageUrl,
          title: '',
          type: 'comment',
          level,
        });
      }
      if (node.comment) {
        walkJsonLdComments(node.comment, level + 1, id);
      }
    }
  };

  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      const parsed = JSON.parse($(el).text()) as Record<string, unknown>;
      const nodes = Array.isArray(parsed['@graph']) ? parsed['@graph'] : [parsed];
      for (const n of nodes) {
        if (n && typeof n === 'object' && 'comment' in n) {
          walkJsonLdComments((n as Record<string, unknown>).comment, 0, 0);
        }
      }
    } catch {
      // Ignore malformed JSON-LD
    }
  });

  return { leadText, headline, externalUrl, comments };
}

export function extractCommentsFromFeedXml(xml: string, feedUrl: string): TmwCommentDto[] {
  if (!xml) return [];
  const $ = cheerio.load(xml, { xmlMode: true });
  const isAtom = $('feed > entry').length > 0;
  const entries = isAtom ? $('feed > entry') : $('item');
  if (entries.length === 0) return [];

  const comments: TmwCommentDto[] = [];
  const seenIds = new Set<number>();

  entries.each((idx, el) => {
    const node = $(el);
    const link = isAtom
      ? node.find('link[rel="alternate"]').first().attr('href') || node.find('link[href]').first().attr('href') || feedUrl
      : node.find('link').first().text().trim() || feedUrl;
    const guid = node.find(isAtom ? 'id' : 'guid').first().text().trim();
    const by = (
      node.find('dc\\:creator').first().text() ||
      node.find('author > name').first().text() ||
      node.find('author').first().text() ||
      'Utente'
    )
      .replace(/\s+/g, ' ')
      .trim();
    const dateStr = (
      node.find('pubDate').first().text() ||
      node.find('dc\\:date').first().text() ||
      node.find('published').first().text() ||
      node.find('updated').first().text()
    ).trim();
    const time = parseTimestampSec(dateStr);

    const rawBody =
      node.find('content\\:encoded').first().text() ||
      node.find('content').first().text() ||
      node.find('description').first().text() ||
      node.find('summary').first().text() ||
      '';
    const text = richHtmlToText(rawBody, link);
    if (!text) return;

    const id = parseEntityId(guid || link, `${feedUrl}#xml-c-${idx}-${by}`);
    if (seenIds.has(id)) return;
    seenIds.add(id);

    comments.push({
      id,
      time,
      parent: 0,
      hidden: false,
      by,
      text,
      url: resolveUrl(feedUrl, link) || feedUrl,
      title: '',
      type: 'comment',
      level: 0,
    });
  });

  return comments;
}
