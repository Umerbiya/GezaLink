import {
  LayoutDashboard,
  Users,
  Map,
  Building2,
  Settings,
  Shield,
  UserCheck,
  FileText,
  Bell,
  Flag,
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
 * `route-rules.ts` is the coarse gate and the actions are the real one.
 *
 * v2 S1.1: only the surfaces v2 keeps are listed (`docs/nov_30/spec/removal-inventory.md` §2).
 * The operations, brokerage-workflow and finance entries are gone, and their routes answer 404
 * (`REMOVED_ADMIN_PREFIXES`). The test asserts no nav item points at one.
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

const MGMT = ['super_admin', 'city_admin', 'subcity_admin'];
const ALL_STAFF = ['super_admin', 'city_admin', 'city_finance', 'intake_agent', 'advisor', 'subcity_admin'];

export function buildNavSections(role: string): NavSection[] {
  return [
    {
      label: 'Overview',
      items: [
        { name: 'Dashboard', href: '/admin', icon: LayoutDashboard, allowedRoles: ALL_STAFF },
      ],
    },
    {
      label: 'Organization',
      items: [
        { name: 'Geography', href: '/admin/geography', icon: Map, allowedRoles: ['super_admin'] },
        // One entry, two labels: a SubCity Admin sees nothing on the shared staff screen
        // but the advisors of their own sub-city, so "Administrators" would name a list
        // they can't see.
        {
          name: role === 'subcity_admin' ? 'Advisors' : 'Administrators',
          href: '/admin/users/administrative',
          icon: role === 'subcity_admin' ? UserCheck : Shield,
          allowedRoles: MGMT,
        },
        { name: 'Tenants', href: '/admin/users/tenants', icon: Users, allowedRoles: ['super_admin', 'city_admin'] },
      ],
    },
    {
      label: 'Marketplace',
      items: [
        { name: 'Listings', href: '/admin/listings', icon: Building2, allowedRoles: MGMT },
        { name: 'Listing Reports', href: '/admin/listing-reports', icon: Flag, allowedRoles: MGMT },
      ],
    },
    {
      label: 'System',
      items: [
        { name: 'Audit Logs', href: '/admin/audit', icon: FileText, allowedRoles: ['super_admin', 'city_admin'] },
        { name: 'Notifications', href: '/admin/notifications', icon: Bell, allowedRoles: ALL_STAFF },
        { name: 'System Config', href: '/admin/system-config', icon: Settings, allowedRoles: ['super_admin'] },
        { name: 'Settings', href: '/admin/settings', icon: Settings, allowedRoles: ALL_STAFF },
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
