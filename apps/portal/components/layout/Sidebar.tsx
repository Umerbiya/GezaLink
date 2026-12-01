'use client';

import { parseRole } from '@Gezalink/core-sdk/roles';
import React from 'react';
import { Link, usePathname, useRouter } from '@/i18n/navigation';
import { authClient } from '@Gezalink/auth/client';
import { LogOut } from 'lucide-react';
import { cn } from '@/lib/utils';
import { BrandIcon } from '@/components/brand/brand-icon';
import { visibleNavSections } from '@/lib/sidebar-nav';

export interface SidebarProps {
  role: string;
  profileName: string;
  profileInitial: string;
  className?: string;
}

export function Sidebar({ role, profileName, profileInitial, className }: SidebarProps) {
  const pathname = usePathname();
  const router = useRouter();

  const handleLogout = async () => {
    await authClient.signOut();
    router.push('/auth/login');
  };

  const navSections = visibleNavSections(role);

  // An item is active when it is the LONGEST visible href that prefixes the path.
  // Without this, `/admin/users` stays lit on `/admin/users/tenants` next to the
  // `Tenants` entry that owns it.
  const visibleHrefs = navSections.flatMap((section) => section.items.map((item) => item.href));
  const activeHref = visibleHrefs
    .filter((href) => (href === '/admin' ? pathname === '/admin' : pathname === href || pathname.startsWith(`${href}/`)))
    .sort((a, b) => b.length - a.length)[0];

  return (
    <aside className={cn("w-64 flex-shrink-0 bg-background border-r border-border hidden md:flex flex-col h-full", className)}>
      {/* Logo */}
      <div className="h-16 flex items-center px-6 border-b border-border">
        <Link href="/admin" className="flex items-center gap-2.5" aria-label="Gezalink">
          <BrandIcon variant="light" className="h-8 w-8 shrink-0 dark:hidden" />
          <BrandIcon variant="dark" className="h-8 w-8 shrink-0 hidden dark:block" />
          <span className="text-xl font-bold tracking-tight text-foreground">
            Geza<span className="text-[#0e7a57] dark:text-[#12936a]">link</span>
          </span>
        </Link>
      </div>

      {/* Nav sections */}
      <div className="flex-1 overflow-y-auto py-4 px-3 space-y-5">
        {navSections.map((section) => {
          const visibleItems = section.items;

          return (
            <div key={section.label}>
              <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider px-3 mb-1.5">
                {section.label}
              </p>
              <div className="space-y-0.5">
                {visibleItems.map((item) => {
                  const isActive = item.href === activeHref;
                  const Icon = item.icon;
                  return (
                    <Link key={item.name} href={item.href}>
                      <span
                        className={cn(
                          'flex items-center gap-3 px-3 py-2.5 rounded-md text-sm font-medium transition-colors cursor-pointer',
                          isActive
                            ? 'bg-primary/10 text-primary'
                            : 'text-muted-foreground hover:text-foreground hover:bg-muted/50'
                        )}
                      >
                        <Icon
                          className={cn(
                            'h-4 w-4 shrink-0',
                            isActive ? 'text-primary' : 'text-muted-foreground'
                          )}
                        />
                        {item.name}
                      </span>
                    </Link>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      {/* User footer */}
      <div className="p-4 border-t border-border">
        <div className="flex items-center gap-3 px-3 py-3 rounded-lg bg-muted/20 border border-border">
          <div className="h-9 w-9 rounded-full bg-muted flex items-center justify-center text-foreground font-medium shrink-0">
            {profileInitial}
          </div>
          <div className="flex flex-col flex-1 overflow-hidden">
            <span className="text-sm font-medium text-foreground truncate">{profileName}</span>
            <span className="text-xs text-muted-foreground capitalize truncate">
              {parseRole(role) ?? 'user'}
            </span>
          </div>
          <LogOut
            onClick={handleLogout}
            className="h-4 w-4 text-muted-foreground hover:text-foreground cursor-pointer shrink-0"
          />
        </div>
      </div>
    </aside>
  );
}
