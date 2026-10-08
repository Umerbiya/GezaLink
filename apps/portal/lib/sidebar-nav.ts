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
  History,
  ClipboardList,
  Handshake,
  Inbox,
  Target,
  CalendarClock,
  ListChecks,
  type LucideIcon,
} from 'lucide-react';

/**
 * The admin sidebar's contents, as data (stage-3.md Phase 3.1).
 *
 * Lives outside `Sidebar.tsx` so `sidebar-nav.test.ts` can assert two things the
 * component cannot check about itself: that no role is shown the same href twice
 * under different names, and that every link a role is shown is a route the
 * ROUTE_RULES table actually admits that role to.
 *
 * This is navigation, not authorization. Hiding an item never protects a route —
 * `route-rules.ts` is the coarse gate and the Stage 2 actions are the real one.
 *
 * One href may appear in two sections (e.g. `/admin/requirements` is "My
 * Requirements" for an advisor and "Requirements" for management). That is fine
 * because the role sets are disjoint, so no one is ever shown both; the test
 * checks it per role rather than across the whole table.
 */

export interface NavItem {
  name: string;
  href: string;
  icon: LucideIcon;
  allowedRoles: string[];
}

export interface NavSection {
  label: string;
  items: NavItem[];
}

// Management: the roles that oversee the marketplace rather than work a queue.
const MGMT = ['super_admin', 'city_admin', 'subcity_admin'];

