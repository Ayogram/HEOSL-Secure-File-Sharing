'use client';

import React from 'react';

interface WaveDividerProps {
  /** Adds subtle gentle horizontal drift animation (recommended on login/hero). */
  animated?: boolean;
  /** 'navy' for light backgrounds, 'white' for dark navy panels. */
  tone?: 'navy' | 'white';
  /** Echoes the logo's vertical wellbore break through the wave lines. */
  withWellboreGap?: boolean;
  className?: string;
}

/**
 * Reusable HEOSL Signature Motif (a): Two stacked wavy lines echoing the water motif
 * beneath the HERITAGE wordmark. Used under page headings, hero sections, and OTP headers.
 */
export function WaveDivider({
  animated = false,
  tone = 'navy',
  withWellboreGap = false,
  className = '',
}: WaveDividerProps) {
  const strokeColor = tone === 'white' ? '#FFFFFF' : '#1C306F';
  const maskId = React.useId();

  return (
    <div
      className={`w-full overflow-hidden select-none ${className}`}
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 600 26"
        fill="none"
        preserveAspectRatio="none"
        className="block h-[14px] w-full"
      >
        {withWellboreGap && (
          <defs>
            <mask id={maskId}>
              <rect x="0" y="0" width="600" height="26" fill="white" />
              <rect x="368" y="0" width="16" height="26" fill="black" />
            </mask>
          </defs>
        )}

        <g mask={withWellboreGap ? `url(#${maskId})` : undefined}>
          {/* Upper wave */}
          <path
            d="M -20 8 Q 10 2, 40 8 T 100 8 T 160 8 T 220 8 T 280 8 T 340 8 T 400 8 T 460 8 T 520 8 T 580 8 T 640 8"
            stroke={strokeColor}
            strokeWidth="3.2"
            strokeLinecap="round"
            className={animated ? 'heosl-wave-animate' : undefined}
          />
          {/* Lower wave */}
          <path
            d="M -20 18 Q 10 12, 40 18 T 100 18 T 160 18 T 220 18 T 280 18 T 340 18 T 400 18 T 460 18 T 520 18 T 580 18 T 640 18"
            stroke={strokeColor}
            strokeWidth="3.2"
            strokeLinecap="round"
            className={animated ? 'heosl-wave-animate-slow' : undefined}
          />
        </g>
      </svg>
    </div>
  );
}
