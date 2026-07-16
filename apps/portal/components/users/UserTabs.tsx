'use client';

import React, { Suspense } from 'react';
import Link from 'next/link';
import { useSearchParams, usePathname } from 'next/navigation';
import { Users, MapPin, Map, Building2, User, Headphones, Banknote, Briefcase } from 'lucide-react';
import { cn } from '@/lib/utils';

function UserTabsInner({ actorRole }: { actorRole?: string }) {
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const currentGroup = pathname.includes('/tenants') ? 'tenants' : 'administrative';
  const currentRole = searchParams.get('role');
  const currentOwners = searchParams.get('owners');

  // ── Top-level group switcher ──────────────────────────────────────────────
  const groupTabs = [
    {
      name: 'Administrative',
      href: '/dashboard/users/administrative',
      isActive: currentGroup === 'administrative',
    },
    {
      name: 'Tenants & Owners',
      href: '/dashboard/users/tenants',
      isActive: currentGroup === 'tenants',
    },
    {
      name: 'Brokers',
      href: '/dashboard/brokers',
      isActive: false, // always false — we're not in /dashboard/brokers when UserTabs renders
    },
  ];

  // ── Role sub-tabs (only shown for admin/tenant groups) ────────────────────
  const adminTabs = [
    {
      name: 'All Admin',
      href: '/dashboard/users/administrative',
      icon: Users,
      isActive: currentGroup === 'administrative' && !currentRole,
      allowedRoles: ['super_admin', 'city_admin', 'subcity_admin'],
    },
    {
      name: 'City Admins',
      href: '/dashboard/users/administrative?role=city_admin',
      icon: Map,
      isActive: currentGroup === 'administrative' && currentRole === 'city_admin',
      allowedRoles: ['super_admin'],
    },
    {
      name: 'SubCity Admins',
      href: '/dashboard/users/administrative?role=subcity_admin',
      icon: MapPin,
      isActive: currentGroup === 'administrative' && currentRole === 'subcity_admin',
      allowedRoles: ['super_admin', 'city_admin', 'subcity_admin'],
    },
    {
      name: 'City Finance',
      href: '/dashboard/users/administrative?role=city_finance',
      icon: Banknote,
      isActive: currentGroup === 'administrative' && currentRole === 'city_finance',
      allowedRoles: ['super_admin', 'city_admin'],
    },
    {
      name: 'Call Center',
      href: '/dashboard/users/administrative?role=call_center_agent',
      icon: Headphones,
      isActive: currentGroup === 'administrative' && currentRole === 'call_center_agent',
      allowedRoles: ['super_admin', 'city_admin'],
    },
  ].filter(tab => !actorRole || tab.allowedRoles.includes(actorRole));

  const tenantTabs = [
    {
      name: 'All',
      href: '/dashboard/users/tenants',
      icon: Users,
      isActive: currentGroup === 'tenants' && !currentOwners,
    },
    {
      name: 'Owner',
      href: '/dashboard/users/tenants?owners=true',
      icon: Building2,
      isActive: currentGroup === 'tenants' && currentOwners === 'true',
    },
    {
      name: 'Tenants',
      href: '/dashboard/users/tenants?owners=false',
      icon: User,
      isActive: currentGroup === 'tenants' && currentOwners === 'false',
    },
  ];

  const activeTabs = currentGroup === 'administrative' ? adminTabs : tenantTabs;

  return (
    <div className="w-full mb-6 space-y-0">
      {/* Group switcher row */}
      <div className="flex items-center gap-1 mb-0 border-b border-border">
        {groupTabs.map((tab) => (
          <Link
            key={tab.name}
            href={tab.href}
            className={cn(
              'flex items-center gap-2 px-4 py-2.5 text-sm font-medium transition-colors relative whitespace-nowrap rounded-t-md',
              tab.isActive
                ? 'bg-card text-foreground border border-b-card border-border -mb-px z-10'
                : 'text-muted-foreground hover:text-foreground hover:bg-muted/40'
            )}
          >
            {tab.name === 'Brokers' && <Briefcase className="h-4 w-4" />}
            {tab.name}
          </Link>
        ))}
      </div>

      {/* Role sub-tab row */}
      <div className="flex items-center gap-6 overflow-x-auto no-scrollbar border-b border-border pt-1">
        {activeTabs.map((tab) => {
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
                <div className="absolute -bottom-px left-0 right-0 h-0.5 bg-indigo-500 rounded-t-full" />
              )}
            </Link>
          );
        })}
      </div>
    </div>
  );
}

export function UserTabs({ actorRole }: { actorRole?: string }) {
  return (
    <Suspense fallback={<div className="h-[88px] w-full border-b border-border mb-6 animate-pulse bg-muted/20" />}>
      <UserTabsInner actorRole={actorRole} />
    </Suspense>
  );
}
