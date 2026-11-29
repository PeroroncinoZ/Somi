import type { CharacterState } from '../../shared/schemas';

/**
 * Original vector portrait for Somi: a hexagonal frame around an abstract
 * visor-head. Animation is chosen purely from the character state, which is
 * derived from real workflow state.
 */
export function Portrait({ state, size = 160 }: { state: CharacterState; size?: number }) {
  return (
    <svg className="portrait" data-state={state} width={size} height={size} viewBox="0 0 200 200" role="img" aria-label={`Somi is ${state}`}>
      <defs>
        <filter id="glow" x="-30%" y="-30%" width="160%" height="160%">
          <feGaussianBlur stdDeviation="3" result="b" />
          <feMerge>
            <feMergeNode in="b" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
        <clipPath id="hex">
          <path d="M100 8 L180 54 L180 146 L100 192 L20 146 L20 54 Z" />
        </clipPath>
        <linearGradient id="bodyGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--accent)" stopOpacity="0.28" />
          <stop offset="1" stopColor="var(--accent)" stopOpacity="0.02" />
        </linearGradient>
      </defs>
      <path className="hex-fill" d="M100 8 L180 54 L180 146 L100 192 L20 146 L20 54 Z" />
      <g clipPath="url(#hex)">
        <g className="grid">
          {Array.from({ length: 9 }, (_, i) => (
            <line key={i} x1="0" x2="200" y1={20 + i * 20} y2={20 + i * 20} />
          ))}
        </g>
        <path className="body" d="M44 200 C48 160 70 146 100 146 C130 146 152 160 156 200 Z" fill="url(#bodyGrad)" />
        <path className="head" d="M100 46 C124 46 138 64 138 90 C138 118 122 138 100 138 C78 138 62 118 62 90 C62 64 76 46 100 46 Z" />
        <rect className="visor" x="68" y="80" width="64" height="16" rx="8" />
        <line className="eye" x1="78" x2="94" y1="88" y2="88" />
        <line className="eye" x1="106" x2="122" y1="88" y2="88" />
        <path className="circuit" d="M100 46 L100 34 M72 60 L60 48 L44 48 M128 60 L140 48 L156 48" />
        <rect className="scan" x="0" y="0" width="200" height="6" />
      </g>
      <path className="hex-frame" d="M100 8 L180 54 L180 146 L100 192 L20 146 L20 54 Z" filter="url(#glow)" />
      <circle className="attention" cx="100" cy="100" r="96" />
    </svg>
  );
}
