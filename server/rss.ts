import express, { type Request, type Response } from 'express';
import * as cheerio from 'cheerio';
import {
  USER_AGENT,
  type TmwCommentDto,
  type TmwStoryDto,
  extractArticleId,
  extractCommentsFromFeedXml,
  extractDiscussionFromHtml,
  extractJsonLdArticleMeta,
  htmlToReadableBlocks,
  isAllowedPublicUrl,
  resolveUrl,
  richHtmlToText,
} from './htmlUtils.ts';
import { TMW_BASE, fetchTmwArticleDto } from './tmw.ts';

export const rssRouter = express.Router();

function normalizeUrlForCompare(raw?: string): string {
  return (raw || '').trim().replace(/\/+$/, '');
}

function isEnkkAioUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    return (u.hostname === 'enkk.me' || u.hostname === 'www.enkk.me') && u.pathname.startsWith('/aio');
  } catch {
    return false;
  }
}

function parseEnkkAioStories(
  html: string,
  targetUrl: string,
  customLabel: string,
): { feedTitle: string; stories: TmwStoryDto[] } {
  const $ = cheerio.load(html);
  const feedTitle = customLabel || $('title').first().text().trim() || 'Osservatorio AI';
  const stories: TmwStoryDto[] = [];
  const seenIds = new Set<number>();

  $('div.it').each((_, el) => {
    const node = $(el);
    const linkEl = node.find('h3 a').first();
    const link = resolveUrl(targetUrl, linkEl.attr('href') || '');
    if (!link) return;

    const titleEl = linkEl.clone();
    titleEl.find('.src').remove();
    const title = titleEl.text().replace(/\s+/g, ' ').trim();
    if (!title) return;

    const id = extractArticleId(link);
    if (seenIds.has(id)) return;
    seenIds.add(id);

    const srcTitle = linkEl.find('.src').attr('title')?.trim() || '';
    const author = srcTitle.split('·').pop()?.trim() || 'Osservatorio AI';
    const category =
      node.find('.marks .cat, .refs .cat').first().text().replace(/\s+/g, ' ').trim() ||
      customLabel ||
      feedTitle;

    const arrivalSec = Number(node.attr('data-a') || '');
    const dateAttr = node.find('time').first().attr('datetime') || '';
    const parsedDateMs = dateAttr ? Date.parse(dateAttr) : NaN;
    const time =
      Number.isFinite(arrivalSec) && arrivalSec > 0
        ? Math.floor(arrivalSec)
        : !Number.isNaN(parsedDateMs)
          ? Math.floor(parsedDateMs / 1000)
          : Math.floor(Date.now() / 1000);

    const summaryText = node
      .find('.why p')
      .map((__, p) => $(p).text().replace(/\s+/g, ' ').trim())
      .get()
      .filter(Boolean)
      .join('\n\n');

    const refLinks = node
      .find('.refs a[href]')
      .map((__, a) => {
        const href = resolveUrl(targetUrl, $(a).attr('href'));
        const label = $(a).text().replace(/\s+/g, ' ').trim();
        return href && label ? `${label}: ${href}` : '';
      })
      .get()
      .filter(Boolean);

    stories.push({
      id,
      time,
      parent: 0,
      hidden: false,
      by: author,
      text: [summaryText, refLinks.length ? `Fonti: ${refLinks.join(' · ')}` : '']
        .filter(Boolean)
        .join('\n\n'),
      subtitle: summaryText,
      url: link,
      title,
      type: 'story',
      category,
      label: customLabel || feedTitle,
    });
  });

  return { feedTitle, stories: stories.slice(0, 60) };
}

