const MLB_TEAM_ID_TO_ABBR = {
  108: 'LAA', 109: 'ARI', 110: 'BAL', 111: 'BOS', 112: 'CHC',
  113: 'CIN', 114: 'CLE', 115: 'COL', 116: 'DET', 117: 'HOU',
  118: 'KC',  119: 'LAD', 120: 'WSH', 121: 'NYM', 133: 'ATH',
  134: 'PIT', 135: 'SD',  136: 'SEA', 137: 'SF',  138: 'STL',
  139: 'TB',  140: 'TEX', 141: 'TOR', 142: 'MIN', 143: 'PHI',
  144: 'ATL', 145: 'CWS', 146: 'MIA', 147: 'NYY', 158: 'MIL',
};

// Lightweight in-memory cache for Savant CSV tables (persists across warm serverless invocations)
const SAVANT_CACHE = new Map();
const SAVANT_TTL_MS = 6 * 60 * 60 * 1000;

async function fetchWithTimeout(url, timeoutMs = 4500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'HotStoveTracker/2.9' },
    });
  } finally {
    clearTimeout(timer);
  }
}

function parseCsv(text) {
  const lines = (text || '').trim().split(/\r?\n/);
  if (lines.length < 2) return [];
  const splitLine = (line) => {
    const out = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === ',' && !inQuotes) {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };

  const headers = splitLine(lines[0]).map((h) => h.replace(/^\uFEFF/, '').trim().toLowerCase());
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i]) continue;
    const cols = splitLine(lines[i]);
    const obj = {};
    for (let j = 0; j < headers.length; j++) {
      obj[headers[j]] = cols[j] ?? '';
    }
    rows.push(obj);
  }
  return rows;
}

async function fetchSavantCsvMap(cacheKey, url) {
  const cached = SAVANT_CACHE.get(cacheKey);
  if (cached && Date.now() - cached.ts < SAVANT_TTL_MS) {
    return cached.map;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3800);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'HotStoveTracker/1.6' },
    });
    if (!res.ok) return null;
    const text = await res.text();
    const rows = parseCsv(text);
    const map = new Map();
    for (const r of rows) {
      const pid = String(r.player_id || '').trim();
      if (pid) map.set(pid, r);
    }
    if (map.size > 0) {
      SAVANT_CACHE.set(cacheKey, { ts: Date.now(), map });
    }
    return map;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

