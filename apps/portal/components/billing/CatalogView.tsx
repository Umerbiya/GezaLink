'use client';

import React, { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Check, Loader2, Pencil, X } from 'lucide-react';
import type { CatalogAdmin, CatalogAdminProduct } from '@Gezalink/api/modules/billing';
import { setPriceAction, setProductActiveAction } from '@Gezalink/api/modules/billing/actions';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { BILLING_ERRORS, billingErrorText, buildMatrix, catalogSummary, isAmountInput, percentText, priceText, versionState } from '@/lib/billing';
import { cn } from '@/lib/utils';

const STATE_CLASS = {
  'in force': 'border-transparent bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  scheduled: 'border-transparent bg-amber-500/10 text-amber-700 dark:text-amber-300',
  replaced: 'border-transparent bg-muted text-muted-foreground',
} as const;

const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

function PriceCell({ product, canEdit }: { product: CatalogAdminProduct; canEdit: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);

  const price = product.current?.amount ?? null;
  const canSwitch = canEdit && !pending && (product.is_active || price !== null);

  const save = () => {
    if (!isAmountInput(value)) {
      setError(BILLING_ERRORS.invalid_amount ?? 'Enter a valid amount.');
      return;
    }
    setError(null);
    startTransition(async () => {
      const res = await setPriceAction({ productId: product.product_id, amount: value.trim() });
      if (res.error) {
        setError(billingErrorText(res.error));
        return;
      }
      setEditing(false);
      setValue('');
      router.refresh();
    });
  };

  const toggle = (active: boolean) => {
    setError(null);
    startTransition(async () => {
      const res = await setProductActiveAction({ productId: product.product_id, active });
      if (res.error) setError(billingErrorText(res.error));
      else router.refresh();
    });
  };

  return (
    <div className="flex min-w-36 flex-col gap-1.5" data-product={product.code}>
      {editing ? (
        <div className="flex items-center gap-1">
          <Input
            autoFocus
            inputMode="decimal"
            aria-label={`New price for ${product.name_en}`}
            placeholder={price ?? '0.00'}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') save();
              if (e.key === 'Escape') setEditing(false);
            }}
            className="h-8 w-28"
            disabled={pending}
          />
          <Button type="button" size="icon-sm" variant="default" aria-label="Save price" onClick={save} disabled={pending}>
            {pending ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
          </Button>
          <Button type="button" size="icon-sm" variant="ghost" aria-label="Cancel" onClick={() => { setEditing(false); setError(null); }} disabled={pending}>
            <X className="size-3.5" />
          </Button>
        </div>
      ) : (
        <div className="flex items-center gap-1.5">
          {price === null ? (
            <Badge variant="muted">TBD</Badge>
          ) : (
            <span className="text-sm font-semibold tabular-nums text-foreground">{priceText(price)}</span>
          )}
          {canEdit ? (
            <Button type="button" size="icon-sm" variant="ghost" aria-label={`Set a new price for ${product.name_en}`} onClick={() => { setEditing(true); setError(null); }}>
              <Pencil className="size-3.5" />
            </Button>
          ) : null}
        </div>
      )}

      {product.scheduled ? (
        <span className="text-xs text-amber-700 dark:text-amber-300">
          {priceText(product.scheduled.amount)} from {day(product.scheduled.effective_from)}
        </span>
      ) : null}

      <label className={cn('flex items-center gap-2 text-xs', canSwitch ? 'cursor-pointer text-foreground' : 'text-muted-foreground')}>
        <Switch
          checked={product.is_active}
          disabled={!canSwitch}
          onCheckedChange={toggle}
          aria-label={`${product.name_en}: on sale`}
          title={price === null && !product.is_active ? 'Set a price before putting this on sale' : undefined}
        />
        {product.is_active ? 'On sale' : 'Off'}
      </label>

      {error ? (
        <p role="alert" className="max-w-52 text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function CatalogView({ catalog, canEdit }: { catalog: CatalogAdmin; canEdit: boolean }) {
  const sections = buildMatrix(catalog.products);
  const summary = catalogSummary(catalog.products);
  const history = catalog.products
    .flatMap((p) => p.versions.map((v) => ({ product: p, version: v })))
    .sort((a, b) => Date.parse(b.version.effective_from) - Date.parse(a.version.effective_from));

  return (
    <div className="space-y-6">
      <Card>
        <CardContent className="space-y-1 pt-4 text-sm text-muted-foreground">
          <p>
            Prices are in <span className="font-medium text-foreground">ETB and include VAT</span> (currently{' '}
            <span className="font-medium text-foreground">{percentText(catalog.vat_rate)}</span>, set under System Config).
          </p>
          <p>
            A new price is a new version that starts now. Orders already placed keep the price they were bought at, and a product cannot go on sale
            until it has a price.
          </p>
          <p>
            <span className="font-medium text-foreground">{summary.unpriced}</span> of {summary.total} products have no price yet;{' '}
            <span className="font-medium text-foreground">{summary.onSale}</span> are on sale.
            {canEdit ? '' : ' You can read the catalog but only an administrator can change it.'}
          </p>
        </CardContent>
      </Card>

      {sections.map((section) => (
        <Card key={section.key}>
          <CardHeader>
            <CardTitle>{section.title}</CardTitle>
            <p className="text-sm text-muted-foreground">{section.hint}</p>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-48">&nbsp;</TableHead>
                  {section.columns.map((c) => (
                    <TableHead key={c.key}>{c.label}</TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {section.rows.map((row) => (
                  <TableRow key={row.key}>
                    <TableCell className="font-medium">{row.label}</TableCell>
                    {row.cells.map((cell, i) => (
                      <TableCell key={section.columns[i]!.key} className="align-top">
                        {cell ? <PriceCell product={cell} canEdit={canEdit} /> : <span className="text-muted-foreground">–</span>}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      ))}

      <Card>
        <CardHeader>
          <CardTitle>Price history</CardTitle>
          <p className="text-sm text-muted-foreground">Every price ever set, newest first. Nothing here can be edited or removed.</p>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          {history.length === 0 ? (
            <p className="text-sm text-muted-foreground">No price has been set yet.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Product</TableHead>
                  <TableHead>Price (ETB)</TableHead>
                  <TableHead>Starts</TableHead>
                  <TableHead>State</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {history.map(({ product, version }) => {
                  const state = versionState(product, version.price_id);
                  return (
                    <TableRow key={version.price_id}>
                      <TableCell>{product.name_en}</TableCell>
                      <TableCell className="tabular-nums">{priceText(version.amount)}</TableCell>
                      <TableCell>{day(version.effective_from)}</TableCell>
                      <TableCell>
                        <Badge variant="outline" className={STATE_CLASS[state]}>
                          {state}
                        </Badge>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
