const MLB_TEAM_ID_TO_ABBR = {
  108: 'LAA', 109: 'ARI', 110: 'BAL', 111: 'BOS', 112: 'CHC',
  113: 'CIN', 114: 'CLE', 115: 'COL', 116: 'DET', 117: 'HOU',
  118: 'KC',  119: 'LAD', 120: 'WSH', 121: 'NYM', 133: 'ATH',
  134: 'PIT', 135: 'SD',  136: 'SEA', 137: 'SF',  138: 'STL',
  139: 'TB',  140: 'TEX', 141: 'TOR', 142: 'MIN', 143: 'PHI',
  144: 'ATL', 145: 'CWS', 146: 'MIA', 147: 'NYY', 158: 'MIL',
};

const ALL_MLB_TEAM_IDS = Object.keys(MLB_TEAM_ID_TO_ABBR).join(',');

// Warm in-memory fallback so a momentary MLB Stats API hiccup never wipes the board
const LAST_GOOD_FA_CACHE = new Map();
const LAST_GOOD_TTL_MS = 6 * 60 * 60 * 1000;

function isPrimaryPitcher(person) {
  const abbr = person?.primaryPosition?.abbreviation || '';
  const type = person?.primaryPosition?.type || '';
  return type === 'Pitcher' || ['P', 'SP', 'RP', 'RHP', 'LHP'].includes(abbr);
}

function getPreferredStatSplit(person) {
  const stats = person?.stats || [];
  const wantsPitching = isPrimaryPitcher(person);
  const preferredGroup = wantsPitching ? 'pitching' : 'hitting';

  const preferred = stats.find(
    (s) => (s?.group?.displayName || '').toLowerCase() === preferredGroup && s?.splits?.[0]?.stat
  );
  if (preferred) {
    return { group: preferredGroup, stat: preferred.splits[0].stat };
  }

  const fallback = stats.find((s) => s?.splits?.[0]?.stat);
  if (fallback) {
    return {
      group: (fallback?.group?.displayName || '').toLowerCase(),
      stat: fallback.splits[0].stat,
    };
  }
  return null;
}

function formatStatLine(person) {
  const picked = getPreferredStatSplit(person);
  if (!picked) return '';
  const { group, stat: split } = picked;

  if (group === 'pitching' && (split.inningsPitched || split.era)) {
    const svText = Number(split.saves || 0) >= 5 ? ` • ${split.saves} SV` : '';
    return `${split.era || '—'} ERA • ${split.whip || '—'} WHIP • ${split.strikeOuts ?? 0} K (${split.inningsPitched || '0'} IP)${svText}`;
  }
  if (group === 'hitting' && (split.atBats > 0 || split.avg)) {
    return `${split.avg || '—'} AVG • ${split.homeRuns ?? 0} HR • ${split.ops || '—'} OPS`;
  }
  return '';
}

function safeNum(val, fallback = 0) {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function safeFloat(val, fallback = 0) {
  const n = parseFloat(val);
  return Number.isFinite(n) ? n : fallback;
}

async function fetchWithTimeout(url, timeoutMs = 6500) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': 'HotStoveTracker/3.6' },
    });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJsonWithRetry(url, timeoutMs = 6500, retries = 1) {
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetchWithTimeout(url, timeoutMs);
      if (res.ok) {
        return await res.json();
      }
    } catch {
      // Retry on transient timeout / network blip
    }
  }
  return null;
}

function buildDateWindows(startIso, endIso, windowDays = 21) {
  const windows = [];
  const startDt = new Date(`${startIso}T00:00:00Z`);
  const endDt = new Date(`${endIso}T00:00:00Z`);
  if (Number.isNaN(startDt.getTime()) || Number.isNaN(endDt.getTime()) || startDt > endDt) {
    return [{ start: startIso, end: endIso }];
  }

  let cursor = new Date(startDt.getTime());
  while (cursor <= endDt) {
    const winStart = cursor.toISOString().slice(0, 10);
    const nextEnd = new Date(cursor.getTime() + (windowDays - 1) * 24 * 60 * 60 * 1000);
    const clampedEnd = nextEnd > endDt ? endDt : nextEnd;
    windows.push({ start: winStart, end: clampedEnd.toISOString().slice(0, 10) });
    cursor = new Date(clampedEnd.getTime() + 24 * 60 * 60 * 1000);
  }
  return windows;
}

