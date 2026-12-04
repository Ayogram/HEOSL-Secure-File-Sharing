'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  LayoutDashboard,
  UploadCloud,
  History,
  ShieldCheck,
  LogOut,
  X,
} from 'lucide-react';
import { HeritageLogo } from '@/components/brand';
import { useAuth } from '@/lib/auth-context';

interface SidebarProps {
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

interface NavItem {
  label: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  adminOnly?: boolean;
}

const navItems: NavItem[] = [
  { label: 'Monthly Dashboard', href: '/dashboard', icon: LayoutDashboard },
  { label: 'Send Files', href: '/upload', icon: UploadCloud },
  { label: 'Transfer History', href: '/history', icon: History },
  { label: 'Administration', href: '/admin', icon: ShieldCheck, adminOnly: true },
];

export function Sidebar({ mobileOpen, onCloseMobile }: SidebarProps) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, logout } = useAuth();

  const handleLogout = async () => {
    await logout();
    router.replace('/login');
  };

  const visibleItems = navItems.filter((item) => !item.adminOnly || user?.role === 'ADMIN');

  const content = (
    <aside className="flex h-full w-64 flex-col bg-heosl-navy text-white">
      {/* Top Brand Logo Block */}
      <div className="flex items-center justify-between border-b border-white/15 px-5 py-5">
        <Link href="/dashboard" onClick={onCloseMobile} className="block w-full">
          <HeritageLogo variant="framed" width={132} className="w-full" />
        </Link>
        <button
          type="button"
          onClick={onCloseMobile}
          className="ml-2 rounded p-1.5 text-white/80 hover:bg-white/10 hover:text-white lg:hidden"
          aria-label="Close navigation menu"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Navigation Links — active item highlighted by thin white vertical line (echoing logo center line) */}
      <nav className="flex-1 space-y-1 px-3 py-5" aria-label="Primary Navigation">
        {visibleItems.map((item) => {
          const isActive = pathname === item.href || pathname.startsWith(`${item.href}/`);
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={onCloseMobile}
              className={`group relative flex items-center gap-3 rounded-[4px] px-4 py-3 text-sm font-medium transition-colors ${
                isActive
                  ? 'bg-white/[0.12] text-white font-semibold'
                  : 'text-white/80 hover:bg-white/[0.08] hover:text-white'
              }`}
            >
              {/* Thin white vertical indicator line echoing the logo's center wellbore */}
              <span
                className={`absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r bg-white transition-opacity ${
                  isActive ? 'opacity-100' : 'opacity-0 group-hover:opacity-40'
                }`}
                aria-hidden="true"
              />
              <Icon className="h-4 w-4 shrink-0" />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>

      {/* Bottom User Card & Sign Out */}
      <div className="border-t border-white/15 p-4">
        {user && (
          <div className="mb-3 rounded-[5px] bg-heosl-deep/70 px-3.5 py-2.5">
            <p className="truncate text-sm font-semibold text-white">{user.fullName}</p>
            <p className="truncate text-xs text-white/70">{user.email}</p>
            <span className="mt-1.5 inline-block rounded-[3px] border border-white/25 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white/90">
              {user.role}
            </span>
          </div>
        )}

        <button
          type="button"
          onClick={handleLogout}
          className="flex w-full items-center justify-center gap-2 rounded-[5px] border border-white/25 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-white/10"
        >
          <LogOut className="h-4 w-4" />
          Sign Out
        </button>

        <div className="mt-3 text-center text-[10px] font-bold tracking-[0.22em] text-white/50">
          HEOSL SECURE TRANSFER
        </div>
      </div>
    </aside>
  );

  return (
    <>
      {/* Desktop Fixed Sidebar */}
      <div className="hidden lg:fixed lg:inset-y-0 lg:left-0 lg:z-30 lg:flex">
        {content}
      </div>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden" role="dialog" aria-modal="true">
          <div
            className="fixed inset-0 bg-heosl-deep/50 backdrop-blur-[1px]"
            onClick={onCloseMobile}
          />
          <div className="relative z-10 flex h-full">{content}</div>
        </div>
      )}
    </>
  );
}
