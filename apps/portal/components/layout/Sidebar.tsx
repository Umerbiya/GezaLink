'use client';

import React from 'react';
import { Link, usePathname, useRouter } from '@/i18n/navigation';
import { authClient } from '@Gezalink/auth/client';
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
  GitBranch,
  Flag,
  Tag,
  UserCheck,
  UserSearch,
  Gauge,
  History,
  ClipboardList,
  CalendarCheck,
  Handshake,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { BrandIcon } from '@/components/brand/brand-icon';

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

  const navSections = [
    {
      label: 'Overview',
      items: [
        // `advisor` and `call_center_agent` are deliberately absent here —
        // each lands on their own purpose-built dashboard instead (Advisor
        // section below / Call Center section's CC Dashboard), which carries
        // agent-scoped data this generic org-wide page never did
        // (docs/advisor/sep_25_implementationplan.md Phase 1, §3 corrected
        // sidebar; docs/callcenter/sep_25_implementationplan.md).
        { name: 'Dashboard', href: '/admin', icon: LayoutDashboard, allowedRoles: ['super_admin', 'city_admin', 'subcity_admin', 'city_finance'] },
      ],
    },
    {
      // Advisor's own dashboard (Phase 1). Kept as its own top section, first,
      // matching the plan's §3 corrected sidebar — `advisor`-only for now;
      // `city_admin`/`subcity_admin` reach the route read-only (middleware
      // ROUTE_RULES) but get no nav entry until an oversight view exists to
      // link them to.
      label: 'Advisor',
      items: [
        { name: 'Dashboard', href: '/admin/advisor', icon: LayoutDashboard, allowedRoles: ['advisor'] },
        // The case workspace (Phase 2) — where an advisor actually qualifies,
        // verifies availability, schedules and closes a case. Distinct from
        // the generic Leads entry below, which stays read-only oversight.
        { name: 'My Cases', href: '/admin/advisor/cases', icon: FileText, allowedRoles: ['advisor'] },
        // Availability + Follow-ups (Phase 3) — the two queues the dashboard's
        // "Availability Pending" and "Follow-ups Due" cards click through to.
        { name: 'Availability', href: '/admin/advisor/availability', icon: CalendarCheck, allowedRoles: ['advisor'] },
        { name: 'Follow-ups', href: '/admin/advisor/follow-ups', icon: PhoneCall, allowedRoles: ['advisor'] },
        // Phase 6 (advisor) — self-scoped scorecard (plan §2.18). Advisor-only nav
        // entry, same posture as Dashboard above: city_admin/subcity_admin reach
        // the route read-only (ROUTE_RULES) but have no personal case load to
        // score, so they get no link here.
        { name: 'My Performance', href: '/admin/advisor/reports', icon: BarChart3, allowedRoles: ['advisor'] },
      ],
    },
    {
      label: 'Organization',
      items: [
        { name: 'Geography', href: '/admin/geography', icon: Map, allowedRoles: ['super_admin'] },
        // One entry, two labels: advisor management lives on the shared staff
        // screen (advisor-role plan §7.1, folded-in option), and a SubCity Admin
        // sees nothing there but advisors in their own sub-city — so calling it
        // "Administrators" for them would name a list they can't see. Super/City
        // Admins reach the same advisor filter via the Advisors tab on the page.
        {
          name: role === 'subcity_admin' ? 'Advisors' : 'Administrators',
          href: '/admin/users/administrative',
          icon: role === 'subcity_admin' ? UserCheck : Shield,
          allowedRoles: ['super_admin', 'city_admin', 'subcity_admin'],
        },
        { name: 'Tenants', href: '/admin/users/tenants', icon: Users, allowedRoles: ['super_admin', 'city_admin'] },
      ],
    },
    {
      // Call Center hub (docs/callcenter/sep_25_implementationplan.md). Its own
      // section, matching the Advisor section's pattern above — these items used
      // to be flattened into the generic Marketplace section below along with
      // Brokers/Listings/Commissions/etc., which made an agent's sidebar read as
      // one undifferentiated list instead of a purpose-built work surface.
      label: 'Call Center',
      items: [
        // ONE entry, five queues (Phase 6). Call Requests, Property Requests,
        // Offer Queue, Ghost Queue and Lister Verification used to be four
        // separate top-level entries here with no counts on any of them; they are
        // one job and are now tabs inside the hub, which shows all five counts on
        // every one of them (see CallCenterHub). Labelled "Call Requests" — the
        // hub's own tab strip already calls this queue that; "Call Center" would
        // collide with the section label above it.
        { name: 'Call Requests', href: '/admin/call-center', icon: PhoneCall, allowedRoles: ['super_admin', 'call_center_agent'] },
        // Phase 5 (call center) — the SLA matrix + My Active Intake + Recent
        // Activity dashboard. A separate entry, not a hub tab (CallCenterHub's
        // own NON_QUEUE_SECTIONS comment): it carries no count and is not one
        // of the five/six intake queues.
        { name: 'CC Dashboard', href: '/admin/call-center/overview', icon: Gauge, allowedRoles: ['super_admin', 'call_center_agent'] },
        // Customer lookup (Phase 1 of docs/callcenter/sep_25_implementationplan.md
        // §3.1). A SECOND entry rather than a sixth hub tab, for two reasons: it is
        // not a queue and has no count to carry, and `advisor` can reach it but
        // cannot open the hub at all — without this they have no route to the
        // customer whose case they own. Agents get it here AND as the lookup box in
        // the hub chrome, which is the one they use mid-call.
        { name: 'Customers', href: '/admin/call-center/customers', icon: UserSearch, allowedRoles: ['super_admin', 'call_center_agent', 'advisor'] },
        // Interaction history (Phase 6 of docs/callcenter/sep_25_implementationplan.md
        // §5 Phase 6). Same three roles as Customers, same reason: an advisor
        // reads their own case history here too but cannot open the hub chrome
        // this link normally rides alongside.
        { name: 'Interactions', href: '/admin/call-center/interactions', icon: History, allowedRoles: ['super_admin', 'call_center_agent', 'advisor'] },
        // My Tasks (Phase 6). Agent-and-super_admin only — an advisor worklist
        // belongs on the advisor surface, not inside call-center hub chrome
        // they cannot render (mirrors HUB_ROLES in call-center-hub.ts).
        { name: 'My Tasks', href: '/admin/call-center/tasks', icon: ClipboardList, allowedRoles: ['super_admin', 'call_center_agent'] },
        // Phase 7 — agents get their OWN self-scoped report (§8.2 0.6), linked
        // directly since the /admin/reports catalog page stays admin-only and
        // would otherwise leave them with no route to it at all. super_admin
        // and city_admin already reach the same page via the System > Reports
        // catalog below, so this entry is agent-only.
        { name: 'My Performance', href: '/admin/reports/call-center', icon: BarChart3, allowedRoles: ['call_center_agent'] },
        // Phase 7 — team-level shift hours, super_admin only (§8.2 0.6).
        { name: 'CC Settings', href: '/admin/call-center/settings', icon: Settings, allowedRoles: ['super_admin'] },
        // Same route/data as the "Leads" entry in Marketplace below — duplicated
        // here, agent-only, so a call-center agent sees it inside their own
        // section instead of under a one-item stray "Marketplace" heading.
        // city_admin/subcity_admin/super_admin keep seeing it under Marketplace,
        // where it sits alongside their other oversight tools.
        { name: 'Leads', href: '/admin/leads', icon: FileText, allowedRoles: ['call_center_agent'] },
      ],
    },
    {
      label: 'Marketplace',
      items: [
        // The offer queue keeps a sidebar entry for the three roles that are NOT
        // call-center staff and therefore cannot open the hub: advisors own this
        // queue, and City/SubCity Admins read it as oversight of their own
        // advisors (advisor-role plan §5), so it is labelled for what it is to
        // them. For an agent or super_admin it is the hub's third tab, not a
        // second route into the same screen.
        ...(role === 'advisor' || role === 'city_admin' || role === 'subcity_admin'
          ? [{
              name: role === 'advisor' ? 'Offer Queue' : 'Advisor Queue',
              href: '/admin/call-center/offers',
              icon: Tag,
              allowedRoles: ['advisor', 'city_admin', 'subcity_admin'],
            }]
          : []),
        { name: 'Brokers', href: '/admin/brokers', icon: Shield, allowedRoles: ['super_admin', 'city_admin', 'subcity_admin'] },
        { name: 'Listings', href: '/admin/listings', icon: Building2, allowedRoles: ['super_admin', 'city_admin', 'subcity_admin'] },
        // Read-only oversight (plan §0) — an advisor's OWN worklist is My
        // Cases above, which is where every write action actually lives.
        // call_center_agent sees this same route/data as its own entry in the
        // Call Center section above instead of here.
        { name: 'Leads', href: '/admin/leads', icon: FileText, allowedRoles: ['super_admin', 'city_admin', 'subcity_admin'] },
        // Showing scheduling during lead qualification is a separate mechanism
        // (ScheduleStep/SchedulingView inside the Call Center hub's Lead
        // workflow cockpit) that call_center_agent keeps. This standalone
        // oversight/actions screen (dispatch/OTP/complete/cancel/bypass) is not
        // call-center's job — not part of docs/callcenter/sep_25_implementationplan.md's
        // §4 corrected IA, and confirmed out of scope by product.
        { name: 'Showings', href: '/admin/showings', icon: CalendarDays, allowedRoles: ['city_admin', 'subcity_admin', 'advisor'] },
        // Field scheduling calendar — SubCity Admins manage their own; City Admins
        // oversee (and can be scheduled on behalf of a blocked SubCity Admin).
        { name: 'Schedule', href: '/admin/schedule', icon: CalendarDays, allowedRoles: ['subcity_admin', 'city_admin', 'advisor'] },
        { name: 'Transactions', href: '/admin/transactions', icon: CreditCard, allowedRoles: ['super_admin', 'city_admin', 'subcity_admin', 'city_finance'] },
        // Phase 5 (advisor) — read-only Deal view scoped through
        // transaction.lead.owning_advisor_id (plan §2.15). Same "one entry, two
        // audiences" shape as Offer Queue / Advisor Queue above: super_admin
        // already has Transactions for this, so no separate entry for them.
        ...(role === 'advisor' || role === 'city_admin' || role === 'subcity_admin'
          ? [{
              name: role === 'advisor' ? 'Deals' : "Advisors' Deals",
              href: '/admin/advisor/deals',
              icon: Handshake,
              allowedRoles: ['advisor', 'city_admin', 'subcity_admin'],
            }]
          : []),
        // pr.web-portal §2.8: City Admin has oversight-only access to commissions;
        // §5.5, §5.6, §5.7: Verifications / Adjustments / Reconciliation are
        // City-Finance-only actions.
        { name: 'Commissions', href: '/admin/finance/commissions', icon: Banknote, allowedRoles: ['super_admin', 'city_finance', 'city_admin'] },
        { name: 'Pending Deals', href: '/admin/pending-deals', icon: Banknote, allowedRoles: ['super_admin', 'city_finance'] },
        { name: 'Verifications', href: '/admin/finance/verifications', icon: ShieldCheck, allowedRoles: ['super_admin', 'city_finance'] },
        { name: 'Adjustments', href: '/admin/finance/adjustments', icon: Scale, allowedRoles: ['super_admin', 'city_finance'] },
        { name: 'Reconciliation', href: '/admin/finance/reconciliation', icon: ScanLine, allowedRoles: ['super_admin', 'city_finance'] },
        { name: 'My Ledger', href: '/admin/finance/my-ledger', icon: CreditCard, allowedRoles: ['city_admin', 'subcity_admin'] },
        { name: 'Lease Contracts', href: '/admin/lease-contracts', icon: FileText, allowedRoles: ['city_admin', 'subcity_admin'] },
        { name: 'Payouts', href: '/admin/payouts', icon: CreditCard, allowedRoles: ['super_admin', 'city_finance'] },
        { name: 'Disputes', href: '/admin/disputes', icon: ShieldAlert, allowedRoles: ['subcity_admin', 'city_admin', 'super_admin'] },
        { name: 'Listing Reports', href: '/admin/listing-reports', icon: Flag, allowedRoles: ['subcity_admin', 'city_admin', 'super_admin'] },
      ],
    },
    {
      label: 'System',
      items: [
        { name: 'Commission Rules', href: '/admin/commission/rules', icon: GitBranch, allowedRoles: ['super_admin'] },
        { name: 'Commission Overrides', href: '/admin/commission/proposals', icon: Scale, allowedRoles: ['super_admin', 'city_admin'] },
        // pr.web-portal §5.6: City Finance owns the financial-reports catalog.
        { name: 'Reports', href: '/admin/reports', icon: BarChart3, allowedRoles: ['super_admin', 'city_admin', 'city_finance'] },
        // pr.web-portal §1.8: global audit-log explorer is Super Admin only.
        { name: 'Audit Logs', href: '/admin/audit', icon: FileText, allowedRoles: ['super_admin', 'city_admin'] },
        { name: 'Notifications', href: '/admin/notifications', icon: Bell, allowedRoles: ['super_admin', 'city_admin', 'city_finance', 'call_center_agent', 'advisor', 'subcity_admin'] },
        { name: 'System Config', href: '/admin/system-config', icon: Settings, allowedRoles: ['super_admin'] },
        { name: 'Settings', href: '/admin/settings', icon: Settings, allowedRoles: ['super_admin', 'city_admin', 'city_finance', 'call_center_agent', 'advisor', 'subcity_admin'] },
      ],
    },
  ];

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
          const visibleItems = section.items.filter((item) => item.allowedRoles.includes(role));
          if (visibleItems.length === 0) return null;

          return (
            <div key={section.label}>
              <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider px-3 mb-1.5">
                {section.label}
              </p>
              <div className="space-y-0.5">
                {visibleItems.map((item) => {
                  const isActive = item.href === '/admin'
                    ? pathname === '/admin'
                    : pathname === item.href || pathname.startsWith(`${item.href}/`);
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