function getPerformanceScore(person, isCareer = false) {
  const picked = getPreferredStatSplit(person);
  if (!picked) return 0;
  const { group, stat: split } = picked;

  if (group === 'hitting') {
    const ab = safeNum(split.atBats, 0);
    const bb = safeNum(split.baseOnBalls, 0);
    const pa = safeNum(split.plateAppearances, ab + bb);
    const hr = safeNum(split.homeRuns, 0);
    const sb = safeNum(split.stolenBases, 0);
    const ops = safeFloat(split.ops, 0.65);

    if (pa === 0 && ab === 0) return 0;

    if (isCareer) {
      const games = safeNum(split.gamesPlayed, 0);
      const opsAbove = Math.max(-0.08, ops - 0.69);
      const raw = (Math.min(games, 1600) * 0.14) + (opsAbove * 750 * Math.min(1, pa / 1500)) + (hr * 0.55) + (sb * 0.25);
      return Number.isFinite(raw) ? raw : 0;
    }

    const opsAbove = Math.max(-0.12, ops - 0.68);
    const paFactor = Math.min(pa, 680) / 550;
    const qualMult = Math.min(1.15, pa / 420);
    const raw = Math.max(1, (paFactor * 80) + (opsAbove * 1050 * qualMult) + (hr * 2.0) + (sb * 1.0));
    return Number.isFinite(raw) ? raw : 0;
  }

  if (group === 'pitching') {
    const ip = safeFloat(split.inningsPitched, 0);
    const ks = safeNum(split.strikeOuts, 0);
    const era = safeFloat(split.era, 6.0);
    const whip = safeFloat(split.whip, 1.6);
    const saves = safeNum(split.saves, 0);
    const holds = safeNum(split.holds, 0);

    if (ip <= 0) return 0;

    if (isCareer) {
      const eraScore = Math.max(-10, (4.45 - era) * 38) * Math.min(1, ip / 400);
      const raw = (Math.min(ip, 2000) * 0.14) + (Math.min(ks, 2200) * 0.08) + eraScore + (saves * 0.75) + (holds * 0.25);
      return Number.isFinite(raw) ? raw : 0;
    }

    const runsSaved = Math.max(-12, (4.65 - era) * (ip / 9));
    const whipBonus = ip >= 30 ? Math.max(-15, (1.35 - whip) * 65 * Math.min(1, ip / 90)) : 0;
    const raw = Math.max(1, (ip * 0.80) + (ks * 0.52) + (runsSaved * 4.5) + whipBonus + (saves * 2.1) + (holds * 0.9));
    return Number.isFinite(raw) ? raw : 0;
  }

  return 0;
}

function assignTier(score, isCareer) {
  if (isCareer) {
    if (score >= 340) return 'Elite';
    if (score >= 220) return 'Top Tier';
    if (score >= 115) return 'MLB Regular';
    return 'Depth';
  }
  if (score >= 310) return 'Elite';
  if (score >= 215) return 'Top Tier';
  if (score >= 120) return 'MLB Regular';
  return 'Depth';
}

