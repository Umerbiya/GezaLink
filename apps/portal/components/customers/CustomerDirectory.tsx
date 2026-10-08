'use client';

import { useState, useTransition } from 'react';
import Link from 'next/link';
import { searchCustomers } from '@Gezalink/api/actions/customers';
import type { CustomerSearchResult } from '@Gezalink/api/domain/customers';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { describeError, describeInterpretation } from '@/components/intake/intake-meta';
import { Loader2, Search } from 'lucide-react';
import { CUSTOMER_STATUS_LABEL } from './customer-meta';

/**
 * `/admin/customers`: find a customer by phone, email, Telegram or name. A
 * search box, not a table — the scoped, masked read is `searchCustomers`, and
 * there is deliberately no "list everyone" (a directory of every customer's
 * number is the thing the masking exists to prevent).
 */
export function CustomerDirectory() {
  const [query, setQuery] = useState('');
  const [result, setResult] = useState<CustomerSearchResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const run = () => {
    setError(null);
    start(async () => {
      const res = await searchCustomers(query);
      if (res.error || !res.data) { setError(describeError(res.error)); setResult(null); return; }
      setResult(res.data);
    });
  };

  const note = result ? describeInterpretation(result.interpreted) : null;

  return (
    <div className="space-y-4">
      <form className="flex max-w-xl gap-2" onSubmit={(e) => { e.preventDefault(); run(); }}>
        <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Phone, email, Telegram handle or name" className="bg-card border-border" autoFocus />
        <Button type="submit" disabled={pending || query.trim().length < 2}>
          {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />} Search
        </Button>
      </form>
      {error && <p className="text-sm text-destructive">{error}</p>}
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
      {result && result.hits.length === 0 && <p className="text-sm text-muted-foreground">No customer found. If this is a new person, create them from an inquiry.</p>}
      <div className="grid gap-2">
        {result?.hits.map((h) => (
          <Link key={h.id} href={`/admin/customers/${h.id}`}>
            <Card className="shadow-none transition-colors hover:bg-muted/40">
              <CardContent className="flex flex-wrap items-center justify-between gap-2 p-3">
                <div className="min-w-0">
                  <p className="font-medium text-foreground">{h.full_name ?? 'Unnamed customer'}</p>
                  <p className="text-sm text-muted-foreground">{h.contacts.map((c) => c.masked).join(' · ') || 'No contacts'}</p>
                </div>
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <span>{h.live_requirement_count} live / {h.requirement_count} requirements</span>
                  {h.status !== 'active' && <Badge variant="secondary">{CUSTOMER_STATUS_LABEL[h.status] ?? h.status}</Badge>}
                </div>
              </CardContent>
            </Card>
          </Link>
        ))}
      </div>
      {result?.truncated && <p className="text-xs text-muted-foreground">More matches exist — refine the search.</p>}
    </div>
  );
}
