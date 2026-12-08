// Live MLB News Aggregator — MLB Trade Rumors, ESPN, MLB.com, CBS Sports & Yahoo Sports
// Automatically transitions from Lockout/CBA coverage to Free Agency, Spring Training,
// Regular Season, Trade Deadline, and Postseason as live headlines update.

const NEWS_FEEDS = [
  { url: 'https://www.mlbtraderumors.com/feed', source: 'MLB Trade Rumors' },
  { url: 'https://www.espn.com/espn/rss/mlb/news', source: 'ESPN' },
  { url: 'https://www.mlb.com/feeds/news/rss.xml', source: 'MLB.com' },
  { url: 'https://www.cbssports.com/rss/headlines/mlb/', source: 'CBS Sports' },
  { url: 'https://sports.yahoo.com/mlb/rss.xml', source: 'Yahoo Sports' },
];

const TEAM_PATTERNS = [
  ['diamondbacks', 'ARI'], ['d-backs', 'ARI'], ['arizona', 'ARI'],
  ['braves', 'ATL'], ['atlanta', 'ATL'],
  ['orioles', 'BAL'], ['baltimore', 'BAL'],
  ['red sox', 'BOS'], ['boston', 'BOS'],
  ['white sox', 'CWS'], ['chicago white sox', 'CWS'],
  ['cubs', 'CHC'], ['chicago cubs', 'CHC'],
  ['reds', 'CIN'], ['cincinnati', 'CIN'],
  ['guardians', 'CLE'], ['cleveland', 'CLE'],
  ['rockies', 'COL'], ['colorado', 'COL'],
  ['tigers', 'DET'], ['detroit', 'DET'],
  ['astros', 'HOU'], ['houston', 'HOU'],
  ['royals', 'KC'], ['kansas city', 'KC'],
  ['angels', 'LAA'], ['los angeles angels', 'LAA'],
  ['dodgers', 'LAD'], ['los angeles dodgers', 'LAD'],
  ['marlins', 'MIA'], ['miami', 'MIA'],
  ['brewers', 'MIL'], ['milwaukee', 'MIL'],
  ['twins', 'MIN'], ['minnesota', 'MIN'],
  ['yankees', 'NYY'], ['new york yankees', 'NYY'],
  ['mets', 'NYM'], ['new york mets', 'NYM'],
  ['athletics', 'ATH'], ["a's", 'ATH'],
  ['phillies', 'PHI'], ['philadelphia', 'PHI'],
  ['pirates', 'PIT'], ['pittsburgh', 'PIT'],
  ['padres', 'SD'], ['san diego', 'SD'],
  ['giants', 'SF'], ['san francisco', 'SF'],
  ['mariners', 'SEA'], ['seattle', 'SEA'],
  ['cardinals', 'STL'], ['st. louis', 'STL'],
  ['rays', 'TB'], ['tampa bay', 'TB'],
  ['rangers', 'TEX'], ['texas', 'TEX'],
  ['blue jays', 'TOR'], ['toronto', 'TOR'],
  ['nationals', 'WSH'], ['washington', 'WSH'],
];

const LOCKOUT_CBA_RE =
  /\b(lockout|locked\s+out|cba|collective\s+bargaining|mlbpa|salary\s+cap|salary\s+floor|work\s+stoppage|labor\s+(?:talks|dispute|negotiations|battle)|rob\s+manfred|bruce\s+meyer|tony\s+clark|owners?\s+and\s+players|bargaining\s+table|transaction\s+freeze)\b/i;
const SIGNING_FA_RE =
  /\b(sign|signs|signed|signing|re-sign|re-signs|re-signed|extension|extend|extends|extended|free\s+agent|free\s+agency|contract|arbitration|qualifying\s+offer|non-tender|posting|posted)\b/i;
const TRADE_RUMOR_RE =
  /\b(trade|trades|traded|trading|rumor|rumors|acquire|acquires|acquired|deal\s+for|blockbuster|shopping|interest\s+in|pursuing|targeting|linked\s+to|trade\s+deadline)\b/i;
const INJURY_ROSTER_RE =
  /\b(injur(?:y|ed|ies)|injured\s+list|tommy\s+john|surgery|il\s+stint|dfa|designated\s+for\s+assignment|waiver|waivers|optioned|recalled|call-up|called\s+up|promoted|activated|rehab|roster\s+move|rule\s+5)\b/i;

