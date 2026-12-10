// Hot Stove Tracker — Pinned Favorite Players & Guest Profile Storage (Hardened v4.9)
// Strictly browser-stored under hst_pinned_players / hst_user_profile.
// Never seeds default players and never auto-imports from watchlist or legacy keys.

const PINNED_STORAGE_KEY = 'hst_pinned_players';
const PROFILE_STORAGE_KEY = 'hst_user_profile';

const ACTIVE_MLB_TEAM_SET = new Set([
  'ARI', 'ATH', 'ATL', 'BAL', 'BOS', 'CHC', 'CWS', 'CIN', 'CLE', 'COL',
  'DET', 'HOU', 'KC',  'LAA', 'LAD', 'MIA', 'MIL', 'MIN', 'NYM', 'NYY',
  'PHI', 'PIT', 'SD',  'SF',  'SEA', 'STL', 'TB',  'TEX', 'TOR', 'WSH',
]);

const LEGACY_TO_ACTIVE_TEAM = {
  OAK: 'ATH',
  WAS: 'WSH',
  CHW: 'CWS',
  TBR: 'TB',
  SFG: 'SF',
  SDP: 'SD',
  KCR: 'KC',
  ANA: 'LAA',
  CAL: 'LAA',
  FLA: 'MIA',
  TBD: 'TB',
  MON: null, // Montreal Expos (discontinued)
  BRO: null, // Brooklyn Dodgers (historical)
  NYG: null, // New York Giants (historical)
  SLB: null, // St. Louis Browns (historical)
  PHA: null, // Philadelphia Athletics (historical)
  BSN: null, // Boston Braves (historical)
  MLN: null, // Milwaukee Braves (historical)
  SEP: null, // Seattle Pilots (historical)
  WSA: null, // Washington Senators (historical)
};

export function resolveActiveTeamAbbr(abbr) {
  if (!abbr) return null;
  const clean = String(abbr).trim().toUpperCase();
  if (!clean || clean === 'MLB' || clean === 'FA' || clean === 'DEFAULT') return null;
  if (ACTIVE_MLB_TEAM_SET.has(clean)) return clean;
  if (Object.prototype.hasOwnProperty.call(LEGACY_TO_ACTIVE_TEAM, clean)) {
    return LEGACY_TO_ACTIVE_TEAM[clean];
  }
  return null;
}

export function getPlayerInitials(fullName) {
  const parts = String(fullName || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'MLB';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function isEligibleToPinPlayer(candidate) {
  if (!candidate || typeof candidate !== 'object') return false;
  const rawId = Number(candidate.playerId ?? candidate.id ?? candidate.player_id);
  if (!Number.isInteger(rawId) || rawId <= 0) return false;
  const name = String(candidate.fullName ?? candidate.playerName ?? candidate.player_name ?? '').trim();
  if (!name || name.length < 2) return false;
  if (/^(cash|cash considerations|player to be named later|ptbnl|international bonus pool|draft pick|tbd)$/i.test(name)) {
    return false;
  }
  if (candidate.isProspect === true || candidate.level === 'MiLB') return false;
  if (candidate.is_major_league === false) return false;
  if (candidate.requireDebutCheck && !candidate.mlbDebutDate) return false;
  return true;
}

export function normalizePinnedPlayer(candidate) {
  if (!candidate || typeof candidate !== 'object') return null;
  const playerId = Number(candidate.playerId ?? candidate.id ?? candidate.player_id);
  const fullName = String(candidate.fullName ?? candidate.playerName ?? candidate.player_name ?? '').trim();
  if (!Number.isInteger(playerId) || playerId <= 0 || !fullName) return null;

  return {
    playerId,
    fullName,
    position: String(candidate.position || 'MLB').trim() || 'MLB',
    teamAbbr: resolveActiveTeamAbbr(candidate.teamAbbr),
    active: candidate.active !== false,
    mlbDebutDate: candidate.mlbDebutDate ? String(candidate.mlbDebutDate) : '',
    pinnedAt: candidate.pinnedAt || new Date().toISOString(),
  };
}

export function loadPinnedPlayers() {
  try {
    const raw = localStorage.getItem(PINNED_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set();
    const cleaned = [];
    for (const item of parsed) {
      const norm = normalizePinnedPlayer(item);
      if (!norm || seen.has(norm.playerId)) continue;
      seen.add(norm.playerId);
      cleaned.push(norm);
    }
    return cleaned;
  } catch {
    return [];
  }
}

export function savePinnedPlayers(players) {
  try {
    if (!Array.isArray(players) || players.length === 0) {
      localStorage.removeItem(PINNED_STORAGE_KEY);
      return;
    }
    const seen = new Set();
    const cleaned = [];
    for (const item of players) {
      const norm = normalizePinnedPlayer(item);
      if (!norm || seen.has(norm.playerId)) continue;
      seen.add(norm.playerId);
      cleaned.push(norm);
    }
    if (cleaned.length === 0) {
      localStorage.removeItem(PINNED_STORAGE_KEY);
    } else {
      localStorage.setItem(PINNED_STORAGE_KEY, JSON.stringify(cleaned));
    }
  } catch {
    // Non-fatal if storage is restricted
  }
}

export function loadUserProfile() {
  const fallback = { mode: 'guest', username: '', displayName: 'Guest' };
  try {
    const raw = localStorage.getItem(PROFILE_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return fallback;
    return {
      mode: parsed.mode === 'authenticated' && parsed.username ? 'authenticated' : 'guest',
      username: typeof parsed.username === 'string' ? parsed.username.trim() : '',
      displayName: typeof parsed.displayName === 'string' && parsed.displayName.trim() ? parsed.displayName.trim() : 'Guest',
    };
  } catch {
    return fallback;
  }
}

export function saveUserProfile(profile) {
  try {
    if (!profile || typeof profile !== 'object') return;
    localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // Non-fatal
  }
}

export function getProfileDisplayName(profile) {
  if (profile?.mode === 'authenticated' && profile?.username) {
    return profile.username;
  }
  return profile?.displayName || 'Guest';
}
