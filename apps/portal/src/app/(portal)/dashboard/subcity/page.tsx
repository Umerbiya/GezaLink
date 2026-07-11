import { getFieldContext } from '@Gezalink/api';
import { Building2, CalendarDays, FileCheck2, FileText, Handshake } from 'lucide-react';
import Link from 'next/link';

import { Card } from '@/components/ui/card';

export const metadata = { title: 'Field Operations | Gezalink Portal' };

const TILES = [
  { href: '/dashboard/subcity/applications', title: 'Broker Applications', desc: 'Review & approve applicants', icon: FileText },
  { href: '/dashboard/subcity/listings/review', title: 'Listing Review', desc: 'Approve or reject listings', icon: FileCheck2 },
  { href: '/dashboard/subcity/listings', title: 'Sub-city Listings', desc: 'Browse & quick-share properties', icon: Building2 },
  { href: '/dashboard/subcity/schedule', title: 'Showing Schedule', desc: 'Manage your calendar & showings', icon: CalendarDays },
  { href: '/dashboard/subcity/deals/close', title: 'Close a Deal', desc: 'Submit a deal closure', icon: Handshake },
];

export default async function SubcityFieldHome() {
  const { data: ctx } = await getFieldContext();

  return (
    <div className="mx-auto max-w-2xl space-y-5 pb-8">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-foreground">Field Operations</h1>
        <p className="text-sm text-muted-foreground">
          {ctx?.full_name}
          {ctx?.subcity_name ? ` · ${ctx.subcity_name} SubCity` : ''}
        </p>
      </div>

      {ctx?.blocked_from_showings ? (
        <Card className="border-amber-500/30 bg-amber-500/5 p-3">
          <p className="text-sm text-amber-600">
            You are currently restricted from new showing assignments by City Admin. Existing showings are unaffected.
          </p>
        </Card>
      ) : null}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {TILES.map((t) => (
          <Link key={t.href} href={t.href}>
            <Card className="flex items-start gap-3 p-4 transition-colors hover:bg-muted/50">
              <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <t.icon className="h-5 w-5" />
              </div>
              <div>
                <p className="font-semibold text-foreground">{t.title}</p>
                <p className="text-sm text-muted-foreground">{t.desc}</p>
              </div>
            </Card>
          </Link>
        ))}
      </div>
    </div>
  );
}
