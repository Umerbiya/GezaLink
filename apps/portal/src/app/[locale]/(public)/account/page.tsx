import { MessageSquare, Heart, Search, ArrowRight } from 'lucide-react';
import { getTenantProfile } from '@Gezalink/api/public/tenant-account';
import { Link } from '@/i18n/navigation';

export default async function AccountOverviewPage() {
  const { data: profile } = await getTenantProfile();

  const cards = [
    { href: '/account/leads', icon: MessageSquare, title: 'My enquiries', body: 'Properties you’ve contacted an agent about.' },
    { href: '/favorites', icon: Heart, title: 'Saved Homes', body: 'Listings you’ve saved.' },
    { href: '/saved-searches', icon: Search, title: 'Saved Searches', body: 'Get back to your searches in one tap.' },
  ];

  return (
    <div>
      <h1 className="text-2xl font-bold tracking-tight">
        Welcome{profile?.full_name ? `, ${profile.full_name}` : ''}
      </h1>
      <p className="mt-1 text-sm text-muted-foreground">Manage your enquiries and saved items.</p>

      <div className="mt-6 grid gap-4 sm:grid-cols-3">
        {cards.map((c) => (
          <Link
            key={c.href}
            href={c.href}
            className="group rounded-xl border border-border p-5 transition-shadow hover:shadow-md"
          >
            <c.icon className="size-6 text-primary" />
            <h2 className="mt-3 flex items-center gap-1 text-sm font-semibold">
              {c.title}
              <ArrowRight className="size-4 opacity-0 transition-opacity group-hover:opacity-100" />
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">{c.body}</p>
          </Link>
        ))}
      </div>
    </div>
  );
}
