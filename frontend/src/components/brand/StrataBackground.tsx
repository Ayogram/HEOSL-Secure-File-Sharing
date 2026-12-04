'use client';

import React from 'react';

interface StrataBackgroundProps {
  /**
   * 'hero': full-contrast artwork for the split Login left panel.
   * 'subtle': soft low-opacity seismic strata for the OTP page background.
   * 'empty': compact decorative strata motif for empty states.
   */
  variant?: 'hero' | 'subtle' | 'empty';
  animated?: boolean;
  className?: string;
}

/**
 * Reusable HEOSL Signature Motif (b): Stacked horizontal navy seismic strata bands
 * increasing progressively in thickness from top to bottom, gently arching around
 * a thin vertical white wellbore line — directly echoing the HERITAGE (HEOSL) logo.
 */
export function StrataBackground({
  variant = 'hero',
  animated = true,
  className = '',
}: StrataBackgroundProps) {
  const maskId = React.useId();

  // Six progressively thicker seismic strata bands (top thin -> bottom thick),
  // subtly arching upward as they meet the vertical wellbore around x=375 (62.5%).
  const bands = [
    { d: 'M 0 18 L 600 18 L 600 24 L 0 24 Z', delay: '40ms' },
    { d: 'M 0 42 L 600 42 L 600 51 L 0 51 Z', delay: '100ms' },
    {
      d: 'M 0 70 Q 280 70 375 65 Q 470 70 600 70 L 600 83 Q 470 83 375 78 Q 280 83 0 83 Z',
      delay: '160ms',
    },
    {
      d: 'M 0 104 Q 260 104 375 95 Q 485 104 600 104 L 600 122 Q 485 122 375 113 Q 260 122 0 122 Z',
      delay: '220ms',
    },
    {
      d: 'M 0 144 Q 250 144 375 131 Q 495 144 600 144 L 600 168 Q 495 168 375 155 Q 250 168 0 168 Z',
      delay: '280ms',
    },
    {
      d: 'M 0 192 Q 245 192 375 174 Q 500 192 600 192 L 600 224 Q 500 224 375 206 Q 245 224 0 224 Z',
      delay: '340ms',
    },
  ];

  const fillColor = variant === 'hero' ? '#FFFFFF' : '#1C306F';
  const opacityClass =
    variant === 'hero'
      ? 'opacity-[0.16]'
      : variant === 'subtle'
        ? 'opacity-[0.08]'
        : 'opacity-[0.14]';

  return (
    <div
      className={`pointer-events-none select-none overflow-hidden ${className}`}
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 600 236"
        fill="none"
        preserveAspectRatio="none"
        className={`block h-full w-full ${opacityClass}`}
      >
        <defs>
          <mask id={maskId}>
            <rect x="0" y="0" width="600" height="236" fill="white" />
            {/* Thin vertical wellbore line slicing cleanly through the seismic strata */}
            <rect x="369" y="0" width="12" height="236" rx="6" fill="black" />
          </mask>
        </defs>

        <g mask={`url(#${maskId})`}>
          {bands.map((band, idx) => (
            <path
              key={idx}
              d={band.d}
              fill={fillColor}
              className={animated ? 'heosl-strata-band' : undefined}
              style={animated ? { animationDelay: band.delay } : undefined}
            />
          ))}
        </g>
      </svg>
    </div>
  );
}
