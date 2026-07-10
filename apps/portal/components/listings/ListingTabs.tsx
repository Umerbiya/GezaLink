'use client';

import React, { Suspense } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { Building2, Star, Shield, Clock } from 'lucide-react';
import { cn } from '@/lib/utils';

function ListingTabsInner() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  
  const currentTier = searchParams.get('tier');
  const currentStatus = searchParams.get('status');
  
  const isAll = !currentTier && !currentStatus;

  const tabs = [
    {
      name: 'All Listings',
      href: '/dashboard/listings',
      icon: Building2,
      isActive: isAll,
    },
    {
      name: 'Premium (Tier 2)',
      href: '/dashboard/listings?tier=tier_2_premium',
      icon: Star,
      isActive: currentTier === 'tier_2_premium',
    },
    {
      name: 'Free (Tier 1)',
      href: '/dashboard/listings?tier=tier_1_free',
      icon: Shield,
      isActive: currentTier === 'tier_1_free',
    },
    {
      name: 'Pending Approval',
      href: '/dashboard/listings?status=pending_verification',
      icon: Clock,
      isActive: currentStatus === 'pending_verification',
    }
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
