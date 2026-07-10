'use client';

import React, { Suspense } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { Shield, ClipboardList, CheckCircle2, Star, Users } from 'lucide-react';
import { cn } from '@/lib/utils';

function BrokerTabsInner() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  
  const currentTier = searchParams.get('tier') || 'all';
  const isBrokersRoute = pathname === '/dashboard/brokers';
  const isRequestsRoute = pathname === '/dashboard/brokers/requests';

  const tabs = [
    {
      name: 'All Brokers',
      href: '/dashboard/brokers',
      icon: Users,
      isActive: isBrokersRoute && currentTier === 'all',
    },
    {
      name: 'Standard',
      href: '/dashboard/brokers?tier=standard',
      icon: Shield,
      isActive: isBrokersRoute && currentTier === 'standard',
    },
    {
      name: 'Verified',
      href: '/dashboard/brokers?tier=verified',
      icon: CheckCircle2,
      isActive: isBrokersRoute && currentTier === 'verified',
    },
    {
      name: 'Premium',
      href: '/dashboard/brokers?tier=premium',
      icon: Star,
      isActive: isBrokersRoute && currentTier === 'premium',
    },
    {
      name: 'Broker Requests',
      href: '/dashboard/brokers/requests',
      icon: ClipboardList,
      isActive: isRequestsRoute,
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

export function BrokerTabs() {
  return (
    <Suspense fallback={<div className="h-[45px] w-full border-b border-border mb-6 animate-pulse bg-muted/20" />}>
      <BrokerTabsInner />
    </Suspense>
  );
}

