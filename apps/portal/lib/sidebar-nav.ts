import {
  LayoutDashboard,
  Users,
  Map,
  Building2,
  Settings,
  Shield,
  FileText,
  Bell,
  Flag,
  ClipboardCheck,
  FileCheck2,
  Tags,
  Layers,
  Landmark,
  CreditCard,
  ReceiptText,
  FileSpreadsheet,
  ShoppingCart,
  type LucideIcon,
} from 'lucide-react';
import { parseRole } from '@Gezalink/core-sdk/roles';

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
 * S1.6: the roles are the v2 ones (admin, moderator, finance); `visibleNavSections` maps the session's role first.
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

const MODERATION = ['admin', 'moderator'];
const ADMIN = ['admin'];
/** Admin and moderator work the users page; finance reads it (route table §4). */
const USERS = ['admin', 'moderator', 'finance'];
const ALL_STAFF = ['admin', 'moderator', 'finance'];
/** Admin edits the catalog, the plans and the bank accounts; Finance reads them (route table §4). */
const MONEY = ['admin', 'finance'];

export function buildNavSections(): NavSection[] {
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
        { name: 'Geography', href: '/admin/geography', icon: Map, allowedRoles: ADMIN },
        { name: 'Administrators', href: '/admin/users/administrative', icon: Shield, allowedRoles: USERS },
        { name: 'Tenants', href: '/admin/users/tenants', icon: Users, allowedRoles: USERS },
      ],
    },
    {
      label: 'Marketplace',
      items: [
        { name: 'Moderation', href: '/admin/moderation/listings', icon: ClipboardCheck, allowedRoles: MODERATION },
        { name: 'Verifications', href: '/admin/verifications', icon: FileCheck2, allowedRoles: MODERATION },
        { name: 'Reports', href: '/admin/moderation/reports', icon: Flag, allowedRoles: MODERATION },
        { name: 'All listings', href: '/admin/listings', icon: Building2, allowedRoles: MODERATION },
      ],
    },
    {
      label: 'Billing',
      items: [
        { name: 'Payments', href: '/admin/payments', icon: CreditCard, allowedRoles: MONEY },
        { name: 'Orders', href: '/admin/orders', icon: ShoppingCart, allowedRoles: MONEY },
        { name: 'Invoices', href: '/admin/invoices', icon: ReceiptText, allowedRoles: MONEY },
        { name: 'Revenue', href: '/admin/revenue', icon: FileSpreadsheet, allowedRoles: MONEY },
        { name: 'Catalog', href: '/admin/catalog', icon: Tags, allowedRoles: MONEY },
        { name: 'Plans', href: '/admin/plans', icon: Layers, allowedRoles: MONEY },
        { name: 'Bank accounts', href: '/admin/bank-accounts', icon: Landmark, allowedRoles: MONEY },
      ],
    },
    {
      label: 'System',
      items: [
        { name: 'Audit Logs', href: '/admin/audit', icon: FileText, allowedRoles: ADMIN },
        { name: 'Notifications', href: '/admin/notifications', icon: Bell, allowedRoles: ALL_STAFF },
        { name: 'System Config', href: '/admin/system-config', icon: Settings, allowedRoles: ADMIN },
        { name: 'Settings', href: '/admin/settings', icon: Settings, allowedRoles: ADMIN },
      ],
    },
  ];
}

/**
 * The items `role` is shown, section by section, empty sections dropped. `role` is whatever the session
 * carries; anything that is not exactly a v2 role (a v1 value from a pre-migration session) sees nothing.
 */
export function visibleNavSections(role: string): NavSection[] {
  const v2 = parseRole(role);
  return buildNavSections()
    .map((section) => ({ ...section, items: section.items.filter((item) => v2 !== null && item.allowedRoles.includes(v2)) }))
    .filter((section) => section.items.length > 0);
}
