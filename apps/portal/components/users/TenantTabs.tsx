'use client';

import React, { Suspense } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { Users, Home, User } from 'lucide-react';
import { cn } from '@/lib/utils';

function TenantTabsInner() {
  const searchParams = useSearchParams();
  const currentRole = searchParams.get('role');
  const isAll = !currentRole;

  const tabs = [
    {
      name: 'All',
      href: '/dashboard/tenants',
      icon: Users,
      isActive: isAll,
    },
    {
      name: 'Owners',
      href: '/dashboard/tenants?role=direct_owner',
      icon: Home,
      isActive: currentRole === 'direct_owner',
    },
    {
      name: 'Tenants',
      href: '/dashboard/tenants?role=tenant',
      icon: User,
      isActive: currentRole === 'tenant',
    },
  ];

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
                tab.isActive
                  ? 'text-indigo-500'
                  : 'text-muted-foreground hover:text-foreground'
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

export function TenantTabs() {
  return (
    <Suspense fallback={<div className="h-[45px] w-full border-b border-border mb-6 animate-pulse bg-muted/20" />}>
      <TenantTabsInner />
    </Suspense>
  );
}
