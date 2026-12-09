import React from 'react';
import type { PieceSetId } from '../../types/models';

interface PieceSvgProps {
  type: 'p' | 'n' | 'b' | 'r' | 'q' | 'k';
  color: 'w' | 'b';
  pieceSet?: PieceSetId;
  style?: React.CSSProperties;
}

export const PieceSvg: React.FC<PieceSvgProps> = ({
  type,
  color,
  pieceSet = 'tournament',
  style,
}) => {
  const isWhite = color === 'w';

  let fill = isWhite ? '#f8fafc' : '#18202c';
  let stroke = isWhite ? '#1e293b' : '#cbd5e1';
  let innerStroke = isWhite ? '#334155' : '#94a3b8';
  let glowFilter = '';

  if (pieceSet === 'obsidian-neon') {
    fill = isWhite ? '#0f2933' : '#1a1423';
    stroke = isWhite ? '#14d9c4' : '#f5b041';
    innerStroke = isWhite ? '#80f5e7' : '#ffd479';
    glowFilter = isWhite ? 'drop-shadow(0 0 4px rgba(20,217,196,0.5))' : 'drop-shadow(0 0 4px rgba(245,176,65,0.45))';
  } else if (pieceSet === 'royal-wood') {
    fill = isWhite ? '#f3dfc1' : '#4a2c18';
    stroke = isWhite ? '#5c381d' : '#e5b869';
    innerStroke = isWhite ? '#8b5a2b' : '#c99748';
  } else if (pieceSet === 'ice-crystal') {
    fill = isWhite ? '#e8f7ff' : '#1b3f5e';
    stroke = isWhite ? '#2980b9' : '#85e3ff';
    innerStroke = isWhite ? '#5dade2' : '#d6f4ff';
    glowFilter = 'drop-shadow(0 0 3px rgba(109,224,255,0.45))';
  } else if (pieceSet === 'pixel-knights') {
    fill = isWhite ? '#f4f7d8' : '#1f3328';
    stroke = isWhite ? '#22382b' : '#52e373';
    innerStroke = isWhite ? '#4b7359' : '#f7d046';
  }

  const common = {
    fill,
    stroke,
    strokeWidth: pieceSet === 'pixel-knights' ? 2.4 : 1.9,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  };

  return (
    <svg
      viewBox="0 0 45 45"
      width="84%"
      height="84%"
      style={{
        pointerEvents: 'none',
        filter: glowFilter || 'drop-shadow(0 2px 3px rgba(0,0,0,0.38))',
        shapeRendering: pieceSet === 'pixel-knights' ? 'crispEdges' : 'geometricPrecision',
        ...style,
      }}
      aria-hidden="true"
    >
      {type === 'p' && (
        <path
          d="M22.5 9c-2.21 0-4 1.79-4 4 0 .89.29 1.71.78 2.38C17.33 16.5 16 18.59 16 21c0 2.03.94 3.84 2.41 5.03-3 1.06-7.41 5.55-7.41 13.47h23c0-7.92-4.41-12.41-7.41-13.47 1.47-1.19 2.41-3 2.41-5.03 0-2.41-1.33-4.5-3.28-5.62.49-.67.78-1.49.78-2.38 0-2.21-1.79-4-4-4z"
          {...common}
        />
      )}

      {type === 'r' && (
        <g {...common}>
          <path d="M9 39h27v-3H9v3zM12 36v-4h21v4H12zM11 14V9h4v2h5V9h5v2h5V9h4v5" />
          <path d="M34 14l-3 3H14l-3-3" />
          <path d="M31 17v12.5H14V17" />
          <path d="M31 29.5l1.5 2.5h-20l1.5-2.5" />
          <path d="M11 14h23" fill="none" stroke={innerStroke} />
        </g>
      )}

      {type === 'n' && (
        <g {...common}>
          <path d="M22 10c10.5 1 16.5 8 16 29H15c0-9 10-6.5 8-21" />
          <path d="M24 18c.38 2.91-5.55 7.37-8 9-3 2-2.82 4.34-5 4-1.042-.94 1.41-3.04 0-3-1 0 .19 1.23-1 2-1 0-4.003 1-4-4 0-2 6-12 6-12s1.89-1.9 2-3.5c-.73-.994-.5-2-.5-3 1-1 3 2.5 3 2.5h2s.78-1.992 2.5-3c1 0 1 3 1 3" />
          <circle cx="15" cy="15.5" r="1.2" fill={innerStroke} stroke="none" />
        </g>
      )}

      {type === 'b' && (
        <g {...common}>
          <path d="M9 36c3.39-.97 10.11.43 13.5-2 3.39 2.43 10.11 1.03 13.5 2 0 0 1.65.54 3 2-.68.97-1.65.99-3 .5-3.39-.97-10.11.46-13.5-1-3.39 1.46-10.11.03-13.5 1-1.354.49-2.323.47-3-.5 1.354-1.94 3-2 3-2z" />
          <path d="M15 32c2.5 2.5 12.5 2.5 15 0 .5-1.5 0-2 0-2 0-2.5-2.5-4-2.5-4 5.5-1.5 6-11.5-5-15.5-11 4-10.5 14-5 15.5 0 0-2.5 1.5-2.5 4 0 0-.5.5 0 2z" />
          <circle cx="22.5" cy="8" r="2.5" />
          <path d="M17.5 26h10M15 30h15M22.5 15.5v5M20 18h5" fill="none" stroke={innerStroke} />
        </g>
      )}

      {type === 'q' && (
        <g {...common}>
          <circle cx="6" cy="12" r="2.5" />
          <circle cx="14" cy="9" r="2.5" />
          <circle cx="22.5" cy="8" r="2.5" />
          <circle cx="31" cy="9" r="2.5" />
          <circle cx="39" cy="12" r="2.5" />
          <path d="M9 26c8.5-1.5 21-1.5 27 0l2.5-12.5L31 25l-.3-14.1-5.2 13.6-3-14.5-3 14.5-5.2-13.6L14 25 6.5 13.5 9 26z" />
          <path d="M9 26c0 2 1.5 2 2.5 4 1 1.5 1 1 .5 3.5-1.5 1-1.5 2.5-1.5 2.5-1.5 1.5.5 2.5.5 2.5 6.5 1 16.5 1 23 0 0 0 1.5-1 0-2.5 0 0 .5-1.5-1-2.5-.5-2.5-.5-2 .5-3.5 1-2 2.5-2 2.5-4-8.5-1.5-18.5-1.5-27 0z" />
          <path d="M11.5 30c3.5-1 18.5-1 22 0M12 33.5c6-1 15-1 21 0" fill="none" stroke={innerStroke} />
        </g>
      )}

      {type === 'k' && (
        <g {...common}>
          <path d="M22.5 11.63V6M20 8h5" fill="none" stroke={stroke} strokeWidth="2.4" />
          <path d="M22.5 25s4.5-7.5 3-10.5c0 0-1-2.5-3-2.5s-3 2.5-3 2.5c-1.5 3 3 10.5 3 10.5" />
          <path d="M11.5 37c5.5 3.5 15.5 3.5 21 0v-7s9-4.5 6-10.5c-4-6.5-13.5-3.5-16 4V27v-3.5c-3.5-7.5-13-10.5-16-4-3 6 5 10 5 10V37z" />
          <path d="M11.5 30c5.5-3 15.5-3 21 0m-21 3.5c5.5-3 15.5-3 21 0m-21 3.5c5.5-3 15.5-3 21 0" fill="none" stroke={innerStroke} />
        </g>
      )}
    </svg>
  );
};
