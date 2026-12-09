import React, { useEffect, useState } from 'react';
import type { AxisScore } from '../../types/models';

interface SkillRadar10Props {
  axes: AxisScore[];
  previousAxes?: AxisScore[];
  selectedAxis?: string | null;
  onSelectAxis?: (axis: AxisScore) => void;
  animateReveal?: boolean;
  size?: number;
}

export const SkillRadar10: React.FC<SkillRadar10Props> = ({
  axes,
  previousAxes,
  selectedAxis,
  onSelectAxis,
  animateReveal = false,
  size = 380,
}) => {
  const [revealedCount, setRevealedCount] = useState(animateReveal ? 0 : axes.length);

  useEffect(() => {
    if (!animateReveal) {
      setRevealedCount(axes.length);
      return;
    }
    setRevealedCount(0);
    let idx = 0;
    const timer = setInterval(() => {
      idx++;
      setRevealedCount(idx);
      if (idx >= axes.length) clearInterval(timer);
    }, 110);
    return () => clearInterval(timer);
  }, [animateReveal, axes.length]);

  const cx = size / 2;
  const cy = size / 2;
  const maxR = size * 0.34;
  const count = axes.length || 10;

  const pointAt = (index: number, scorePct: number) => {
    const angle = (Math.PI * 2 * index) / count - Math.PI / 2;
    const r = (Math.max(10, Math.min(100, scorePct)) / 100) * maxR;
    return {
      x: cx + Math.cos(angle) * r,
      y: cy + Math.sin(angle) * r,
    };
  };

  const polygonPoints = axes
    .map((a, idx) => {
      const s = idx < revealedCount ? a.score : 12;
      const pt = pointAt(idx, s);
      return `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
    })
    .join(' ');

  const prevPolygonPoints = previousAxes?.length
    ? previousAxes
        .map((a, idx) => {
          const pt = pointAt(idx, a.score);
          return `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
        })
        .join(' ')
    : null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', width: '100%' }}>
      <svg
        viewBox={`0 0 ${size} ${size}`}
        style={{ width: '100%', maxWidth: size, height: 'auto', overflow: 'visible' }}
        role="img"
        aria-label="10-осевой радар навыков"
      >
        <defs>
          <radialGradient id="radar-fill" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="var(--accent-primary)" stopOpacity="0.45" />
            <stop offset="100%" stopColor="var(--accent-gold)" stopOpacity="0.18" />
          </radialGradient>
        </defs>

        {/* Concentric rings */}
        {[25, 50, 75, 100].map((ring) => (
          <circle
            key={ring}
            cx={cx}
            cy={cy}
            r={(ring / 100) * maxR}
            fill="none"
            stroke="var(--border-subtle)"
            strokeDasharray={ring === 100 ? undefined : '3 3'}
          />
        ))}

        {/* Axis spokes */}
        {axes.map((a, idx) => {
          const outer = pointAt(idx, 100);
          const labelPt = pointAt(idx, 124);
          const isSelected = selectedAxis === a.axis;
          const isWeak = a.score < 58;
          const isStrong = a.score >= 76;

          return (
            <g key={a.axis} style={{ cursor: onSelectAxis ? 'pointer' : 'default' }} onClick={() => onSelectAxis?.(a)}>
              <line
                x1={cx}
                y1={cy}
                x2={outer.x}
                y2={outer.y}
                stroke={isSelected ? 'var(--accent-gold)' : 'var(--border-subtle)'}
                strokeWidth={isSelected ? 2 : 1}
              />
              <text
                x={labelPt.x}
                y={labelPt.y}
                textAnchor="middle"
                dominantBaseline="middle"
                fill={
                  isSelected
                    ? 'var(--accent-gold)'
                    : isWeak
                      ? 'var(--accent-danger)'
                      : isStrong
                        ? 'var(--accent-emerald)'
                        : 'var(--text-secondary)'
                }
                fontSize="10.5"
                fontWeight={isSelected ? 800 : 700}
              >
                {a.labelRu.split(' ')[0]} ({a.score})
              </text>
            </g>
          );
        })}

        {/* Previous retake baseline */}
        {prevPolygonPoints && (
          <polygon
            points={prevPolygonPoints}
            fill="none"
            stroke="var(--text-muted)"
            strokeWidth="1.5"
            strokeDasharray="4 4"
          />
        )}

        {/* Current skill polygon */}
        <polygon
          points={polygonPoints}
          fill="url(#radar-fill)"
          stroke="var(--accent-primary)"
          strokeWidth="2.4"
          style={{ transition: 'all 260ms ease' }}
        />

        {/* Interactive nodes */}
        {axes.map((a, idx) => {
          if (idx >= revealedCount) return null;
          const pt = pointAt(idx, a.score);
          const isSelected = selectedAxis === a.axis;
          const dotColor =
            a.score < 58 ? 'var(--accent-danger)' : a.score >= 76 ? 'var(--accent-emerald)' : 'var(--accent-primary)';
          return (
            <circle
              key={`dot-${a.axis}`}
              cx={pt.x}
              cy={pt.y}
              r={isSelected ? 6.5 : 4.5}
              fill={dotColor}
              stroke="var(--bg-canvas)"
              strokeWidth="2"
              style={{ cursor: onSelectAxis ? 'pointer' : 'default' }}
              onClick={() => onSelectAxis?.(a)}
            />
          );
        })}
      </svg>
    </div>
  );
};
