import React, { useId } from 'react';
import type { MascotMood } from '../types/bloom';

interface BloomMascotProps {
  mood?: MascotMood;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl' | 'hero';
  className?: string;
  decorative?: boolean;
}

const SIZE_MAP: Record<NonNullable<BloomMascotProps['size']>, number> = {
  xs: 26,
  sm: 34,
  md: 48,
  lg: 84,
  xl: 124,
  hero: 152,
};

const MOOD_LABEL: Record<MascotMood, string> = {
  idle: 'Bloom companion resting calmly',
  listening: 'Bloom companion listening attentively',
  thinking: 'Bloom companion thinking',
  replying: 'Bloom companion smiling warmly',
  error: 'Bloom companion encountered an issue',
};

export const BloomMascot: React.FC<BloomMascotProps> = ({
  mood = 'idle',
  size = 'md',
  className = '',
  decorative = false,
}) => {
  const uid = useId().replace(/:/g, '');
  const px = SIZE_MAP[size];
  const isHeroScale = size === 'hero' || size === 'xl';

  const shellGradId = `bloom-shell-${uid}`;
  const highlightGradId = `bloom-hi-${uid}`;
  const visorGradId = `bloom-visor-${uid}`;
  const leafGradId = `bloom-leaf-${uid}`;
  const auraGradId = `bloom-aura-${uid}`;

  const bodyMotionClass =
    mood === 'thinking'
      ? 'bloom-anim-think'
      : mood === 'replying'
        ? 'bloom-anim-reply'
        : mood === 'idle' || mood === 'listening'
          ? 'bloom-anim-float'
          : '';

  const sproutMotionClass =
    mood === 'replying' || mood === 'listening'
      ? 'bloom-anim-sprout-fast'
      : mood === 'idle' || mood === 'thinking'
        ? 'bloom-anim-sprout'
        : '';

  return (
    <svg
      width={px}
      height={px}
      viewBox="0 0 200 200"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`shrink-0 select-none ${className}`}
      role={decorative ? undefined : 'img'}
      aria-hidden={decorative ? true : undefined}
      aria-label={decorative ? undefined : MOOD_LABEL[mood]}
    >
      <defs>
        <radialGradient id={auraGradId} cx="50%" cy="54%" r="48%">
          <stop offset="0%" stopColor="#B8A3FA" stopOpacity={mood === 'replying' ? '0.26' : '0.16'} />
          <stop offset="70%" stopColor="#B8A3FA" stopOpacity="0.05" />
          <stop offset="100%" stopColor="#B8A3FA" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={shellGradId} x1="48" y1="54" x2="156" y2="178" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#E1D8FF" />
          <stop offset="50%" stopColor="#BBA8FA" />
          <stop offset="100%" stopColor="#9278E6" />
        </linearGradient>
        <linearGradient id={highlightGradId} x1="100" y1="58" x2="100" y2="104" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.56" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={visorGradId} x1="100" y1="78" x2="100" y2="152" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#202033" />
          <stop offset="100%" stopColor="#13131E" />
        </linearGradient>
        <linearGradient id={leafGradId} x1="74" y1="18" x2="134" y2="56" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#7AE09D" />
          <stop offset="100%" stopColor="#3DA462" />
        </linearGradient>
      </defs>

      {/* Subtle companion presence halo on welcome / hero sizes */}
      {isHeroScale && (
        <circle
          cx="100"
          cy="112"
          r="88"
          fill={`url(#${auraGradId})`}
          className="bloom-state-transition"
        />
      )}

      {/* Subtle acoustic pulse ring reserved for listening state */}
      <circle
        cx="100"
        cy="115"
        r="78"
        stroke="#A792F5"
        strokeOpacity={mood === 'listening' ? 0.45 : 0}
        strokeWidth="2.5"
        className={`bloom-state-transition ${mood === 'listening' ? 'bloom-anim-listen-ring' : ''}`}
      />

      {/* Soft grounded shadow */}
      <ellipse cx="100" cy="183" rx="44" ry="6.5" fill="#181824" fillOpacity="0.14" />

      <g className={bodyMotionClass}>
        {/* Botanical green sprout */}
        <g className={sproutMotionClass}>
          <path
            d="M100 62 C100 45 101 35 105 27"
            stroke="#48B36D"
            strokeWidth="5.8"
            strokeLinecap="round"
          />
          {/* Left sprout leaf */}
          <path
            d="M100 44 C82 41 72 28 77 18 C90 20 99 30 100 44 Z"
            fill={`url(#${leafGradId})`}
          />
          <path
            d="M97 41 C89 34 84 29 81 24"
            stroke="#B4F2CD"
            strokeOpacity="0.6"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
          {/* Right sprout leaf */}
          <path
            d="M104 35 C117 22 133 22 135 32 C129 43 115 43 104 35 Z"
            fill="#48B36D"
          />
          <path
            d="M108 34 C116 31 122 30 128 30"
            stroke="#B4F2CD"
            strokeOpacity="0.55"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </g>

        {/* Side ear pods */}
        <rect x="28" y="99" width="16" height="36" rx="8" fill="#9A82EC" />
        <rect x="156" y="99" width="16" height="36" rx="8" fill="#9A82EC" />
        <rect x="32.5" y="108" width="4" height="18" rx="2" fill="#EDE7FF" fillOpacity="0.5" />
        <rect x="163.5" y="108" width="4" height="18" rx="2" fill="#EDE7FF" fillOpacity="0.5" />

        {/* Cute rounded lavender robot head shell */}
        <rect
          x="40"
          y="58"
          width="120"
          height="108"
          rx="44"
          fill={`url(#${shellGradId})`}
        />
        {/* Soft specular top contour */}
        <rect
          x="52"
          y="63"
          width="96"
          height="32"
          rx="16"
          fill={`url(#${highlightGradId})`}
        />

        {/* Dark expressive face visor with reactive streaming rim glow */}
        <rect
          x="54"
          y="78"
          width="92"
          height="70"
          rx="28"
          fill={`url(#${visorGradId})`}
          stroke={mood === 'thinking' || mood === 'replying' ? '#A792F5' : mood === 'error' ? '#FCA5A5' : '#312F4B'}
          strokeWidth={mood === 'thinking' || mood === 'replying' ? '2' : '1.5'}
          className={mood === 'thinking' || mood === 'replying' ? 'bloom-anim-visor-pulse' : ''}
        />

        {/* Rosy pink blush cheeks with smooth transitions & warm reply glow */}
        <ellipse
          cx="70"
          cy="125"
          rx={mood === 'replying' ? 9.4 : 7.8}
          ry={mood === 'replying' ? 5.8 : 4.8}
          fill="#F9A8D4"
          fillOpacity={mood === 'replying' ? 0.96 : mood === 'error' ? 0.42 : 0.84}
          className={`bloom-cheek-transition ${mood === 'replying' ? 'bloom-anim-cheek-glow' : ''}`}
        />
        <ellipse
          cx="130"
          cy="125"
          rx={mood === 'replying' ? 9.4 : 7.8}
          ry={mood === 'replying' ? 5.8 : 4.8}
          fill="#F9A8D4"
          fillOpacity={mood === 'replying' ? 0.96 : mood === 'error' ? 0.42 : 0.84}
          className={`bloom-cheek-transition ${mood === 'replying' ? 'bloom-anim-cheek-glow' : ''}`}
        />

        {/* Smoothly Crossfading Facial Expression Layers */}
        <g
          className={`bloom-state-transition ${mood === 'idle' ? 'bloom-face-active' : 'bloom-face-hidden'}`}
          aria-hidden={mood !== 'idle'}
        >
          <g className={mood === 'idle' ? 'bloom-anim-blink' : ''}>
            <ellipse cx="81" cy="107" rx="8" ry="10.2" fill="#F6F4FF" />
            <ellipse cx="119" cy="107" rx="8" ry="10.2" fill="#F6F4FF" />
            <circle cx="78.2" cy="103" r="3" fill="#FFFFFF" />
            <circle cx="83.6" cy="111.5" r="1.4" fill="#DDD2FF" />
            <circle cx="116.2" cy="103" r="3" fill="#FFFFFF" />
            <circle cx="121.6" cy="111.5" r="1.4" fill="#DDD2FF" />
          </g>
          <path
            d="M90 124 Q100 133 110 124"
            stroke="#F6F4FF"
            strokeWidth="3.8"
            strokeLinecap="round"
            fill="none"
          />
        </g>

        <g
          className={`bloom-state-transition ${mood === 'listening' ? 'bloom-face-active' : 'bloom-face-hidden'}`}
          aria-hidden={mood !== 'listening'}
        >
          <ellipse cx="81" cy="106" rx="8.6" ry="10.8" fill="#F6F4FF" />
          <ellipse cx="119" cy="106" rx="8.6" ry="10.8" fill="#F6F4FF" />
          <circle cx="78.2" cy="102" r="3.2" fill="#FFFFFF" />
          <circle cx="116.2" cy="102" r="3.2" fill="#FFFFFF" />
          <circle cx="100" cy="126.5" r="4.2" fill="#F6F4FF" />
        </g>

        <g
          className={`bloom-state-transition ${mood === 'thinking' ? 'bloom-face-active' : 'bloom-face-hidden'}`}
          aria-hidden={mood !== 'thinking'}
        >
          <g className={mood === 'thinking' ? 'bloom-anim-scan' : ''}>
            <ellipse cx="81" cy="104" rx="7.6" ry="9" fill="#EAE3FF" />
            <ellipse cx="119" cy="104" rx="7.6" ry="9" fill="#EAE3FF" />
            <circle cx="83.4" cy="101.2" r="2.7" fill="#FFFFFF" />
            <circle cx="121.4" cy="101.2" r="2.7" fill="#FFFFFF" />
            <circle cx="78.4" cy="108.4" r="1.3" fill="#C7B8FA" />
            <circle cx="116.4" cy="108.4" r="1.3" fill="#C7B8FA" />
          </g>
          {/* Inquisitive brows + subtle thinking twinkle */}
          <path d="M74 91 Q81 87.5 88 91" stroke="#C7B8FA" strokeOpacity="0.72" strokeWidth="2.2" strokeLinecap="round" />
          <path d="M112 91 Q119 87.5 126 91" stroke="#C7B8FA" strokeOpacity="0.72" strokeWidth="2.2" strokeLinecap="round" />
          <circle cx="135" cy="89" r="2" fill="#DDD2FF" className={mood === 'thinking' ? 'bloom-anim-sparkle' : ''} />
          <path
            d="M93 126.5 Q100 123.5 107 126.5"
            stroke="#EAE3FF"
            strokeWidth="3.5"
            strokeLinecap="round"
            fill="none"
          />
        </g>

        <g
          className={`bloom-state-transition ${mood === 'replying' ? 'bloom-face-active' : 'bloom-face-hidden'}`}
          aria-hidden={mood !== 'replying'}
        >
          {/* Reactive joyful curved eyes with lively streaming rhythm & twinkling catchlights */}
          <g className={mood === 'replying' ? 'bloom-anim-eye-reply' : ''}>
            <path
              d="M71.5 109 Q81 96.5 90.5 109"
              stroke="#F6F4FF"
              strokeWidth="4.4"
              strokeLinecap="round"
              fill="none"
            />
            <path
              d="M109.5 109 Q119 96.5 128.5 109"
              stroke="#F6F4FF"
              strokeWidth="4.4"
              strokeLinecap="round"
              fill="none"
            />
          </g>
          {/* Reactive streaming sparkles beside eyes */}
          <circle cx="67" cy="96" r="2.1" fill="#EDE7FF" className={mood === 'replying' ? 'bloom-anim-sparkle' : ''} />
          <circle cx="133" cy="96" r="2.1" fill="#EDE7FF" className={mood === 'replying' ? 'bloom-anim-sparkle-delay' : ''} />
          {/* Warm reactive streaming smile */}
          <path
            d="M89 122.5 Q100 135.5 111 122.5"
            stroke="#F6F4FF"
            strokeWidth="4"
            strokeLinecap="round"
            fill="none"
            className={mood === 'replying' ? 'bloom-anim-mouth-speak' : ''}
          />
        </g>

        <g
          className={`bloom-state-transition ${mood === 'error' ? 'bloom-face-active' : 'bloom-face-hidden'}`}
          aria-hidden={mood !== 'error'}
        >
          <path
            d="M75 103 L86 112 M86 103 L75 112"
            stroke="#FCA5A5"
            strokeWidth="3.5"
            strokeLinecap="round"
          />
          <path
            d="M114 103 L125 112 M125 103 L114 112"
            stroke="#FCA5A5"
            strokeWidth="3.5"
            strokeLinecap="round"
          />
          <path
            d="M92 128.5 Q100 122 108 128.5"
            stroke="#FCA5A5"
            strokeWidth="3.5"
            strokeLinecap="round"
            fill="none"
          />
        </g>
      </g>
    </svg>
  );
};