function stableHash(str) {
  let h1 = 0xdeadbeef ^ str.length;
  let h2 = 0x41c6ce57 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${(h2 >>> 0).toString(16).padStart(8, '0')}${(h1 >>> 0).toString(16).padStart(8, '0')}`;
}

function decodeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&amp;/g, '&')
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&rsquo;/g, "'")
    .replace(/&lsquo;/g, "'")
    .replace(/&rdquo;/g, '"')
    .replace(/&ldquo;/g, '"')
    .replace(/&mdash;/g, '—')
    .replace(/&ndash;/g, '–')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanDatelinePrefix(text) {
  return String(text || '')
    .replace(
      /^(?:(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z.]*\s+\d{1,2}(?:,\s*\d{4})?\s*[:\-–—]\s*|\d{1,2}:\d{2}\s*(?:a\.?m\.?|p\.?m\.?)\s*(?:[A-Z]{2,3}\s*)?[:\-–—]?\s*|\d{1,2}\s*:\s*)+/i,
      ''
    )
    .trim();
}

function extractXmlTag(block, tagName) {
  const escaped = tagName.replace(/:/g, '\\:');
  const cdataRe = new RegExp(`<${escaped}[^>]*>\\s*<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>\\s*<\\/${escaped}>`, 'i');
  const cdataHit = block.match(cdataRe);
  if (cdataHit) return cdataHit[1];
  const plainRe = new RegExp(`<${escaped}[^>]*>([\\s\\S]*?)<\\/${escaped}>`, 'i');
  return block.match(plainRe)?.[1] || '';
}

function extractLinkUrl(block) {
  const tagLink = decodeHtml(extractXmlTag(block, 'link')).trim();
  if (/^https?:\/\//i.test(tagLink)) return tagLink;
  // Support Atom <link rel="alternate" href="..." />
  const atomHref = block.match(/<link\b[^>]*\bhref=["'](https?:\/\/[^"']+)["'][^>]*>/i)?.[1];
  return atomHref ? atomHref.replace(/&amp;/g, '&').trim() : '';
}

function extractImageUrl(block, rawDesc, rawContent) {
  const candidates = [];
  const mediaMatches = block.matchAll(/<(?:media:content|media:thumbnail|enclosure)\b[^>]*\burl=["']([^"']+)["'][^>]*>/gi);
  for (const m of mediaMatches) {
    candidates.push(m[1]);
  }
  const htmlBody = `${rawDesc || ''} ${rawContent || ''}`;
  const imgMatches = htmlBody.matchAll(/<img\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi);
  for (const m of imgMatches) {
    candidates.push(m[1]);
  }

  for (const raw of candidates) {
    let u = String(raw || '').replace(/&amp;/g, '&').trim();
    if (u.startsWith('//')) u = `https:${u}`;
    if (!/^https?:\/\//i.test(u)) continue;
    if (
      /(?:pixel|tracker|1x1|gravatar|avatar|spacer|feedburner|doubleclick|scorecardresearch|blank\.gif|default[-_]?(?:thumb|image|logo)|site[-_]?icon|favicon|apple-touch-icon|logo[-_]?\d*\.png)/i.test(
        u
      )
    ) {
      continue;
    }
    // Avoid mixed-content blocking on HTTPS sites
    if (u.startsWith('http://')) {
      u = `https://${u.slice(7)}`;
    }
    return u;
  }
  return null;
}

