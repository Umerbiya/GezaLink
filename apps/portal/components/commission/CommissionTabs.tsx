'use client';

import React, { Suspense } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { SlidersHorizontal, GitBranch, Scale } from 'lucide-react';
import { cn } from '@/lib/utils';

interface CommissionTabsProps {
  /** Actor role — Settings & Versioned Rules are Super Admin only; Overrides is
   * also available to City Admins (who propose, Super Admin approves). */
  role: string;
}

function CommissionTabsInner({ role }: CommissionTabsProps) {
  const pathname = usePathname();
  const isSuperAdmin = role === 'super_admin';

  const tabs = [
    isSuperAdmin && {
      name: 'Settings',
      href: '/dashboard/commission',
      icon: SlidersHorizontal,
      isActive: pathname === '/dashboard/commission',
    },
    isSuperAdmin && {
      name: 'Versioned Rules',
      href: '/dashboard/commission/rules',
      icon: GitBranch,
      isActive: pathname === '/dashboard/commission/rules',
    },
    {
      name: 'Overrides',
      href: '/dashboard/commission/proposals',
      icon: Scale,
      isActive: pathname === '/dashboard/commission/proposals',
    },
  ].filter(Boolean) as { name: string; href: string; icon: React.ComponentType<{ className?: string }>; isActive: boolean }[];

  if (tabs.length < 2) return null;

  return (
    <div className="w-full border-b border-border mb-6">
      <div className="flex items-center gap-6 overflow-x-auto no-scrollbar">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          return (
            <Link
              key={tab.name}
              href={tab.href}
              className={cn(
                'flex items-center gap-2 pb-3 text-sm font-medium transition-colors relative whitespace-nowrap',
                tab.isActive ? 'text-indigo-500' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <Icon className="h-4 w-4" />
              {tab.name}
              {tab.isActive && (
                <div className="absolute bottom-[-1px] left-0 right-0 h-0.5 bg-indigo-500 rounded-t-full" />
              )}
            </Link>
          );
        })}
      </div>
    </div>
  );
}

export function CommissionTabs({ role }: CommissionTabsProps) {
  return (
    <Suspense fallback={<div className="h-[45px] w-full border-b border-border mb-6 animate-pulse bg-muted/20" />}>
      <CommissionTabsInner role={role} />
    </Suspense>
  );
}