export default async function handler(req, res) {
  const now = new Date();
  const currentYear = now.getFullYear();
  const defaultClassYear = now.getMonth() >= 9 ? currentYear : currentYear - 1;

  const rawClass = String(req.query?.classYear || req.query?.season || defaultClassYear);
  const classYear = /^\d{4}$/.test(rawClass) ? Number(rawClass) : defaultClassYear;
  const isCareer = String(req.query?.statMode || '').toLowerCase() === 'career';
  const forceRefresh = req.query?.force === '1';
  const cacheKey = `${classYear}:${isCareer ? 'career' : 'season'}`;

  const startDate = `${classYear}-10-20`;
  const endBound = new Date(`${classYear + 1}-04-05T00:00:00Z`);
  const endDateObj = endBound > now ? now : endBound;
  const endDate = endDateObj.toISOString().slice(0, 10);

  const faMap = new Map();
  const signedMap = new Map();

  // Split long offseason date span into fast parallel 21-day windows so MLB's API never times out
  const txWindows = buildDateWindows(startDate, endDate, 21);

  const [txPayloads, faJson] = await Promise.all([
    Promise.all(
      txWindows.map(({ start, end }) =>
        fetchJsonWithRetry(
          `https://statsapi.mlb.com/api/v1/transactions?teamId=${ALL_MLB_TEAM_IDS}&startDate=${start}&endDate=${end}`,
          6500,
          1
        )
      )
    ),
    fetchJsonWithRetry(
      `https://statsapi.mlb.com/api/v1/people/freeAgents?season=${classYear + 1}`,
      5500,
      1
    ),
  ]);

  // 1. Parse Official MLB Transactions across all offseason windows (Oct 20 -> Apr 5)
  for (const txData of txPayloads) {
    const rawTx = txData?.transactions || [];
    for (const tx of rawTx) {
      const pid = tx.person?.id;
      if (!pid) continue;

      const desc = (tx.description || '').toLowerCase();
      const txTime = tx.date ? new Date(tx.date).getTime() : 0;
      const fromAbbr = MLB_TEAM_ID_TO_ABBR[tx.fromTeam?.id] || null;
      const toAbbr = MLB_TEAM_ID_TO_ABBR[tx.toTeam?.id] || null;

      // Track MLB free-agency entries (skip minor-league affiliate releases/elections)
      const isExplicitFa =
        desc.includes('elected free agency') ||
        desc.includes('declared free agency') ||
        desc.includes('non-tendered') ||
        desc.includes('declined option') ||
        desc.includes('opted out');
      const isMlbRelease = tx.typeCode === 'REL' && Boolean(fromAbbr);

      if ((isExplicitFa || isMlbRelease) && !desc.includes('minor league')) {
        const teamAbbr = fromAbbr || toAbbr || 'MLB';
        const prev = faMap.get(pid);
        if (!prev || txTime >= prev.txTime) {
          faMap.set(pid, {
            playerId: pid,
            fullName: tx.person?.fullName || 'Unknown Player',
            position: 'MLB',
            lastTeam: teamAbbr,
            faDate: tx.date || `${classYear} Class`,
            txTime,
            priority: fromAbbr || toAbbr ? 2 : 1,
          });
        }
      }

      // Track subsequent MLB signings
      if (['SFA', 'SGN'].includes(tx.typeCode) && toAbbr) {
        const prevSign = signedMap.get(pid);
        if (!prevSign || txTime >= prevSign.txTime) {
          signedMap.set(pid, {
            team: toAbbr,
            date: tx.date || '',
            txTime,
          });
        }
      }
    }
  }

  // 2. Merge MLB /people/freeAgents?season={classYear + 1} if populated (adds posted players & confirms signings)
  if (Array.isArray(faJson?.freeAgents)) {
    for (const fa of faJson.freeAgents) {
      const pid = fa.player?.id;
      if (!pid) continue;
      const origAbbr = MLB_TEAM_ID_TO_ABBR[fa.originalTeam?.id] || 'MLB';
      const newAbbr = fa.newTeam?.id
        ? MLB_TEAM_ID_TO_ABBR[fa.newTeam.id] || fa.newTeam.abbreviation || null
        : null;

      if (!faMap.has(pid)) {
        faMap.set(pid, {
          playerId: pid,
          fullName: fa.player.fullName || 'Unknown Player',
          position: fa.position?.abbreviation || 'MLB',
          lastTeam: origAbbr,
          faDate: `${classYear} Class`,
          txTime: 0,
          priority: 3,
        });
      } else {
        const cur = faMap.get(pid);
        cur.priority = Math.max(cur.priority || 1, 3);
        if (cur.position === 'MLB' && fa.position?.abbreviation) {
          cur.position = fa.position.abbreviation;
        }
      }
      if (newAbbr && !signedMap.has(pid)) {
        signedMap.set(pid, {
          team: newAbbr,
          date: fa.dateSigned || '',
          txTime: Number.MAX_SAFE_INTEGER,
        });
      }
    }
  }

  const candidates = [];
  for (const [pid, entry] of faMap.entries()) {
    const signInfo = signedMap.get(pid);
    const signedAfterFa = Boolean(signInfo && signInfo.txTime >= entry.txTime);
    candidates.push({
      playerId: entry.playerId,
      fullName: entry.fullName,
      position: entry.position,
      lastTeam: entry.lastTeam,
      signedTeam: signedAfterFa ? signInfo.team : null,
      isSigned: signedAfterFa,
      signedDate: signedAfterFa ? signInfo.date : '',
      faDate: entry.faDate,
      priority: entry.priority || 1,
    });
  }

  // Prioritize official MLB free-agent list & MLB-team entries first before capping
  candidates.sort((a, b) => b.priority - a.priority || a.playerId - b.playerId);

  if (candidates.length === 0) {
    const fallback = LAST_GOOD_FA_CACHE.get(cacheKey);
    if (fallback && Date.now() - fallback.ts < LAST_GOOD_TTL_MS) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).json({ ...fallback.payload, staleFallback: true });
    }
    res.setHeader('Cache-Control', 'no-store');
    return res.status(503).json({
      error: 'MLB Stats API temporarily unavailable for free agents',
      classYear,
      statMode: isCareer ? 'career' : 'season',
      freeAgents: [],
    });
  }

  // 3. Hydrate candidates in parallel chunks of 100 with generous timeout + retry
  const limited = candidates.slice(0, 900);
  const hydrateParam = isCareer
    ? 'stats(group=[hitting,pitching],type=[career])'
    : `stats(group=[hitting,pitching],type=[season],season=${classYear})`;

  const chunks = [];
  for (let i = 0; i < limited.length; i += 100) {
    chunks.push(limited.slice(i, i + 100));
  }

  const peopleById = new Map();
  await Promise.all(
    chunks.map(async (chunk) => {
      const ids = chunk.map((c) => c.playerId).join(',');
      const pData = await fetchJsonWithRetry(
        `https://statsapi.mlb.com/api/v1/people?personIds=${ids}&hydrate=${hydrateParam}`,
        6500,
        1
      );
      for (const p of pData?.people || []) {
        peopleById.set(p.id, p);
      }
    })
  );

  const enriched = [];
  for (const c of limited) {
    const p = peopleById.get(c.playerId);
    const statLine = formatStatLine(p);
    const score = getPerformanceScore(p, isCareer);
    const pos = p?.primaryPosition?.abbreviation || c.position || 'MLB';

    // Skip pure minor-leaguers with zero MLB stats in this view so the board stays pure MLB
    if (!statLine && !p?.mlbDebutDate) continue;

    enriched.push({
      playerId: c.playerId,
      fullName: p?.fullName || c.fullName,
      position: pos,
      age: p?.currentAge || '—',
      lastTeam: c.lastTeam,
      signedTeam: c.signedTeam || null,
      isSigned: Boolean(c.isSigned),
      signedDate: c.signedDate || '',
      statLine: statLine || `No MLB stats in ${isCareer ? 'career' : classYear}`,
      hasMlbStats: Boolean(statLine),
      score: Number((Number.isFinite(score) ? score : 0).toFixed(1)),
      tier: assignTier(score, isCareer),
    });
  }

  // If hydration failed completely across all chunks, serve last known good or 503 (NEVER cache empty!)
  if (enriched.length === 0) {
    const fallback = LAST_GOOD_FA_CACHE.get(cacheKey);
    if (fallback && Date.now() - fallback.ts < LAST_GOOD_TTL_MS) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).json({ ...fallback.payload, staleFallback: true });
    }
    res.setHeader('Cache-Control', 'no-store');
    return res.status(503).json({
      error: 'MLB player stats hydration timed out',
      classYear,
      statMode: isCareer ? 'career' : 'season',
      freeAgents: [],
    });
  }

  enriched.sort((a, b) => b.score - a.score || a.fullName.localeCompare(b.fullName));

  const payload = {
    classYear,
    statMode: isCareer ? 'career' : 'season',
    totalScanned: candidates.length,
    count: enriched.length,
    freeAgents: enriched.slice(0, 120),
  };

  LAST_GOOD_FA_CACHE.set(cacheKey, { ts: Date.now(), payload });

  // ONLY cache on Vercel Edge when we actually have real free-agent data!
  res.setHeader(
    'Cache-Control',
    forceRefresh ? 'no-store' : 'public, s-maxage=900, stale-while-revalidate=1800'
  );
  return res.status(200).json(payload);
}
