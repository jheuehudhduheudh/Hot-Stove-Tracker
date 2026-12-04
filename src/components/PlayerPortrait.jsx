import React, { useState, useEffect } from 'react';
import { getTeamInfo } from '../data/mlbData';
import { resolveActiveTeamAbbr, getPlayerInitials } from '../lib/pinnedPlayers';

const SIZE_CLASSES = {
  xs: { box: 'w-7 h-7', text: 'text-[10px]' },
  sm: { box: 'w-10 h-10', text: 'text-xs' },
  md: { box: 'w-12 h-12', text: 'text-sm' },
  lg: { box: 'w-16 h-16', text: 'text-base' },
  xl: { box: 'w-20 h-20 sm:w-24 sm:h-24', text: 'text-xl' },
};

/**
 * Lockout-proof fixed-dimension player portrait.
 * Routes through /api/player?photo=1 which detects MLB's generic home-plate
 * lockout placeholder and automatically resolves real ESPN headshots (with
 * MiLB fallback and clean head-and-shoulders silhouette + initials on 404).
 */
export default function PlayerPortrait({
  playerId,
  playerName,
  teamAbbr = null,
  size = 'md',
  rounded = 'full',
  className = '',
}) {
  const numericId = Number(playerId);
  const validId = Number.isInteger(numericId) && numericId > 0 ? numericId : null;
  const cleanName = String(playerName || '').trim();
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [validId, cleanName]);

  const activeAbbr = resolveActiveTeamAbbr(teamAbbr);
  const team = activeAbbr ? getTeamInfo(activeAbbr) : null;
  const initials = getPlayerInitials(cleanName);
  const dims = SIZE_CLASSES[size] || SIZE_CLASSES.md;
  const radiusClass = rounded === 'lg' ? 'rounded-lg' : 'rounded-full';
  const widthParam = size === 'lg' || size === 'xl' ? 320 : 213;

  const photoSrc = validId
    ? `/api/player?photo=1&id=${validId}&w=${widthParam}${
        cleanName ? `&name=${encodeURIComponent(cleanName)}` : ''
      }`
    : null;

  return (
    <div
      className={`${dims.box} ${radiusClass} relative flex items-center justify-center font-bold shrink-0 overflow-hidden select-none bg-slate-200 dark:bg-slate-800 ${
        team ? '' : 'border-2 border-slate-300 dark:border-slate-700'
      } ${className}`}
      style={team ? { border: `2.5px solid ${team.color}` } : undefined}
    >
      {photoSrc && !imgFailed ? (
        <img
          src={photoSrc}
          alt={cleanName || 'MLB Player'}
          loading="lazy"
          onLoad={(e) => {
            if (e.currentTarget.naturalWidth === 0) setImgFailed(true);
          }}
          onError={() => setImgFailed(true)}
          className="w-full h-full object-cover object-top block"
        />
      ) : (
        <div className="relative w-full h-full flex items-center justify-center bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-200">
          {/* Basic Head-and-Shoulders Silhouette */}
          <svg
            viewBox="0 0 40 40"
            aria-hidden="true"
            className="absolute inset-0 w-full h-full text-slate-400/35 dark:text-slate-600/45"
            fill="currentColor"
          >
            <circle cx="20" cy="14.5" r="7" />
            <path d="M7.5 36.5C8.5 29.5 13.5 25 20 25s11.5 4.5 12.5 11.5H7.5z" />
          </svg>
          <span className={`relative z-10 font-extrabold tracking-tight drop-shadow-sm ${dims.text}`}>
            {initials}
          </span>
        </div>
      )}
    </div>
  );
}