function detectTeams(text) {
  const lower = String(text || '').toLowerCase();
  const hits = [];
  for (const [pattern, abbr] of TEAM_PATTERNS) {
    if (hits.includes(abbr)) continue;
    const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(^|[^a-z])${escaped}([^a-z]|$)`, 'i');
    if (re.test(lower)) {
      hits.push(abbr);
      if (hits.length >= 4) break;
    }
  }
  return hits;
}

function classifyArticle(title, summary) {
  const titleText = String(title || '');
  const combined = `${titleText} ${String(summary || '').slice(0, 180)}`;
  if (LOCKOUT_CBA_RE.test(titleText) || LOCKOUT_CBA_RE.test(combined)) return 'lockout';
  if (INJURY_ROSTER_RE.test(titleText)) return 'injuries';
  if (TRADE_RUMOR_RE.test(titleText)) return 'trades';
  if (SIGNING_FA_RE.test(titleText)) return 'signings';
  if (TRADE_RUMOR_RE.test(combined)) return 'trades';
  if (SIGNING_FA_RE.test(combined)) return 'signings';
  return 'league';
}

function safeIso(val) {
  if (!val) return null;
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return null;
  // Reject bogus future dates >24h ahead so clock-skewed feeds can't pin stale items to #1
  if (d.getTime() > Date.now() + 24 * 60 * 60 * 1000) return null;
  return d.toISOString();
}

function normalizeTitleKey(title) {
  return String(title || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .slice(0, 80);
}

function parseFeedXml(xml, source) {
  const articles = [];
  const rawXml = String(xml || '');
  const rssItems = rawXml.match(/<item\b[\s\S]*?<\/item>/gi) || [];
  const atomEntries = rssItems.length > 0 ? [] : rawXml.match(/<entry\b[\s\S]*?<\/entry>/gi) || [];
  const itemBlocks = rssItems.length > 0 ? rssItems : atomEntries;

  for (const block of itemBlocks.slice(0, 28)) {
    const rawTitle = extractXmlTag(block, 'title');
    const rawDesc = extractXmlTag(block, 'description') || extractXmlTag(block, 'summary');
    const rawContent = extractXmlTag(block, 'content:encoded') || extractXmlTag(block, 'content');
    const link = extractLinkUrl(block);
    const pubDate = decodeHtml(
      extractXmlTag(block, 'pubDate') ||
        extractXmlTag(block, 'published') ||
        extractXmlTag(block, 'updated')
    ).trim();
    const author = decodeHtml(
      extractXmlTag(block, 'dc:creator') ||
        extractXmlTag(block, 'author') ||
        extractXmlTag(block, 'name')
    ).trim();

    const title = decodeHtml(rawTitle);
    if (!title || !link || !/^https?:\/\//i.test(link)) continue;

    const descText = cleanDatelinePrefix(decodeHtml(rawDesc));
    const contentText = cleanDatelinePrefix(decodeHtml(rawContent));
    const rawSummary = descText.length >= 40 ? descText : contentText || descText;
    const summary =
      rawSummary.length > 220 ? `${rawSummary.slice(0, 217).trim()}...` : rawSummary;

    // Keep null when pubDate is missing so undated promo items never hijack #1 Latest Story
    const publishedAt = safeIso(pubDate);
    const imageUrl = extractImageUrl(block, rawDesc, rawContent);
    const teams = detectTeams(`${title} ${summary.slice(0, 140)}`);
    const category = classifyArticle(title, summary);

    articles.push({
      id: `news-${stableHash(`${source}:${link}`)}`,
      title,
      summary: summary && summary.toLowerCase() !== title.toLowerCase() ? summary : '',
      url: link,
      source,
      author: author && author.length <= 45 ? author : null,
      publishedAt,
      imageUrl,
      teams,
      category,
    });
  }

  return articles;
}

async function fetchFeedSafe({ url, source }) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 4200);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      cache: 'no-store',
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; HotStoveTracker/3.3; +https://github.com/Hot-Stove-Tracker)',
        Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*',
      },
    });
    if (!res.ok) return { source, ok: false, articles: [] };
    const xml = await res.text();
    if (!xml || (!xml.includes('<item') && !xml.includes('<entry'))) {
      return { source, ok: false, articles: [] };
    }
    return { source, ok: true, articles: parseFeedXml(xml, source) };
  } catch {
    return { source, ok: false, articles: [] };
  } finally {
    clearTimeout(timer);
  }
}

export default async function handler(req, res) {
  const forceRefresh = req.query?.force === '1';
  res.setHeader(
    'Cache-Control',
    forceRefresh ? 'no-store' : 'public, s-maxage=180, stale-while-revalidate=600'
  );

  try {
    const results = await Promise.all(NEWS_FEEDS.map(fetchFeedSafe));
    const seenUrls = new Set();
    const seenTitles = new Set();
    const merged = [];
    const activeSources = [];

    for (const r of results) {
      if (r.ok && r.articles.length > 0) activeSources.push(r.source);
      for (const art of r.articles) {
        const cleanUrl = art.url.split('?')[0].replace(/\/+$/, '').toLowerCase();
        const titleKey = normalizeTitleKey(art.title);
        if (seenUrls.has(cleanUrl) || (titleKey && seenTitles.has(titleKey))) continue;
        seenUrls.add(cleanUrl);
        if (titleKey) seenTitles.add(titleKey);
        merged.push(art);
      }
    }

    merged.sort((a, b) => {
      const ta = a.publishedAt ? new Date(a.publishedAt).getTime() : 0;
      const tb = b.publishedAt ? new Date(b.publishedAt).getTime() : 0;
      return tb - ta;
    });

    const lockoutCount = merged.filter((a) => a.category === 'lockout').length;

    return res.status(200).json({
      fetchedAt: new Date().toISOString(),
      feedsOk: activeSources.length,
      sources: activeSources,
      lockoutActive: lockoutCount > 0,
      count: merged.length,
      articles: merged.slice(0, 90),
    });
  } catch (err) {
    return res.status(500).json({ error: `Failed to fetch MLB news: ${err.message}` });
  }
}
