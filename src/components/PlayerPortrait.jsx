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
 * Stable fixed-dimension player portrait using MLB's official headshot CDN
 * (MLB -> MiLB fallback -> clean head-silhouette + initials).
 * Omits Cloudinary's d_people:generic directive so missing photos 404 cleanly
 * instead of rendering MLB's generic home-plate badge.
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
  const [stage, setStage] = useState(0);

  useEffect(() => {
    setStage(0);
  }, [validId]);

  const activeAbbr = resolveActiveTeamAbbr(teamAbbr);
  const team = activeAbbr ? getTeamInfo(activeAbbr) : null;
  const initials = getPlayerInitials(playerName);
  const dims = SIZE_CLASSES[size] || SIZE_CLASSES.md;
  const radiusClass = rounded === 'lg' ? 'rounded-lg' : 'rounded-full';
  const widthParam = size === 'lg' || size === 'xl' ? 320 : 213;

  const sources = validId
    ? [
        `https://img.mlbstatic.com/mlb-photos/image/upload/w_${widthParam},q_auto:best,f_auto/v1/people/${validId}/headshot/67/current`,
        `https://img.mlbstatic.com/mlb-photos/image/upload/w_${widthParam},q_auto:best,f_auto/v1/people/${validId}/headshot/milb/current`,
      ]
    : [];

  return (
    <div
      className={`${dims.box} ${radiusClass} relative flex items-center justify-center font-bold shrink-0 overflow-hidden select-none bg-slate-200 dark:bg-slate-800 ${
        team ? '' : 'border-2 border-slate-300 dark:border-slate-700'
      } ${className}`}
      style={team ? { border: `2.5px solid ${team.color}` } : undefined}
    >
      {validId && stage < sources.length ? (
        <img
          src={sources[stage]}
          alt={playerName || 'MLB Player'}
          loading="lazy"
          onLoad={(e) => {
            if (e.currentTarget.naturalWidth === 0) setStage((s) => s + 1);
          }}
          onError={() => setStage((s) => s + 1)}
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
