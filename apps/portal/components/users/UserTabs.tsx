'use client';

import React, { Suspense } from 'react';
import Link from 'next/link';
import { useSearchParams, usePathname } from 'next/navigation';
import { Users, MapPin, Map, Headphones, Banknote, UserCheck } from 'lucide-react';
import { cn } from '@/lib/utils';

function UserTabsInner({ actorRole }: { actorRole?: string }) {
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const currentGroup = pathname.includes('/tenants') ? 'tenants' : 'administrative';
  const currentRole = searchParams.get('role');

  // Tenants has no role sub-tabs: owning/listing is a capability
  // (Profile.is_owner), not a distinct role, so there's nothing left to split
  // this group into — every row here is a "tenant", with an inline badge for
  // the ones who also own/list property. Nothing to render for that group.
  if (currentGroup === 'tenants') {
    return null;
  }

  // ── Role sub-tabs (Administrative only — these remain genuinely distinct roles) ──
  const adminTabs = [
    {
      name: 'All Admin',
      href: '/admin/users/administrative',
      icon: Users,
      isActive: currentGroup === 'administrative' && !currentRole,
      allowedRoles: ['super_admin', 'city_admin'],
    },
    {
      name: 'City Admins',
      href: '/admin/users/administrative?role=city_admin',
      icon: Map,
      isActive: currentGroup === 'administrative' && currentRole === 'city_admin',
      allowedRoles: ['super_admin'],
    },
    {
      name: 'SubCity Admins',
      href: '/admin/users/administrative?role=subcity_admin',
      icon: MapPin,
      isActive: currentGroup === 'administrative' && currentRole === 'subcity_admin',
      allowedRoles: ['super_admin', 'city_admin'],
    },
    {
      name: 'City Finance',
      href: '/admin/users/administrative?role=city_finance',
      icon: Banknote,
      isActive: currentGroup === 'administrative' && currentRole === 'city_finance',
      allowedRoles: ['super_admin', 'city_admin'],
    },
    {
      // Label matches ROLE_LABELS.call_center_agent in user-meta.tsx — the tab and
      // the badge on the rows it lists must not read as two different roles.
      name: 'Intake Agents',
      href: '/admin/users/administrative?role=call_center_agent',
      icon: Headphones,
      isActive: currentGroup === 'administrative' && currentRole === 'call_center_agent',
      allowedRoles: ['super_admin', 'city_admin'],
    },
    {
      name: 'Advisors',
      href: '/admin/users/administrative?role=advisor',
      icon: UserCheck,
      isActive: currentGroup === 'administrative' && currentRole === 'advisor',
      allowedRoles: ['super_admin', 'city_admin', 'subcity_admin'],
    },
  ].filter(tab => !actorRole || tab.allowedRoles.includes(actorRole));

  // A SubCity Admin is left with the single "Advisors" tab — buildScopedWhere()
  // narrows this screen to advisors in their sub-city no matter what `role` is
  // requested, so there is nothing to switch between. Render no tab strip rather
  // than a one-item one that looks clickable but changes nothing.
  if (adminTabs.length <= 1) {
    return null;
  }

  return (
    <div className="w-full border-b border-border mb-6">
      <div className="flex items-center gap-6 overflow-x-auto no-scrollbar">
        {adminTabs.map((tab) => {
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
    <Suspense fallback={<div className="h-[45px] w-full border-b border-border mb-6 animate-pulse bg-muted/20" />}>
      <UserTabsInner actorRole={actorRole} />
    </Suspense>
  );
}
