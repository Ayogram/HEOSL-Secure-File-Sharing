import React from 'react';
import { WaveDivider } from '@/components/brand';

interface PageHeaderProps {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
}

/**
 * Standard HEOSL page header: charcoal serif title, optional right-hand action controls,
 * and the signature two-wave navy divider underneath.
 */
export function PageHeader({ title, subtitle, actions }: PageHeaderProps) {
  return (
    <header className="mb-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-serif text-2xl font-bold tracking-tight text-heosl-charcoal sm:text-3xl">
            {title}
          </h1>
          {subtitle && (
            <p className="mt-1 text-sm text-heosl-slate">{subtitle}</p>
          )}
        </div>
        {actions && <div className="flex items-center gap-2.5">{actions}</div>}
      </div>
      <div className="mt-3 max-w-md">
        <WaveDivider tone="navy" withWellboreGap />
      </div>
    </header>
  );
}
