import React from 'react';

interface HeoslFooterBlockProps {
  subtitle?: string;
  compact?: boolean;
  className?: string;
}

/**
 * Solid navy rectangular block echoing the bottom base of the HERITAGE (HEOSL) logo,
 * featuring bold white sans-serif "HEOSL" lettering.
 */
export function HeoslFooterBlock({
  subtitle,
  compact = false,
  className = '',
}: HeoslFooterBlockProps) {
  return (
    <div
      className={`w-full bg-heosl-navy text-white ${
        compact ? 'px-5 py-3' : 'px-6 py-4'
      } ${className}`}
    >
      <div className="flex flex-col items-center justify-center gap-0.5 text-center">
        <span
          className={`font-sans font-extrabold tracking-[0.22em] text-white ${
            compact ? 'text-base' : 'text-xl'
          }`}
        >
          HEOSL
        </span>
        {subtitle && (
          <span className="text-[11px] font-medium tracking-wider text-white/75">
            {subtitle}
          </span>
        )}
      </div>
    </div>
  );
}
