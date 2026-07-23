import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getMyProfile } from '@Gezalink/api';
import {
  Card, CardContent, CardHeader, CardTitle, CardDescription,
} from '@/components/ui/card';
import {
  User, Landmark, SlidersHorizontal, Percent, CreditCard, ChevronRight,
} from 'lucide-react';

export const metadata = {
  title: 'Settings | Gezalink Portal',
};

/**
 * Settings hub — role-aware entry point (Settings §).
 *
 * Every portal role lands here. It surfaces (a) the Account section common to
 * everyone, and (b) the *operational* settings relevant to the caller's role:
 * a SubCity Admin's lead-routing + payout bank details, a Super Admin's platform
 * financial config / commission / payment accounts, etc. Operational settings
 * keep living in their own RBAC-protected routes — this hub just routes each
 * role to the ones they own instead of dead-ending non-subcity roles.
 */
type HubEntry = {
  title: string;
  description: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  roles: string[] | 'all';
};

const HUB_ENTRIES: HubEntry[] = [
  {
    title: 'Account',
    description: 'Your name, contact phone, notification preferences, and password.',
    href: '/dashboard/settings/account',
    icon: User,
    roles: 'all',
  },
  {
    title: 'Lead Routing & Payout',
    description: 'The phone tenant leads route to, and your payout bank details (account name & number).',
    href: '/dashboard/settings/profile',
    icon: Landmark,
    roles: ['subcity_admin'],
  },
  {
    title: 'Platform & Financial Config',
    description: 'Company commission %, anti-leakage threshold, and the per-subcity boost cap.',
    href: '/dashboard/system-config',
    icon: SlidersHorizontal,
    roles: ['super_admin'],
  },
  {
    title: 'Commission Settings',
    description: 'Commission split percentages and source-based rules.',
    href: '/dashboard/commission',
    icon: Percent,
    roles: ['super_admin'],
  },
  {
    title: 'Payment Accounts',
    description: 'Company payout accounts (bank & wallet) used for settlements.',
    href: '/dashboard/system-config/payment-accounts',
    icon: CreditCard,
    roles: ['super_admin'],
  },
];

export default async function SettingsHubPage() {
  const { data: actor } = await getMyProfile();
  if (!actor) redirect('/auth/login');

  const entries = HUB_ENTRIES.filter(
    (e) => e.roles === 'all' || e.roles.includes(actor.role),
  );

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 max-w-3xl">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">Settings</h1>
        <p className="text-sm text-muted-foreground">
          Manage your account and the settings for your role.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {entries.map((entry) => {
          const Icon = entry.icon;
          return (
            <Link key={entry.href} href={entry.href} className="group">
              <Card className="h-full bg-card border-border shadow-none transition-colors group-hover:border-indigo-500/40">
                <CardHeader>
                  <CardTitle className="text-base text-foreground flex items-center gap-2">
                    <Icon className="h-4 w-4 text-indigo-400" />
                    {entry.title}
                    <ChevronRight className="h-4 w-4 text-muted-foreground/50 ml-auto transition-transform group-hover:translate-x-0.5" />
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <CardDescription className="text-muted-foreground">
                    {entry.description}
                  </CardDescription>
                </CardContent>
              </Card>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