export function buildNavSections(role: string): NavSection[] {
  return [
    {
      label: 'Overview',
      items: [
        // `advisor` and `intake_agent` are absent on purpose — each lands on their
        // own dashboard (the Advisor and Intake sections below), which carries
        // agent-scoped data this org-wide page never did.
        { name: 'Dashboard', href: '/admin', icon: LayoutDashboard, allowedRoles: ['super_admin', 'city_admin', 'subcity_admin', 'city_finance'] },
      ],
    },
    {
      // The intake loop: receive → identify → qualify → assign. The inbox itself
      // is the dashboard; there is no separate queue entry per channel any more.
      label: 'Intake',
      items: [
        { name: 'Dashboard', href: '/admin/intake', icon: Inbox, allowedRoles: ['intake_agent', 'super_admin'] },
        { name: 'Customers', href: '/admin/customers', icon: UserSearch, allowedRoles: ['intake_agent'] },
        { name: 'Follow-ups', href: '/admin/follow-ups', icon: PhoneCall, allowedRoles: ['intake_agent'] },
        { name: 'Activity', href: '/admin/activity', icon: History, allowedRoles: ['intake_agent'] },
        { name: 'Lister Verification', href: '/admin/lister-verification', icon: ClipboardList, allowedRoles: ['intake_agent', 'super_admin'] },
        // Team-level working hours / SLA minutes. Super admin only (route rule).
        { name: 'Intake Settings', href: '/admin/intake/settings', icon: Settings, allowedRoles: ['super_admin'] },
        // An agent's own self-scoped numbers; the team comparison is under Reports.
        { name: 'My Performance', href: '/admin/reports/intake', icon: BarChart3, allowedRoles: ['intake_agent'] },
      ],
    },
    {
      label: 'Advisor',
      items: [
        { name: 'Dashboard', href: '/admin/advisor', icon: LayoutDashboard, allowedRoles: ['advisor'] },
        { name: 'My Requirements', href: '/admin/requirements', icon: Target, allowedRoles: ['advisor'] },
        { name: 'Customers', href: '/admin/customers', icon: UserSearch, allowedRoles: ['advisor'] },
        { name: 'Offers', href: '/admin/offers', icon: Tag, allowedRoles: ['advisor'] },
        { name: 'Showings', href: '/admin/showings', icon: CalendarDays, allowedRoles: ['advisor'] },
        // Availability *is* the calendar (blocks), the same model field reps use.
        { name: 'My Calendar', href: '/admin/schedule', icon: CalendarClock, allowedRoles: ['advisor'] },
        { name: 'Follow-ups', href: '/admin/follow-ups', icon: PhoneCall, allowedRoles: ['advisor'] },
        { name: 'Activity', href: '/admin/activity', icon: History, allowedRoles: ['advisor'] },
        // Read-only and re-scoped to the advisor's fulfilled / closing deals.
        { name: 'Deals', href: '/admin/advisor/deals', icon: Handshake, allowedRoles: ['advisor'] },
        { name: 'Performance', href: '/admin/advisor/reports', icon: BarChart3, allowedRoles: ['advisor'] },
      ],
    },
    {
      label: 'Organization',
      items: [
        { name: 'Geography', href: '/admin/geography', icon: Map, allowedRoles: ['super_admin'] },
        // One entry, two labels: advisor management lives on the shared staff
        // screen, and a SubCity Admin sees nothing there but advisors in their own
        // sub-city — so calling it "Administrators" for them would name a list
        // they can't see.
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
      // Oversight for the roles that manage the marketplace. Showings and Schedule
      // are explicit for super_admin: the route admitted them but no link existed.
      label: 'Marketplace',
      items: [
        { name: 'Requirements', href: '/admin/requirements', icon: Target, allowedRoles: MGMT },
        { name: 'Customers', href: '/admin/customers', icon: UserSearch, allowedRoles: MGMT },
        { name: 'Offers', href: '/admin/offers', icon: Tag, allowedRoles: MGMT },
        { name: 'Showings', href: '/admin/showings', icon: CalendarDays, allowedRoles: MGMT },
        // Field calendar — SubCity Admins manage their own; City Admins oversee.
        { name: 'Schedule', href: '/admin/schedule', icon: CalendarClock, allowedRoles: MGMT },
        { name: 'Activity', href: '/admin/activity', icon: History, allowedRoles: MGMT },
        { name: 'Listings', href: '/admin/listings', icon: Building2, allowedRoles: MGMT },
        { name: 'Brokers', href: '/admin/brokers', icon: Shield, allowedRoles: MGMT },
        { name: 'Transactions', href: '/admin/transactions', icon: CreditCard, allowedRoles: [...MGMT, 'city_finance'] },
        { name: 'Agreement Codes', href: '/admin/agreement-codes', icon: ListChecks, allowedRoles: ['super_admin', 'city_admin'] },
        { name: 'Disputes', href: '/admin/disputes', icon: ShieldAlert, allowedRoles: ['super_admin', 'city_admin'] },
        { name: 'Listing Reports', href: '/admin/listing-reports', icon: Flag, allowedRoles: MGMT },
      ],
    },
    {
      // Unchanged in scope by the workflow rewrite; split out of Marketplace so the
      // two read as the separate jobs they are.
      label: 'Finance',
      items: [
        { name: 'Commissions', href: '/admin/finance/commissions', icon: Banknote, allowedRoles: ['super_admin', 'city_finance', 'city_admin'] },
        { name: 'Pending Deals', href: '/admin/pending-deals', icon: Banknote, allowedRoles: ['super_admin', 'city_finance'] },
        { name: 'Verifications', href: '/admin/finance/verifications', icon: ShieldCheck, allowedRoles: ['super_admin', 'city_finance'] },
        { name: 'Adjustments', href: '/admin/finance/adjustments', icon: Scale, allowedRoles: ['super_admin', 'city_finance'] },
        { name: 'Reconciliation', href: '/admin/finance/reconciliation', icon: ScanLine, allowedRoles: ['super_admin', 'city_finance'] },
        { name: 'My Ledger', href: '/admin/finance/my-ledger', icon: CreditCard, allowedRoles: ['city_admin', 'subcity_admin'] },
        { name: 'Lease Contracts', href: '/admin/lease-contracts', icon: FileText, allowedRoles: ['super_admin', 'city_admin', 'subcity_admin'] },
        { name: 'Payouts', href: '/admin/payouts', icon: CreditCard, allowedRoles: ['super_admin', 'city_finance'] },
      ],
    },
    {
      label: 'System',
      items: [
        { name: 'Commission Rules', href: '/admin/commission/rules', icon: GitBranch, allowedRoles: ['super_admin'] },
        { name: 'Commission Overrides', href: '/admin/commission/proposals', icon: Scale, allowedRoles: ['super_admin', 'city_admin'] },
        { name: 'Reports', href: '/admin/reports', icon: BarChart3, allowedRoles: ['super_admin', 'city_admin', 'city_finance'] },
        { name: 'Requirement Funnel', href: '/admin/reports/requirements', icon: BarChart3, allowedRoles: ['super_admin', 'city_admin'] },
        { name: 'Intake Performance', href: '/admin/reports/intake', icon: BarChart3, allowedRoles: ['super_admin', 'city_admin'] },
        { name: 'Audit Logs', href: '/admin/audit', icon: FileText, allowedRoles: ['super_admin', 'city_admin'] },
        { name: 'Notifications', href: '/admin/notifications', icon: Bell, allowedRoles: ['super_admin', 'city_admin', 'city_finance', 'intake_agent', 'advisor', 'subcity_admin'] },
        { name: 'System Config', href: '/admin/system-config', icon: Settings, allowedRoles: ['super_admin'] },
        { name: 'Settings', href: '/admin/settings', icon: Settings, allowedRoles: ['super_admin', 'city_admin', 'city_finance', 'intake_agent', 'advisor', 'subcity_admin'] },
      ],
    },
  ];
}

/** The items `role` is shown, section by section, empty sections dropped. */
export function visibleNavSections(role: string): NavSection[] {
  return buildNavSections(role)
    .map((section) => ({ ...section, items: section.items.filter((item) => item.allowedRoles.includes(role)) }))
    .filter((section) => section.items.length > 0);
}