function toNum(val) {
  if (val === undefined || val === null || val === '' || val === 'NaN') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

async function fetchPlayerSavant(playerId, year, isPitcher) {
  const yrNum = Number(year);
  if (!Number.isFinite(yrNum) || yrNum < 2015) {
    return { year: yrNum || null, available: false, reason: 'Statcast tracking began in 2015.' };
  }

  const savantType = isPitcher ? 'pitcher' : 'batter';
  const pctUrl = `https://baseballsavant.mlb.com/leaderboard/percentile-rankings?type=${savantType}&year=${yrNum}&csv=true`;
  const expUrl = `https://baseballsavant.mlb.com/leaderboard/expected_statistics?type=${savantType}&year=${yrNum}&position=&team=&min=1&csv=true`;

  const [pctMap, expMap] = await Promise.all([
    fetchSavantCsvMap(`pct-${savantType}-${yrNum}`, pctUrl),
    fetchSavantCsvMap(`exp-${savantType}-${yrNum}`, expUrl),
  ]);

  const pidStr = String(playerId);
  const pctRow = pctMap?.get(pidStr) || null;
  const expRow = expMap?.get(pidStr) || null;

  if (!pctRow && !expRow) {
    return {
      year: yrNum,
      available: false,
      reason: `No Baseball Savant Statcast data available for ${yrNum}.`,
    };
  }

  const metricDefs = isPitcher
    ? [
        ['xera', 'xERA'],
        ['xwoba', 'xwOBA Allowed'],
        ['fb_velocity', 'Fastball Velo'],
        ['exit_velocity', 'Avg Exit Velo'],
        ['chase_percent', 'Chase %'],
        ['whiff_percent', 'Whiff %'],
        ['k_percent', 'K %'],
        ['bb_percent', 'BB %'],
        ['brl_percent', 'Barrel %'],
        ['hard_hit_percent', 'Hard-Hit %'],
        ['fb_spin', 'Fastball Spin'],
        ['extension', 'Extension'],
      ]
    : [
        ['xwoba', 'xwOBA'],
        ['xba', 'xBA'],
        ['xslg', 'xSLG'],
        ['exit_velocity', 'Avg Exit Velo'],
        ['brl_percent', 'Barrel %'],
        ['hard_hit_percent', 'Hard-Hit %'],
        ['bat_speed', 'Bat Speed'],
        ['squared_up_rate', 'Squared-Up %'],
        ['chase_percent', 'Chase %'],
        ['whiff_percent', 'Whiff %'],
        ['k_percent', 'K %'],
        ['bb_percent', 'BB %'],
        ['sprint_speed', 'Sprint Speed'],
        ['oaa', 'Fielding (OAA)'],
        ['arm_strength', 'Arm Strength'],
      ];

  const percentiles = [];
  if (pctRow) {
    for (const [col, label] of metricDefs) {
      const val = toNum(pctRow[col]);
      if (val !== null) {
        percentiles.push({ key: col, label, value: Math.round(val) });
      }
    }
  }

  const expected = expRow
    ? {
        pa: toNum(expRow.pa),
        bip: toNum(expRow.bip),
        ba: expRow.ba || null,
        xba: expRow.est_ba || null,
        baDiff: expRow.est_ba_minus_ba_diff || null,
        slg: expRow.slg || null,
        xslg: expRow.est_slg || null,
        slgDiff: expRow.est_slg_minus_slg_diff || null,
        woba: expRow.woba || null,
        xwoba: expRow.est_woba || null,
        wobaDiff: expRow.est_woba_minus_woba_diff || null,
        era: expRow.era || null,
        xera: expRow.xera || null,
        eraDiff: expRow.era_minus_xera_diff || null,
      }
    : null;

  return {
    year: yrNum,
    available: percentiles.length > 0 || Boolean(expected),
    percentiles,
    expected,
  };
}

function mapSeasonSplits(block) {
  const rows = (block?.splits || [])
    .filter((sp) => sp.season && sp.stat)
    .map((sp, idx) => {
      const isCombined = Boolean((!sp.team && sp.numTeams) || (sp.numTeams && sp.numTeams > 1));
      return {
        season: String(sp.season),
        team: isCombined
          ? `${sp.numTeams} TM`
          : MLB_TEAM_ID_TO_ABBR[sp.team?.id] ||
            sp.team?.abbreviation ||
            sp.team?.name?.slice(0, 3).toUpperCase() ||
            'MLB',
        isCombined,
        _idx: idx,
        stat: sp.stat,
      };
    });

  // Sort newest season first; within the same season, put the combined multi-team total row FIRST
  rows.sort((a, b) => {
    const yrDiff = Number(b.season) - Number(a.season);
    if (yrDiff !== 0) return yrDiff;
    if (a.isCombined !== b.isCombined) return a.isCombined ? -1 : 1;
    return a._idx - b._idx;
  });

  return rows.map(({ _idx, ...rest }) => rest);
}

function extractGroupStats(statsArray, groupName) {
  const arr = statsArray || [];
  const yby = arr.find(
    (s) =>
      (s?.group?.displayName || '').toLowerCase() === groupName &&
      (s?.type?.displayName || '').toLowerCase() === 'yearbyyear'
  );
  const career = arr.find(
    (s) =>
      (s?.group?.displayName || '').toLowerCase() === groupName &&
      (s?.type?.displayName || '').toLowerCase() === 'career'
  );
  return {
    seasons: mapSeasonSplits(yby),
    career: career?.splits?.[0]?.stat || null,
  };
}

const SPLIT_ORDER = { h: 1, a: 2, vl: 3, vr: 4 };

function extractSitSplits(statsArray, groupName) {
  const block = (statsArray || []).find(
    (s) =>
      (s?.group?.displayName || '').toLowerCase() === groupName &&
      (s?.type?.displayName || '').toLowerCase() === 'statsplits'
  );

  // MLB returns separate rows per team PLUS a combined season total row for traded players.
  // Group by split.code and keep ONLY the combined season total (or single-team row) to prevent duplicate rows.
  const byCode = new Map();
  for (const sp of block?.splits || []) {
    const code = sp?.split?.code;
    if (!code || !sp.split?.description || !sp.stat) continue;

    const isCombined = Boolean(!sp.team || (sp.numTeams && sp.numTeams > 1));
    const entry = {
      code,
      label: sp.split.description,
      team: isCombined
        ? (sp.numTeams && sp.numTeams > 1 ? `${sp.numTeams} TM` : 'Total')
        : (MLB_TEAM_ID_TO_ABBR[sp.team?.id] || sp.team?.abbreviation || 'MLB'),
      isCombined,
      stat: sp.stat,
    };

    const existing = byCode.get(code);
    if (!existing) {
      byCode.set(code, entry);
    } else if (isCombined && !existing.isCombined) {
      byCode.set(code, entry);
    } else if (isCombined === existing.isCombined) {
      // Fallback if neither flags numTeams: prefer the row with larger sample (PA / AB / IP)
      const curSample =
        Number(sp.stat.plateAppearances || 0) ||
        Number(sp.stat.atBats || 0) ||
        parseFloat(sp.stat.inningsPitched || 0);
      const prevSample =
        Number(existing.stat.plateAppearances || 0) ||
        Number(existing.stat.atBats || 0) ||
        parseFloat(existing.stat.inningsPitched || 0);
      if (curSample > prevSample) {
        byCode.set(code, entry);
      }
    }
  }

  return Array.from(byCode.values()).sort(
    (a, b) => (SPLIT_ORDER[a.code] || 99) - (SPLIT_ORDER[b.code] || 99)
  );
}

async function handleSearch(q, res) {
  res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=600');
  const trimmed = String(q || '').trim();
  if (trimmed.length < 2) {
    return res.status(200).json({ results: [] });
  }

  try {
    const url = `https://statsapi.mlb.com/api/v1/people/search?names=${encodeURIComponent(trimmed)}&hydrate=currentTeam`;
    const r = await fetchWithTimeout(url, 4000);
    if (!r.ok) {
      return res.status(r.status).json({ error: `MLB search API returned ${r.status}` });
    }
    const data = await r.json();
    const people = data?.people || [];

    // Exclude minor-league / unranked prospects (players who have never debuted in MLB),
    // while keeping active, retired, older, and discontinued-team MLB players.
    // For discontinued or unavailable teams, omit teamAbbr & teamName cleanly (null).
    const results = people
      .filter((p) => Boolean(p?.id && p?.fullName && p?.mlbDebutDate))
      .map((p) => {
        const activeTeamAbbr = MLB_TEAM_ID_TO_ABBR[p.currentTeam?.id] || null;
        return {
          id: p.id,
          fullName: p.fullName || 'Unknown',
          position: p.primaryPosition?.abbreviation || 'MLB',
          age: p.currentAge || null,
          active: Boolean(p.active),
          mlbDebutDate: p.mlbDebutDate || '',
          isProspect: false,
          teamAbbr: activeTeamAbbr,
          teamName: activeTeamAbbr ? (p.currentTeam?.name || null) : null,
        };
      })
      .sort((a, b) => {
        const aRank = a.active && a.teamAbbr ? 3 : a.active ? 2 : 1;
        const bRank = b.active && b.teamAbbr ? 3 : b.active ? 2 : 1;
        if (bRank !== aRank) return bRank - aRank;
        return (b.mlbDebutDate || '').localeCompare(a.mlbDebutDate || '');
      })
      .slice(0, 12);

    return res.status(200).json({ query: trimmed, results });
  } catch (err) {
    return res.status(500).json({ error: `Player search failed: ${err.message}` });
  }
}


// In-memory caches for lockout-proof player photo resolution
const PHOTO_URL_CACHE = new Map(); // key: `${id}:${w}` -> { ts, url: string | null, source?: string }
const PHOTO_HIT_TTL_MS = 6 * 60 * 60 * 1000;
const PHOTO_MISS_TTL_MS = 2 * 60 * 1000; // Short miss TTL so transient ESPN/MLB hiccups never stick!
const BLOCKED_MLB_FP_CACHE = new Map(); // width -> { ts, fingerprints: Array<{ etag, length, headHex, tailHex }>, lockoutDetected: boolean }
const BLOCKED_FP_TTL_MS = 30 * 60 * 1000;
let LAST_LOCKOUT_STATE = null;

function stripAccents(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function normalizePhotoName(name) {
  return stripAccents(name)
    .toLowerCase()
    .replace(/\b(jr\.?|sr\.?|ii|iii|iv)\b/g, '')
    // Merge dotted initials like "J.T." -> "jt" and "C. J." -> "cj"
    .replace(/\b([a-z])\.\s*([a-z])\.(?=\s|$)/g, '$1$2')
    .replace(/[-']/g, ' ')
    .replace(/[^a-z]+/g, ' ')
    .trim();
}

function compactAlpha(str) {
  return stripAccents(str)
    .toLowerCase()
    .replace(/\b(jr\.?|sr\.?|ii|iii|iv)\b/g, '')
    .replace(/[^a-z]+/g, '');
}

function sliceHex(buf, start, len) {
  const safeStart = Math.max(0, Math.min(start, buf.byteLength));
  const safeLen = Math.max(0, Math.min(len, buf.byteLength - safeStart));
  const view = new Uint8Array(buf, safeStart, safeLen);
  let hex = '';
  for (let i = 0; i < view.length; i++) {
    hex += view[i].toString(16).padStart(2, '0');
  }
  return hex;
}

function makeImageFingerprint(buf, etag = '') {
  return {
    etag: String(etag || '').trim(),
    length: buf.byteLength,
    headHex: sliceHex(buf, 0, 512),
    tailHex: sliceHex(buf, Math.max(0, buf.byteLength - 256), 256),
  };
}

function fingerprintsMatch(a, b) {
  if (!a || !b) return false;
  if (a.etag && b.etag && a.etag === b.etag) return true;
  return a.length === b.length && a.headHex === b.headHex && a.tailHex === b.tailHex;
}

async function fetchImageBytes(url, timeoutMs = 2800) {
  try {
    const r = await fetchWithTimeout(url, timeoutMs);
    if (!r.ok) return null;
    const ct = (r.headers.get('content-type') || '').toLowerCase();
    if (!ct.startsWith('image/')) return null;
    const buf = await r.arrayBuffer();
    if (buf.byteLength < 600) return null;
    return {
      url,
      buf,
      contentType: ct,
      fp: makeImageFingerprint(buf, r.headers.get('etag') || ''),
    };
  } catch {
    return null;
  }
}

/**
 * Dynamically detects BOTH MLB's generic gray silhouette (people/0) AND any
 * active MLB lockout placeholder graphic (the navy/white home-plate icon).
 * Compares two active MLB superstars (Aaron Judge 592450 & Shohei Ohtani 660271):
 * - During a lockout, MLB serves the exact same home-plate image for both -> blocked!
 * - Once the lockout ends, they have different faces -> MLB photos auto-restore!
 */
async function getBlockedMlbFingerprints(width) {
  const cached = BLOCKED_MLB_FP_CACHE.get(width);
  if (cached && Date.now() - cached.ts < BLOCKED_FP_TTL_MS) {
    return cached;
  }

  const genericUrl = `https://img.mlbstatic.com/mlb-photos/image/upload/d_people:generic:headshot:67:current.png/w_${width},q_auto:best,f_png/v1/people/0/headshot/67/current`;
  const judgeUrl = `https://img.mlbstatic.com/mlb-photos/image/upload/w_${width},q_auto:best,f_png/v1/people/592450/headshot/67/current`;
  const ohtaniUrl = `https://img.mlbstatic.com/mlb-photos/image/upload/w_${width},q_auto:best,f_png/v1/people/660271/headshot/67/current`;

  const [genericImg, judgeImg, ohtaniImg] = await Promise.all([
    fetchImageBytes(genericUrl, 2400),
    fetchImageBytes(judgeUrl, 2400),
    fetchImageBytes(ohtaniUrl, 2400),
  ]);

  const fingerprints = [];
  if (genericImg?.fp) fingerprints.push(genericImg.fp);

  let lockoutDetected = false;
  if (judgeImg?.fp && ohtaniImg?.fp && fingerprintsMatch(judgeImg.fp, ohtaniImg.fp)) {
    lockoutDetected = true;
    fingerprints.push(judgeImg.fp);
  }

  if (LAST_LOCKOUT_STATE !== null && LAST_LOCKOUT_STATE !== lockoutDetected) {
    // Lockout started or ended — flush cached photo URLs so players immediately switch back to MLB headshots
    PHOTO_URL_CACHE.clear();
  }
  LAST_LOCKOUT_STATE = lockoutDetected;

  const result = { ts: Date.now(), fingerprints, lockoutDetected };
  BLOCKED_MLB_FP_CACHE.set(width, result);
  return result;
}

async function checkRealMlbHeadshot(url, blockedInfo) {
  const img = await fetchImageBytes(url, 2600);
  if (!img) return null;
  for (const fp of blockedInfo?.fingerprints || []) {
    if (fingerprintsMatch(img.fp, fp)) {
      return null; // Matches generic silhouette OR active lockout home-plate icon
    }
  }
  return img;
}

function scoreEspnCandidate(item, targetNorm, targetCompact, targetTokens) {
  const rawName = item?.displayName || item?.name || item?.fullName || item?.title || '';
  const candNorm = normalizePhotoName(rawName);
  if (!candNorm) return -1;

  // Verify baseball / MLB relevance across both ESPN search/v3 and search/v2 shapes
  const sport = String(item?.sport || '').toLowerCase();
  const league = String(item?.league || '').toLowerCase();
  const uid = String(item?.uid || '').toLowerCase();
  const subtitle = String(item?.subtitle || item?.description || '').toLowerCase();
  const linkStr = JSON.stringify(item?.link || item?.links || '').toLowerCase();
  const isMlb =
    sport === 'baseball' ||
    league === 'mlb' ||
    uid.includes('s:1~l:10') ||
    linkStr.includes('/mlb/') ||
    linkStr.includes('baseball') ||
    subtitle.includes('mlb');
  if (!isMlb) return -1;

  if (candNorm === targetNorm) return 100;
  const candCompact = compactAlpha(rawName);
  if (candCompact && targetCompact && candCompact === targetCompact) return 98;

  const candTokens = candNorm.split(' ').filter(Boolean);
  if (candTokens.length < 2 || targetTokens.length < 2) return -1;

  const targetLast = targetTokens[targetTokens.length - 1];
  const candLast = candTokens[candTokens.length - 1];
  if (candLast !== targetLast) return -1;

  // Join multi-part first names (e.g. "Ha Seong" -> "haseong", "J T" -> "jt")
  const candFirstJoined = candTokens.slice(0, -1).join('');
  const targetFirstJoined = targetTokens.slice(0, -1).join('');
  if (candFirstJoined === targetFirstJoined) return 96;
  if (candTokens[0] === targetTokens[0]) return 94;
  if (
    candFirstJoined.startsWith(targetFirstJoined) ||
    targetFirstJoined.startsWith(candFirstJoined) ||
    candTokens[0].startsWith(targetTokens[0]) ||
    targetTokens[0].startsWith(candTokens[0])
  ) {
    return 85;
  }
  if (candTokens[0][0] === targetTokens[0][0]) return 65;
  return -1;
}

function extractEspnHeadshotUrls(item) {
  const urls = [];
  const pushUnique = (u) => {
    if (u && /^https?:\/\//i.test(u) && !u.includes('default-player') && !urls.includes(u)) {
      urls.push(u);
    }
  };

  // Prefer deterministic transparent PNG headshot via ESPN numeric athlete ID
  const rawId = String(item?.id || '').trim();
  if (/^\d+$/.test(rawId)) {
    pushUnique(`https://a.espncdn.com/i/headshots/mlb/players/full/${rawId}.png`);
  }
  const uidMatch = String(item?.uid || '').match(/~a:(\d+)/);
  if (uidMatch) {
    pushUnique(`https://a.espncdn.com/i/headshots/mlb/players/full/${uidMatch[1]}.png`);
  }
  const linkStr = JSON.stringify(item?.link || item?.links || '');
  const linkIdMatch = linkStr.match(/\/mlb\/player\/_\/id\/(\d+)/i);
  if (linkIdMatch) {
    pushUnique(`https://a.espncdn.com/i/headshots/mlb/players/full/${linkIdMatch[1]}.png`);
  }

  const direct =
    item?.image?.default ||
    item?.headshot?.href ||
    (typeof item?.image === 'string' ? item.image : null);
  pushUnique(direct);

  return urls;
}

async function resolveEspnHeadshot(playerName) {
  const cleanName = stripAccents(playerName)
    .replace(/\b(Jr\.?|Sr\.?|III|II|IV)\b/gi, '')
    .trim();
  const targetNorm = normalizePhotoName(playerName);
  const targetCompact = compactAlpha(playerName);
  if (!targetNorm || targetNorm.length < 3) return null;
  const targetTokens = targetNorm.split(' ').filter(Boolean);

  const searchUrls = [
    `https://site.web.api.espn.com/apis/common/v3/search?region=us&lang=en&query=${encodeURIComponent(cleanName)}&limit=8&type=player&sport=baseball&league=mlb`,
    `https://site.web.api.espn.com/apis/search/v2?query=${encodeURIComponent(cleanName)}&limit=8&type=player`,
  ];

  for (const searchUrl of searchUrls) {
    try {
      const r = await fetchWithTimeout(searchUrl, 2800);
      if (!r.ok) continue;
      const json = await r.json();

      const items = [];
      if (Array.isArray(json?.items)) {
        items.push(...json.items);
      }
      if (Array.isArray(json?.results)) {
        for (const group of json.results) {
          if (Array.isArray(group?.contents)) {
            items.push(...group.contents);
          }
        }
      }

      const ranked = items
        .map((item) => ({
          item,
          score: scoreEspnCandidate(item, targetNorm, targetCompact, targetTokens),
          urls: extractEspnHeadshotUrls(item),
        }))
        .filter((x) => x.score >= 65 && x.urls.length > 0)
        .sort((a, b) => b.score - a.score);

      for (const cand of ranked.slice(0, 2)) {
        for (const url of cand.urls.slice(0, 2)) {
          const img = await fetchImageBytes(url, 2200);
          if (img && img.buf.byteLength >= 1000) {
            return { ...img, source: 'espn' };
          }
        }
      }
    } catch {
      // Try next search endpoint
    }
  }
  return null;
}

async function resolvePlayerNameForPhoto(playerId, queryName) {
  let name = String(queryName || '').trim();
  if (
    name &&
    name.toLowerCase() !== 'mlb player' &&
    name.toLowerCase() !== 'player' &&
    name.toLowerCase() !== 'unknown'
  ) {
    return name;
  }
  try {
    const pRes = await fetchWithTimeout(`https://statsapi.mlb.com/api/v1/people/${playerId}`, 2200);
    if (pRes.ok) {
      const pJson = await pRes.json();
      name = pJson?.people?.[0]?.fullName || '';
    }
  } catch {
    // ignore
  }
  return name;
}

async function handlePhoto(req, res) {
  const playerId = String(req.query?.id || '').trim();
  if (!/^\d+$/.test(playerId)) {
    return res.status(400).end();
  }

  const reqW = Number(req.query?.w) >= 280 ? 320 : 213;
  const proxyMode = req.query?.proxy === '1';
  const debugMode = req.query?.debug === '1';
  const cacheKey = `${playerId}:${reqW}`;

  // Serve cached resolution immediately if warm (short 2-min TTL for misses, 6h for real hits)
  const cached = !debugMode ? PHOTO_URL_CACHE.get(cacheKey) : null;
  if (cached) {
    const ttl = cached.url ? PHOTO_HIT_TTL_MS : PHOTO_MISS_TTL_MS;
    if (Date.now() - cached.ts < ttl) {
      if (!cached.url) {
        res.setHeader('Cache-Control', 'no-store');
        return res.status(404).end();
      }
      if (!proxyMode) {
        res.setHeader('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=86400');
        res.setHeader('Location', cached.url);
        return res.status(302).end();
      }
      const img = await fetchImageBytes(cached.url, 3200);
      if (img) {
        res.setHeader('Content-Type', img.contentType || 'image/png');
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=86400');
        return res.status(200).send(Buffer.from(img.buf));
      }
    }
  }

  // 1. Detect generic silhouette & active MLB lockout home-plate placeholder
  const blockedInfo = await getBlockedMlbFingerprints(reqW);
  const mlbPrimaryUrl = `https://img.mlbstatic.com/mlb-photos/image/upload/w_${reqW},q_auto:best,f_png/v1/people/${playerId}/headshot/67/current`;

  let resolved = null;
  let resolvedNameUsed = String(req.query?.name || '').trim();

  if (blockedInfo.lockoutDetected) {
    // During an active MLB lockout, run MLB check + ESPN lookup IN PARALLEL to slash cold-burst latency in half!
    // Non-40-man players (like Carson Benge) still win on MLB; locked-out MLBPA players resolve cleanly via ESPN.
    const [mlbImg, espnResult] = await Promise.all([
      checkRealMlbHeadshot(mlbPrimaryUrl, blockedInfo),
      (async () => {
        resolvedNameUsed = await resolvePlayerNameForPhoto(playerId, resolvedNameUsed);
        return resolvedNameUsed ? resolveEspnHeadshot(resolvedNameUsed) : null;
      })(),
    ]);
    if (mlbImg) {
      resolved = { ...mlbImg, source: 'mlb' };
    } else if (espnResult) {
      resolved = espnResult;
    }
  } else {
    // Normal (non-lockout) mode: fast single-hop MLB check first, ESPN fallback only if MLB photo is missing
    const mlbImg = await checkRealMlbHeadshot(mlbPrimaryUrl, blockedInfo);
    if (mlbImg) {
      resolved = { ...mlbImg, source: 'mlb' };
    } else {
      resolvedNameUsed = await resolvePlayerNameForPhoto(playerId, resolvedNameUsed);
      if (resolvedNameUsed) {
        resolved = await resolveEspnHeadshot(resolvedNameUsed);
      }
    }
  }

  // 2. Final fallback: MLB MiLB headshot (for prospects/call-ups not yet on ESPN)
  if (!resolved) {
    const milbUrl = `https://img.mlbstatic.com/mlb-photos/image/upload/w_${reqW},q_auto:best,f_png/v1/people/${playerId}/headshot/milb/current`;
    const milbImg = await checkRealMlbHeadshot(milbUrl, blockedInfo);
    if (milbImg) {
      resolved = { ...milbImg, source: 'milb' };
    }
  }

  if (debugMode) {
    return res.status(200).json({
      playerId,
      name: resolvedNameUsed,
      lockoutDetected: blockedInfo.lockoutDetected,
      blockedCount: blockedInfo.fingerprints.length,
      resolvedSource: resolved?.source || null,
      resolvedUrl: resolved?.url || null,
    });
  }

  if (!resolved) {
    PHOTO_URL_CACHE.set(cacheKey, { ts: Date.now(), url: null });
    res.setHeader('Cache-Control', 'no-store');
    return res.status(404).end();
  }

  PHOTO_URL_CACHE.set(cacheKey, { ts: Date.now(), url: resolved.url, source: resolved.source });
  res.setHeader('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=86400');

  if (proxyMode) {
    res.setHeader('Content-Type', resolved.contentType || 'image/png');
    res.setHeader('Access-Control-Allow-Origin', '*');
    return res.status(200).send(Buffer.from(resolved.buf));
  }

  res.setHeader('Location', resolved.url);
  return res.status(302).end();
}

export default async function handler(req, res) {
  if (req.query?.photo === '1' || req.query?.photo === '2' || req.query?.photo === '3') {
    return handlePhoto(req, res);
  }
  if (req.query?.q) {
    return handleSearch(req.query.q, res);
  }

  res.setHeader('Cache-Control', 's-maxage=1800, stale-while-revalidate=3600');

  const playerId = req.query?.id;
  if (!playerId || !/^\d+$/.test(String(playerId))) {
    return res.status(400).json({ error: 'Valid numeric MLB player id or search query q is required' });
  }

  try {
    const [personRes, postRes] = await Promise.all([
      fetchWithTimeout(
        `https://statsapi.mlb.com/api/v1/people/${playerId}?hydrate=currentTeam,stats(group=[hitting,pitching],type=[yearByYear,career])`,
        4500
      ),
      fetchWithTimeout(
        `https://statsapi.mlb.com/api/v1/people/${playerId}/stats?stats=yearByYear,career&group=hitting,pitching&gameType=P`,
        4000
      ).catch(() => null),
    ]);

    if (!personRes.ok) {
      return res.status(personRes.status).json({ error: `MLB API returned ${personRes.status}` });
    }

    const data = await personRes.json();
    const person = data?.people?.[0];
    if (!person) {
      return res.status(404).json({ error: 'Player not found' });
    }

    const postData = postRes && postRes.ok ? await postRes.json() : { stats: [] };

    const posAbbr = person.primaryPosition?.abbreviation || 'MLB';
    const isPitcher =
      person.primaryPosition?.type === 'Pitcher' ||
      ['P', 'SP', 'RP', 'RHP', 'LHP'].includes(posAbbr);

    const hitting = extractGroupStats(person.stats, 'hitting');
    const pitching = extractGroupStats(person.stats, 'pitching');
    const postseason = {
      hitting: extractGroupStats(postData.stats, 'hitting'),
      pitching: extractGroupStats(postData.stats, 'pitching'),
    };

    const primaryStats = isPitcher ? pitching : hitting;
    const latestSeason = primaryStats.seasons?.[0]?.season || String(new Date().getFullYear());
    const requestedSavantYear = /^\d{4}$/.test(String(req.query?.savantYear || ''))
      ? String(req.query.savantYear)
      : latestSeason;
    const requestedSplitsYear = /^\d{4}$/.test(String(req.query?.splitsYear || ''))
      ? String(req.query.splitsYear)
      : latestSeason;
    const savantIsPitcher =
      req.query?.savantGroup === 'pitching'
        ? true
        : req.query?.savantGroup === 'hitting'
        ? false
        : isPitcher;

    // Fetch Situational Splits + Baseball Savant Statcast in parallel
    const [splitsRes, savant] = await Promise.all([
      fetchWithTimeout(
        `https://statsapi.mlb.com/api/v1/people/${playerId}/stats?stats=statSplits&group=hitting,pitching&season=${requestedSplitsYear}&sitCodes=vl,vr,h,a`,
        4000
      ).catch(() => null),
      fetchPlayerSavant(playerId, requestedSavantYear, savantIsPitcher),
    ]);

    const splitsJson = splitsRes && splitsRes.ok ? await splitsRes.json() : { stats: [] };
    const splits = {
      season: requestedSplitsYear,
      hitting: extractSitSplits(splitsJson.stats, 'hitting'),
      pitching: extractSitSplits(splitsJson.stats, 'pitching'),
    };

    const isTwoWay =
      (hitting.seasons.some((s) => Number(s.stat?.atBats || 0) >= 30) &&
        pitching.seasons.some((s) => parseFloat(s.stat?.inningsPitched || 0) >= 15)) ||
      posAbbr === 'TWP';

    const currentTeamAbbr = MLB_TEAM_ID_TO_ABBR[person.currentTeam?.id] || null;
    const birthPlace = [person.birthCity, person.birthStateProvince, person.birthCountry]
      .filter(Boolean)
      .join(', ');

    return res.status(200).json({
      id: person.id,
      fullName: person.fullName,
      nickName: person.nickName || '',
      primaryNumber: person.primaryNumber || '',
      position: posAbbr,
      positionName: person.primaryPosition?.name || posAbbr,
      isPitcher,
      isTwoWay,
      active: Boolean(person.active),
      isProspect: !Boolean(person.mlbDebutDate),
      currentTeamAbbr,
      currentTeamName: currentTeamAbbr ? (person.currentTeam?.name || null) : null,
      age: person.currentAge || '—',
      birthDate: person.birthDate || '',
      birthPlace,
      bats: person.batSide?.code || '—',
      throws: person.pitchHand?.code || '—',
      height: person.height || '',
      weight: person.weight || '',
      mlbDebutDate: person.mlbDebutDate || '',
      draftYear: person.draftYear || null,
      // Backward-compatible primary fields + full multi-group profile
      seasons: primaryStats.seasons,
      career: primaryStats.career,
      hitting,
      pitching,
      postseason,
      splits,
      savant,
      links: {
        mlb: `https://www.mlb.com/player/${person.id}`,
        savant: `https://baseballsavant.mlb.com/savant-player/${person.id}`,
        bref: `https://www.baseball-reference.com/search/search.fcgi?search=${encodeURIComponent(person.fullName)}`,
      },
    });
  } catch (err) {
    return res.status(500).json({ error: `Failed to fetch player profile: ${err.message}` });
  }
}
