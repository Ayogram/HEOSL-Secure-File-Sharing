'use client';

import React from 'react';

interface HeritageLogoProps {
  /** 'default' renders directly on light backgrounds; 'framed' places logo inside a crisp white badge (for navy sidebar). */
  variant?: 'default' | 'framed';
  className?: string;
  width?: number;
}

export function HeritageLogo({
  variant = 'default',
  className = '',
  width = 148,
}: HeritageLogoProps) {
  const height = Math.round(width * (334 / 376));

  if (variant === 'framed') {
    return (
      <div
        className={`inline-flex items-center justify-center rounded-[5px] bg-white px-3 py-2.5 shadow-sm ${className}`}
      >
        <img
          src="/brand/heosl-logo.png"
          alt="HERITAGE — HEOSL"
          width={width}
          height={height}
          className="h-auto w-full max-w-[140px] object-contain"
        />
      </div>
    );
  }

  return (
    <img
      src="/brand/heosl-logo.png"
      alt="HERITAGE — HEOSL"
      width={width}
      height={height}
      className={`h-auto object-contain ${className}`}
    />
  );
}
