'use client';

import React, { Suspense } from 'react';
import Link from 'next/link';
import { useSearchParams, usePathname } from 'next/navigation';
import { Users, Building2, Shield, ShieldCheck, Banknote, UserCheck } from 'lucide-react';
import { cn } from '@/lib/utils';

function UserTabsInner({ actorRole }: { actorRole?: string }) {
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const currentGroup = pathname.includes('/tenants') ? 'tenants' : 'administrative';
  const currentRole = searchParams.get('role');
  const currentType = searchParams.get('account_type');

  // Users: filter by account type (individual or agency). Staff: filter by staff role. The matrix decides what each
  // staff role may do on the page; the tabs only filter.
  const tabs =
    currentGroup === 'tenants'
      ? [
          { name: 'All users', href: '/admin/users/tenants', icon: Users, isActive: !currentType },
          { name: 'Individuals', href: '/admin/users/tenants?account_type=individual', icon: UserCheck, isActive: currentType === 'individual' },
          { name: 'Agencies', href: '/admin/users/tenants?account_type=agency', icon: Building2, isActive: currentType === 'agency' },
        ]
      : [
          { name: 'All staff', href: '/admin/users/administrative', icon: Users, isActive: !currentRole },
          { name: 'Admins', href: '/admin/users/administrative?role=admin', icon: Shield, isActive: currentRole === 'admin' },
          { name: 'Moderators', href: '/admin/users/administrative?role=moderator', icon: ShieldCheck, isActive: currentRole === 'moderator' },
          { name: 'Finance', href: '/admin/users/administrative?role=finance', icon: Banknote, isActive: currentRole === 'finance' },
        ];
  void actorRole;
  const adminTabs = tabs;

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
