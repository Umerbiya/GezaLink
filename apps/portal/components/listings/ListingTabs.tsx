'use client';

import React, { Suspense } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { Building2, CheckCircle2, Clock, XCircle } from 'lucide-react';
import { cn } from '@/lib/utils';

function ListingTabsInner() {
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const onListingsPage = pathname === '/admin/listings';
  const currentStatus = searchParams.get('status');

  const isAll = onListingsPage && !currentStatus;

  const tabs = [
    { name: 'All Listings', href: '/admin/listings', icon: Building2, isActive: isAll },
    { name: 'Pending Review', href: '/admin/listings?status=pending_review', icon: Clock, isActive: onListingsPage && currentStatus === 'pending_review' },
    { name: 'Active', href: '/admin/listings?status=active', icon: CheckCircle2, isActive: onListingsPage && currentStatus === 'active' },
    { name: 'Rejected', href: '/admin/listings?status=rejected', icon: XCircle, isActive: onListingsPage && currentStatus === 'rejected' },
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
