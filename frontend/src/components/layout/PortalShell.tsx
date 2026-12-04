'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Menu } from 'lucide-react';
import { useAuth } from '@/lib/auth-context';
import { Sidebar } from './Sidebar';

export function PortalShell({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    if (!loading && !user) {
      router.replace('/login');
    }
  }, [loading, user, router]);

  if (loading || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-heosl-bg">
        <div className="flex flex-col items-center gap-3">
          <div className="h-9 w-9 animate-spin rounded-full border-4 border-heosl-navy border-t-transparent" />
          <p className="text-sm font-medium text-heosl-charcoal">
            Verifying HERITAGE (HEOSL) session...
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-heosl-bg">
      <Sidebar mobileOpen={mobileOpen} onCloseMobile={() => setMobileOpen(false)} />

      {/* Mobile Top Header */}
      <div className="sticky top-0 z-20 flex items-center justify-between bg-heosl-navy px-4 py-3 text-white shadow-sm lg:hidden">
        <button
          type="button"
          onClick={() => setMobileOpen(true)}
          className="rounded-[4px] p-1.5 text-white hover:bg-white/10"
          aria-label="Open navigation menu"
        >
          <Menu className="h-6 w-6" />
        </button>
        <span className="font-sans text-sm font-extrabold tracking-[0.2em]">HEOSL</span>
        <div className="w-8" />
      </div>

      {/* Main Content Area */}
      <main className="lg:pl-64">
        <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">{children}</div>
      </main>
    </div>
  );
}
