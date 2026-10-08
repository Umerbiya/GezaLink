import Link from 'next/link';
import type { ListingRequirementRow } from '@Gezalink/api/domain/oversight';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { REQUIREMENT_STATUS_LABEL } from '@/components/intake/intake-meta';

/**
 *
 * The offers on the listing are the card beneath this one (`ListingOffers`).
 */

const SHORTLIST_LABEL: Record<string, string> = {
  suggested: 'Suggested',
  interested: 'Interested',
  rejected: 'Rejected',
  unavailable: 'Marked unavailable',
};

const SOURCE_LABEL: Record<string, string> = {
  inquiry: 'Asked about it',
  advisor_match: 'Matched by an advisor',
  showing: 'Booked a showing',
  offer: 'Made an offer',
};

export function ListingRequirements({ rows }: { rows: ListingRequirementRow[] }) {
  return (
    <Card className="shadow-none">
      <CardHeader>
        <CardTitle className="text-base font-medium text-foreground">Requirements interested</CardTitle>
        <CardDescription>
          {rows.length === 0 ? 'No requirement has shortlisted this listing yet.' : `${rows.length} requirement${rows.length === 1 ? '' : 's'} with this listing shortlisted.`}
        </CardDescription>
      </CardHeader>
      {rows.length > 0 && (
        <CardContent className="space-y-2">
          {rows.map((r) => (
            <Link
              key={r.requirementId}
              href={`/admin/requirements/${r.requirementId}`}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-sm hover:bg-muted/40"
            >
              <div>
                <div className="font-medium text-foreground">{r.customerName ?? 'Unnamed customer'}</div>
                <div className="text-xs text-muted-foreground">
                  {SOURCE_LABEL[r.source] ?? r.source} · {r.advisorName ? `with ${r.advisorName}` : 'no advisor yet'}
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <Badge variant="outline">{SHORTLIST_LABEL[r.shortlistStatus] ?? r.shortlistStatus}</Badge>
                <Badge variant="secondary">{REQUIREMENT_STATUS_LABEL[r.status] ?? r.status}</Badge>
              </div>
            </Link>
          ))}
        </CardContent>
      )}
    </Card>
  );
}
