'use client';

import React from 'react';
import { usePathname } from 'next/navigation';

const PAGE_TITLES: Record<string, string> = {
  '/portal/dashboard': 'Dashboard',
  '/portal/geography': 'Geography',
  '/portal/users': 'Users',
  '/portal/brokers': 'Brokers',
  '/portal/listings': 'Listings',
  '/portal/leads': 'Leads',
  '/portal/showings': 'Showings',
  '/portal/transactions': 'Transactions',
  '/portal/payouts': 'Payouts',
  '/portal/commission': 'Commission Settings',
  '/portal/audit': 'Audit Log',
  '/portal/config': 'System Config',
  '/portal/unauthorized': 'Unauthorized',
};

export function TopBar() {
  const pathname = usePathname();

  const title = Object.entries(PAGE_TITLES).find(([key]) =>
    pathname === key || pathname.startsWith(key + '/')
  )?.[1] ?? 'KirayLink Portal';

  return (
    <header className="h-16 shrink-0 bg-gray-800 border-b border-gray-700 flex items-center px-6">
      <h1 className="text-lg font-semibold text-white">{title}</h1>
    </header>
  );
}
