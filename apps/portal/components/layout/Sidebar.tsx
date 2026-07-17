'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createBrowserClient } from '@supabase/ssr';
import {
  LayoutDashboard,
  Users,
  Map,
  Building2,
  CreditCard,
  Settings,
  Shield,
  ShieldAlert,
  ShieldCheck,
  FileText,
  CalendarDays,
  LogOut,
  Bell,
  Banknote,
  BarChart3,
  PhoneCall,
  Scale,
  ScanLine,
  Zap,
  Tag,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';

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
    const supabase = createBrowserClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
    );
    await supabase.auth.signOut();
    router.push('/auth/login');
  };

  const navSections = [
    {
      label: 'Overview',
      items: [
        { name: 'Dashboard', href: '/dashboard', icon: LayoutDashboard, allowedRoles: ['super_admin', 'city_admin', 'subcity_admin', 'city_finance', 'call_center_agent'] },
      ],
    },
    {
      label: 'Organization',
      items: [
        { name: 'Geography', href: '/dashboard/geography', icon: Map, allowedRoles: ['super_admin'] },
        { name: 'Administrators', href: '/dashboard/users/administrative', icon: Shield, allowedRoles: ['super_admin', 'city_admin'] },
        { name: 'Tenants & Owners', href: '/dashboard/users/tenants', icon: Users, allowedRoles: ['super_admin', 'city_admin'] },
      ],
    },
    {
      label: 'Marketplace',
      items: [
        // Call Center agents own the pending-attempts queue (§4.1), lead
        // qualification (§4.3) and showing scheduling (§4.5).
        { name: 'Call Center', href: '/dashboard/call-center', icon: PhoneCall, allowedRoles: ['super_admin', 'call_center_agent'] },
        { name: 'Brokers', href: '/dashboard/brokers', icon: Shield, allowedRoles: ['super_admin', 'city_admin', 'subcity_admin'] },
        { name: 'Listings', href: '/dashboard/listings', icon: Building2, allowedRoles: ['super_admin', 'city_admin', 'subcity_admin'] },
        { name: 'Boost Requests', href: '/dashboard/listings/boost-requests', icon: Zap, allowedRoles: ['super_admin', 'city_admin', 'subcity_admin'] },
        { name: 'Leads', href: '/dashboard/leads', icon: FileText, allowedRoles: ['super_admin', 'city_admin', 'subcity_admin', 'call_center_agent'] },
        { name: 'Showings', href: '/dashboard/showings', icon: CalendarDays, allowedRoles: ['city_admin', 'subcity_admin', 'call_center_agent'] },
        // Field scheduling calendar — SubCity Admins manage their own; City Admins
        // oversee (and can be scheduled on behalf of a blocked SubCity Admin).
        { name: 'Schedule', href: '/dashboard/schedule', icon: CalendarDays, allowedRoles: ['subcity_admin', 'city_admin'] },
        { name: 'Transactions', href: '/dashboard/transactions', icon: CreditCard, allowedRoles: ['super_admin', 'city_admin', 'subcity_admin', 'city_finance'] },
        // pr.web-portal §2.8: City Admin has oversight-only access to commissions;
        // §5.5, §5.6, §5.7: Verifications / Adjustments / Reconciliation are
        // City-Finance-only actions.
        { name: 'Commissions', href: '/dashboard/finance/commissions', icon: Banknote, allowedRoles: ['super_admin', 'city_finance', 'city_admin'] },
        { name: 'Pending Deals', href: '/dashboard/pending-deals', icon: Banknote, allowedRoles: ['super_admin', 'city_finance'] },
        { name: 'Verifications', href: '/dashboard/finance/verifications', icon: ShieldCheck, allowedRoles: ['super_admin', 'city_finance'] },
        { name: 'Adjustments', href: '/dashboard/finance/adjustments', icon: Scale, allowedRoles: ['super_admin', 'city_finance'] },
        { name: 'Reconciliation', href: '/dashboard/finance/reconciliation', icon: ScanLine, allowedRoles: ['super_admin', 'city_finance'] },
        { name: 'My Ledger', href: '/dashboard/finance/my-ledger', icon: CreditCard, allowedRoles: ['city_admin', 'subcity_admin'] },
        { name: 'Lease Contracts', href: '/dashboard/lease-contracts', icon: FileText, allowedRoles: ['city_admin', 'subcity_admin'] },
        { name: 'Payouts', href: '/dashboard/payouts', icon: CreditCard, allowedRoles: ['super_admin', 'city_finance'] },
        { name: 'Disputes', href: '/dashboard/disputes', icon: ShieldAlert, allowedRoles: ['subcity_admin', 'city_admin', 'super_admin'] },
      ],
    },
    {
      label: 'System',
      items: [
        { name: 'Commission Settings', href: '/dashboard/commission', icon: Settings, allowedRoles: ['super_admin'] },
        { name: 'Commission Overrides', href: '/dashboard/commission/proposals', icon: Scale, allowedRoles: ['super_admin', 'city_admin'] },
        // pr.web-portal §5.6: City Finance owns the financial-reports catalog.
        { name: 'Reports', href: '/dashboard/reports', icon: BarChart3, allowedRoles: ['super_admin', 'city_admin', 'city_finance'] },
        // pr.web-portal §1.8: global audit-log explorer is Super Admin only.
        { name: 'Audit Logs', href: '/dashboard/audit', icon: FileText, allowedRoles: ['super_admin', 'city_admin'] },
        { name: 'Notifications', href: '/dashboard/notifications', icon: Bell, allowedRoles: ['super_admin', 'city_admin', 'city_finance', 'call_center_agent', 'subcity_admin'] },
        { name: 'System Config', href: '/dashboard/system-config', icon: Settings, allowedRoles: ['super_admin'] },
        { name: 'Boost Pricing', href: '/dashboard/system-config/boost-packages', icon: Tag, allowedRoles: ['super_admin'] },
        { name: 'Settings', href: '/dashboard/settings', icon: Settings, allowedRoles: ['super_admin', 'subcity_admin'] },
      ],
    },
  ];

  // Nested routes (e.g. /dashboard/listings/boost-requests under /dashboard/listings)
  // would otherwise match both a parent and a child item's prefix check and highlight
  // both at once — pick only the most specific (longest href) match across every
  // visible item so exactly one nav entry is ever active.
  const activeHref = navSections
    .flatMap((section) => section.items.filter((item) => item.allowedRoles.includes(role)))
    .filter((item) => (item.href === '/dashboard' ? pathname === '/dashboard' : pathname === item.href || pathname.startsWith(`${item.href}/`)))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href;

  return (
    <aside className={cn("w-64 flex-shrink-0 bg-background border-r border-border hidden md:flex flex-col h-full", className)}>
      {/* Logo */}
      <div className="h-16 flex items-center px-6 border-b border-border">
        <div className="flex items-center gap-2">
          <div className="h-8 w-8 rounded-lg bg-indigo-500 flex items-center justify-center text-white font-bold">
            K
          </div>
          <span className="text-xl font-bold bg-gradient-to-r from-indigo-400 to-cyan-400 bg-clip-text text-transparent">
            Gezalink
          </span>
        </div>
      </div>

      {/* Nav sections */}
      <div className="flex-1 overflow-y-auto py-4 px-3 space-y-5">
        {navSections.map((section) => {
          const visibleItems = section.items.filter((item) => item.allowedRoles.includes(role));
          if (visibleItems.length === 0) return null;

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
              {role.replace(/_/g, ' ')}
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
