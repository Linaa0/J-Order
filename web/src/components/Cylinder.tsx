import { useId } from 'react';
import { t } from '../lib/i18n';

/**
 * A drawn LPG cylinder in Jibu Gas One colours. Its size follows the
 * cylinder's capacity, so a row of products reads at a glance from the
 * small household refill up to the 50 kg commercial bottle. Used wherever a
 * product has no photo uploaded.
 */
export function Cylinder({ kg, className, label = true, tone = 'brand' }: { kg: number; className?: string; label?: boolean; tone?: 'brand' | 'light' }) {
  const id = useId().replace(/:/g, '');
  const scaleK = Math.sqrt(Math.min(Math.max(kg, 1), 50) / 50); // 0.14 … 1
  const W = 120;
  const H = 200;
  const bodyW = 46 + 50 * scaleK;
  const bodyH = 78 + 92 * scaleK;
  const x = (W - bodyW) / 2;
  const foot = 8;
  const y = H - foot - bodyH;
  const r = Math.min(bodyW / 2.4, 26);
  const collarW = Math.max(22, bodyW * 0.46);
  const collarH = 18 + 6 * scaleK;
  const bandY = y + bodyH * 0.42;
  const bandH = Math.max(14, bodyH * 0.13);
  const body = tone === 'light' ? '#ffffff' : 'var(--brand)';
  const ink = tone === 'light' ? 'var(--brand)' : '#ffffff';
  const kgText = Number.isInteger(kg) ? `${kg}` : kg.toFixed(1);

  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMax meet" className={className} role="img" aria-label={t('{kg} kg gas cylinder', { kg: kgText })}>
      <defs>
        <linearGradient id={`sh${id}`} x1="0" x2="1">
          <stop offset="0" stopColor="#000" stopOpacity="0.18" />
          <stop offset="0.32" stopColor="#fff" stopOpacity="0.16" />
          <stop offset="0.55" stopColor="#fff" stopOpacity="0" />
          <stop offset="1" stopColor="#000" stopOpacity="0.22" />
        </linearGradient>
      </defs>
      {/* ground shadow */}
      <ellipse cx={W / 2} cy={H - 3} rx={bodyW * 0.55} ry="3.5" fill="#0e2236" opacity="0.14" />
      {/* foot ring */}
      <rect x={x + bodyW * 0.1} y={H - foot - 4} width={bodyW * 0.8} height={foot + 1} rx="2" fill={tone === 'light' ? '#d5dfea' : 'var(--brand-ink)'} />
      {/* valve guard / carry collar */}
      <path
        d={`M${W / 2 - collarW / 2} ${y + 10} v${-collarH + 4} q0 -4 4 -4 h${collarW - 8} q4 0 4 4 v${collarH - 4} Z`}
        fill="none"
        stroke={tone === 'light' ? '#d5dfea' : 'var(--brand-ink)'}
        strokeWidth="6"
        strokeLinejoin="round"
      />
      {/* valve */}
      <rect x={W / 2 - 5} y={y - collarH + 8} width="10" height={collarH - 2} rx="2" fill="#b3c2d3" />
      <rect x={W / 2 - 8} y={y - collarH + 6} width="16" height="5" rx="2" fill="#8798ac" />
      {/* body */}
      <rect x={x} y={y} width={bodyW} height={bodyH} rx={r} fill={body} stroke={tone === 'light' ? '#d5dfea' : 'none'} strokeWidth="1.5" />
      <rect x={x} y={y} width={bodyW} height={bodyH} rx={r} fill={`url(#sh${id})`} />
      {/* Gas One band */}
      <rect x={x} y={bandY} width={bodyW} height={bandH} fill="var(--accent)" />
      {bodyW > 58 && (
        <text x={W / 2} y={bandY + bandH / 2 + 3.6} textAnchor="middle" fontSize={Math.min(11, bandH * 0.72)} fontWeight="800" fill="#fff" fontFamily="inherit" letterSpacing="0.2">Gas One</text>
      )}
      {label && (
        <text x={W / 2} y={bandY + bandH + Math.min(24, (bodyH - (bandY - y) - bandH) * 0.5) + 6} textAnchor="middle" fontSize={10 + 8 * scaleK} fontWeight="800" fill={ink} fontFamily="inherit">
          {kgText} kg
        </text>
      )}
    </svg>
  );
}
