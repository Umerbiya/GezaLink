'use client';

import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import Link from 'next/link';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ChevronRight } from 'lucide-react';

type Transaction = {
  id: string;
  listing_id: string;
  closing_price: string;
  closed_at: Date;
  listing_source: string;
  executed_by_id: string;
  listing: {
    title: string;
    property_type: string;
    purpose: string;
    local_broker: {
      profile: {
        full_name: string;
      };
    } | null;
    owner: {
      full_name: string;
    };
  };
  executed_by: {
    full_name: string;
    role: string;
  };
};

export function TransactionList({ transactions }: { transactions: Transaction[] }) {
  if (transactions.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-12 text-center border rounded-lg bg-card text-muted-foreground">
        <p className="text-lg font-medium">No transactions found</p>
        <p className="text-sm">There are currently no closed transactions.</p>
      </div>
    );
  }

  return (
    <div className="rounded-md border bg-card">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Listing</TableHead>
            <TableHead>Closing Price</TableHead>
            <TableHead>Purpose</TableHead>
            <TableHead>Closed Date</TableHead>
            <TableHead>Executed By</TableHead>
            <TableHead className="text-right">Ledger</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {transactions.map((t) => (
            <TableRow key={t.id}>
              <TableCell className="font-medium max-w-[200px] truncate" title={t.listing.title}>
                {t.listing.title}
                <div className="text-xs text-muted-foreground font-normal mt-1 flex items-center gap-2">
                  <Badge variant="outline" className="text-[10px] capitalize">
                    {t.listing.property_type.replace('_', ' ')}
                  </Badge>
                  <span className="truncate">Owner: {t.listing.owner.full_name}</span>
                </div>
              </TableCell>
              <TableCell>
                ETB {Number(t.closing_price).toLocaleString()}
              </TableCell>
              <TableCell>
                <Badge variant={t.listing.purpose === 'sale' ? 'default' : 'secondary'} className="capitalize">
                  {t.listing.purpose}
                </Badge>
              </TableCell>
              <TableCell>
                {new Intl.DateTimeFormat('en-US', { month: 'short', day: '2-digit', year: 'numeric' }).format(new Date(t.closed_at))}
              </TableCell>
              <TableCell>
                {t.executed_by.full_name}
                <div className="text-xs text-muted-foreground capitalize mt-1">
                  {t.executed_by.role.replace('_', ' ')}
                </div>
              </TableCell>
              <TableCell className="text-right">
                <Link href={`/dashboard/transactions/${t.id}`}>
                  <Button variant="ghost" size="sm">
                    View Ledger <ChevronRight className="w-4 h-4 ml-1" />
                  </Button>
                </Link>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
