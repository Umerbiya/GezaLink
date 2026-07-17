'use client';

import React, { Suspense } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { Building2, Star, Shield, Clock, Zap } from 'lucide-react';
import { cn } from '@/lib/utils';

function ListingTabsInner() {
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const onListingsPage = pathname === '/dashboard/listings';
  const currentTier = searchParams.get('tier');
  const currentStatus = searchParams.get('status');

  const isAll = onListingsPage && !currentTier && !currentStatus;

  const tabs = [
    {
      name: 'All Listings',
      href: '/dashboard/listings',
      icon: Building2,
      isActive: isAll,
    },
    {
      name: 'Premium',
      href: '/dashboard/listings?tier=tier_2_premium',
      icon: Star,
      isActive: onListingsPage && currentTier === 'tier_2_premium',
    },
    {
      name: 'Free',
      href: '/dashboard/listings?tier=tier_1_free',
      icon: Shield,
      isActive: onListingsPage && currentTier === 'tier_1_free',
    },
    {
      name: 'Pending Approval',
      href: '/dashboard/listings?status=pending_verification',
      icon: Clock,
      isActive: onListingsPage && currentStatus === 'pending_verification',
    },
    {
      name: 'Boost Requests',
      href: '/dashboard/listings/boost-requests',
      icon: Zap,
      isActive: pathname === '/dashboard/listings/boost-requests',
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

export function ListingTabs() {
  return (
    <Suspense fallback={<div className="h-[45px] w-full border-b border-border mb-6 animate-pulse bg-muted/20" />}>
      <ListingTabsInner />
    </Suspense>
  );
}