async function fetchDiscussionPayload(
  commentsUrl: string,
): Promise<{ leadText?: string; headline?: string; comments: TmwCommentDto[] }> {
  try {
    const res = await fetch(commentsUrl, {
      signal: AbortSignal.timeout(12000),
      redirect: 'follow',
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,application/rss+xml,application/xml;q=0.9,*/*;q=0.8',
      },
    });
    if (!res.ok) return { comments: [] };
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    const raw = await res.text();
    const looksXml =
      contentType.includes('xml') ||
      contentType.includes('rss') ||
      contentType.includes('atom') ||
      raw.trimStart().startsWith('<?xml') ||
      raw.trimStart().startsWith('<rss') ||
      raw.trimStart().startsWith('<feed');
    if (looksXml) {
      return { comments: extractCommentsFromFeedXml(raw, commentsUrl) };
    }
    const parsed = extractDiscussionFromHtml(raw, commentsUrl);
    return {
      leadText: parsed.leadText,
      headline: parsed.headline,
      comments: parsed.comments,
    };
  } catch {
    return { comments: [] };
  }
}

rssRouter.get('/api/rss/feed', async (req: Request, res: Response) => {
  const targetUrl = String(req.query.url || '').trim();
  const customLabel = String(req.query.label || '').trim();
  if (!isAllowedPublicUrl(targetUrl)) {
    res.status(400).json({ error: 'URL RSS/Atom non valido' });
    return;
  }

  try {
    const response = await fetch(targetUrl, {
      signal: AbortSignal.timeout(15000),
      redirect: 'follow',
      cache: 'no-store',
      headers: {
        'User-Agent': USER_AGENT,
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        Pragma: 'no-cache',
        Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
      },
    });
    if (!response.ok) {
      res.status(502).json({ error: `Errore HTTP ${response.status} nel recupero del feed` });
      return;
    }

    const xml = await response.text();
    if (isEnkkAioUrl(targetUrl)) {
      const parsed = parseEnkkAioStories(xml, targetUrl, customLabel);
      if (parsed.stories.length > 0) {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
        res.json(parsed);
        return;
      }
    }

    const $ = cheerio.load(xml, { xmlMode: true });

    const isAtom = $('feed > entry').length > 0;
    const isRss = $('item').length > 0;
    if (!isAtom && !isRss) {
      res.status(422).json({ error: 'Il link non sembra un feed RSS o Atom valido' });
      return;
    }

    const decodeEntities = (raw: string): string => {
      if (!raw || !raw.includes('&')) return raw;
      return cheerio.load(`<span>${raw}</span>`).text().replace(/\s+/g, ' ').trim();
    };

    const feedTitle =
      decodeEntities(
        (isAtom
          ? $('feed > title').first().text().trim()
          : $('channel > title').first().text().trim()),
      ) ||
      customLabel ||
      new URL(targetUrl).hostname.replace(/^www\./, '');

    const stories: TmwStoryDto[] = [];
    const seenIds = new Set<number>();

    const entries = isAtom ? $('feed > entry') : $('item');
    entries.each((_, el) => {
      const node = $(el);
      const title = decodeEntities(node.find('title').first().text().replace(/\s+/g, ' ').trim());
      if (!title) return;

      let rawLink = '';
      if (isAtom) {
        rawLink =
          node.find('link[rel="alternate"]').first().attr('href') ||
          node.find('link[href]').first().attr('href') ||
          '';
      } else {
        rawLink = node.find('link').first().text().trim() || node.find('guid').first().text().trim();
      }
      const link = resolveUrl(targetUrl, rawLink) || targetUrl;

      const rawComments = isAtom
        ? node.find('link[rel="replies"]').first().attr('href') || ''
        : node.find('comments').first().text().trim() ||
          node.find('wfw\\:commentRss').first().text().trim();
      const resolvedComments = resolveUrl(targetUrl, rawComments);
      const commentsUrl =
        resolvedComments && isAllowedPublicUrl(resolvedComments) ? resolvedComments : undefined;

      const guid = node.find(isAtom ? 'id' : 'guid').first().text().trim();
      // Derive ID from canonical article URL when available so feed and full-article endpoints share identical IDs
      const idSource = rawLink && link !== targetUrl ? link : guid || `${link}#${title}`;
      const id = extractArticleId(idSource);
      if (seenIds.has(id)) return;
      seenIds.add(id);

      const dateStr = (
        node.find('pubDate').first().text() ||
        node.find('dc\\:date').first().text() ||
        node.find('published').first().text() ||
        node.find('updated').first().text()
      ).trim();
      const parsedMs = dateStr ? Date.parse(dateStr) : NaN;
      const time = !Number.isNaN(parsedMs) ? Math.floor(parsedMs / 1000) : Math.floor(Date.now() / 1000);

      const author = decodeEntities(
        (
          node.find('dc\\:creator').first().text() ||
          node.find('author > name').first().text() ||
          node.find('author').first().text()
        )
          .replace(/\s+/g, ' ')
          .trim(),
      );

      const catEl = node.find('category').first();
      const category = decodeEntities(
        (catEl.attr('term') || catEl.text() || customLabel || feedTitle).replace(/\s+/g, ' ').trim(),
      );

      const encoded =
        node.find('content\\:encoded').first().text() ||
        node.find('content').first().text() ||
        '';
      const summary =
        node.find('description').first().text() ||
        node.find('summary').first().text() ||
        '';

      let rawHtmlContent = encoded || summary;
      if (commentsUrl && rawHtmlContent) {
        const $desc = cheerio.load(`<div class="__d">${rawHtmlContent}</div>`);
        $desc('a').each((__, a) => {
          const href = resolveUrl(link, $desc(a).attr('href'));
          if (href && normalizeUrlForCompare(href) === normalizeUrlForCompare(commentsUrl)) {
            $desc(a).remove();
          }
        });
        rawHtmlContent = $desc('.__d').html() || rawHtmlContent;
      }

      const parsedContent = htmlToReadableBlocks(rawHtmlContent, link);
      const richSummaryText = rawHtmlContent ? richHtmlToText(rawHtmlContent, link) : '';
      const mediaImg =
        node.find('enclosure[type^="image"]').first().attr('url') ||
        node.find('enclosure').first().attr('url') ||
        node.find('media\\:content').first().attr('url') ||
        node.find('media\\:thumbnail').first().attr('url') ||
        parsedContent.firstImage;

      stories.push({
        id,
        time,
        parent: 0,
        hidden: false,
        by: author || feedTitle,
        text: richSummaryText || parsedContent.text,
        subtitle: parsedContent.excerpt,
        url: link,
        ...(commentsUrl ? { commentsUrl } : {}),
        title,
        type: 'story',
        image: resolveUrl(link, mediaImg),
        category,
        label: customLabel || feedTitle,
      });
    });

    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.json({ feedTitle, stories: stories.slice(0, 60) });
  } catch {
    res.status(502).json({ error: 'Impossibile raggiungere o leggere il feed RSS' });
  }
});

rssRouter.get('/api/rss/article', async (req: Request, res: Response) => {
  const targetUrl = String(req.query.url || '').trim();
  const rawCommentsUrl = String(req.query.commentsUrl || '').trim();
  const commentsUrl =
    rawCommentsUrl && isAllowedPublicUrl(rawCommentsUrl) ? rawCommentsUrl : undefined;

  if (!isAllowedPublicUrl(targetUrl)) {
    res.status(400).json({ error: 'Invalid article URL' });
    return;
  }

  if (targetUrl.startsWith(TMW_BASE)) {
    try {
      const article = await fetchTmwArticleDto(targetUrl);
      res.json({ article });
    } catch {
      res.status(502).json({ error: 'Failed to load article content' });
    }
    return;
  }

  const hasSeparateCommentsUrl = Boolean(
    commentsUrl && normalizeUrlForCompare(commentsUrl) !== normalizeUrlForCompare(targetUrl),
  );

  try {
    const [articleFetchRes, remoteDiscussionRes] = await Promise.allSettled([
      fetch(targetUrl, {
        signal: AbortSignal.timeout(12000),
        redirect: 'follow',
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        },
      }),
      hasSeparateCommentsUrl && commentsUrl
        ? fetchDiscussionPayload(commentsUrl)
        : Promise.resolve<{ leadText?: string; headline?: string; comments: TmwCommentDto[] }>({
            comments: [],
          }),
    ]);

    const remoteDiscussion =
      remoteDiscussionRes.status === 'fulfilled' ? remoteDiscussionRes.value : { comments: [] };

    const articleResponse = articleFetchRes.status === 'fulfilled' ? articleFetchRes.value : null;
    if (!articleResponse || !articleResponse.ok) {
      if (remoteDiscussion.comments.length > 0 || remoteDiscussion.leadText) {
        const host = new URL(targetUrl).hostname.replace(/^www\./, '');
        res.json({
          article: {
            id: extractArticleId(targetUrl),
            time: Math.floor(Date.now() / 1000),
            parent: 0,
            hidden: false,
            by: host,
            text: remoteDiscussion.leadText || '',
            url: targetUrl,
            commentsUrl,
            title: remoteDiscussion.headline || '',
            type: 'story',
            category: host,
            comments: remoteDiscussion.comments,
          } satisfies TmwStoryDto,
        });
        return;
      }
      res.status(502).json({ error: 'Failed to fetch article' });
      return;
    }

    const html = await articleResponse.text();
    const $ = cheerio.load(html);
    const samePageDiscussion = extractDiscussionFromHtml(html, targetUrl);

    const initialHeadline =
      samePageDiscussion.headline ||
      $('meta[property="og:title"]').attr('content')?.trim() ||
      $('h1').first().text().replace(/\s+/g, ' ').trim() ||
      $('title').first().text().trim();
    const subtitle =
      $('meta[property="og:description"]').attr('content')?.trim() ||
      $('meta[name="description"]').attr('content')?.trim() ||
      '';
    const initialAuthor = $('meta[name="author"]').attr('content')?.trim() || '';
    const initialCategory = $('meta[property="article:section"]').attr('content')?.trim() || '';
    const image = resolveUrl(
      targetUrl,
      $('meta[property="og:image"]').attr('content') || $('meta[name="twitter:image"]').attr('content'),
    );
    const pubMeta = $('meta[property="article:published_time"]').attr('content')?.trim();
    const initialPublishedTime =
      pubMeta && !Number.isNaN(Date.parse(pubMeta)) ? Math.floor(Date.parse(pubMeta) / 1000) : 0;

    const jsonLd = extractJsonLdArticleMeta($, {
      articleTypes: ['NewsArticle', 'Article', 'BlogPosting'],
    });
    const headline = jsonLd.headline || initialHeadline;
    const author = jsonLd.author || initialAuthor;
    const category = jsonLd.category || initialCategory;
    const publishedTime = jsonLd.publishedTime || initialPublishedTime;

    const leadSelector =
      'section.lead .body, .lead .body, .topic-body .cooked, .selftext, .post-message, .prose, .article-content, .post-content, .entry-content, .article-body';
    const container =
      $(leadSelector).first().length > 0
        ? $(leadSelector).first().clone()
        : $('article').first().length > 0
          ? $('article').first().clone()
          : $('main, [role="main"]').first().length > 0
            ? $('main, [role="main"]').first().clone()
            : $('body').first().clone();

    container
      .find(
        'script, style, nav, aside, footer, header, form, iframe, ins, [class*="cookie"], [class*="banner"], section.comments, #comments, .comments-area, .comments, .comment-list, .commentlist, .comment-tree, [data-discussion], .thread-tabs, .thread-compose',
      )
      .remove();

    const blocks: string[] = [];
    container.find('p, h2, h3, h4, blockquote, li, pre').each((_, el) => {
      const node = $(el);
      const tag = el.tagName?.toLowerCase();
      if (tag === 'pre') {
        const code = node.text().replace(/\r\n/g, '\n').trim();
        if (code) blocks.push(`<pre><code>${code}</code></pre>`);
        return;
      }
      if (node.parents('pre').length > 0) return;
      const content = node.text().replace(/\s+/g, ' ').trim();
      if (!content || content.length < 3) return;
      if (tag === 'h2' || tag === 'h3' || tag === 'h4' || tag === 'h1') {
        blocks.push(`**${content}**`);
      } else if (tag === 'blockquote') {
        blocks.push(`> ${content}`);
      } else if (tag === 'li') {
        blocks.push(`- ${content}`);
      } else {
        blocks.push(content);
      }
    });

    const scrapedText = Array.from(new Set(blocks)).join('\n\n');
    const bodyText =
      samePageDiscussion.leadText ||
      jsonLd.articleBody ||
      scrapedText ||
      remoteDiscussion.leadText ||
      subtitle;
    const host = new URL(targetUrl).hostname.replace(/^www\./, '');
    const comments =
      remoteDiscussion.comments.length > 0
        ? remoteDiscussion.comments
        : samePageDiscussion.comments;

    const article: TmwStoryDto = {
      id: extractArticleId(targetUrl),
      time: publishedTime || Math.floor(Date.now() / 1000),
      parent: 0,
      hidden: false,
      by: author || host,
      text: bodyText,
      url: targetUrl,
      ...(commentsUrl ? { commentsUrl } : {}),
      title: headline,
      subtitle,
      type: 'story',
      image,
      category: category || host,
      ...(comments.length > 0 ? { comments } : {}),
    };

    res.json({ article });
  } catch {
    res.status(502).json({ error: 'Failed to load article content' });
  }
});
