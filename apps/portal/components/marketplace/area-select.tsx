'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Check, ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

const ANY = '__any__';
/** Above this many areas a plain list is a long scroll; offer a search box instead. */
const SEARCHABLE_FROM = 12;

export interface Area {
  id: string;
  name: string;
}

/**
 * Sub-city picker. A `Select` for the handful Addis Ababa has today, a searchable `Command`
 * popover if the list ever outgrows `SEARCHABLE_FROM`. `id` ties the trigger to its `FieldLabel`.
 */
export function AreaSelect({
  areas,
  value,
  onChange,
  id,
}: {
  areas: Area[];
  value: string | undefined;
  onChange: (id: string | undefined) => void;
  id?: string;
}) {
  const t = useTranslations('listings.filters');
  const [open, setOpen] = useState(false);
  const current = areas.find((a) => a.id === value);

  if (areas.length > SEARCHABLE_FROM) {
    return (
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          render={
            <Button id={id} type="button" variant="outline" size="md" className="w-full justify-between font-normal" />
          }
        >
          <span className="truncate">{current?.name ?? t('anySubCity')}</span>
          <ChevronDown className="text-muted-foreground" aria-hidden />
        </PopoverTrigger>
        <PopoverContent align="start" className="w-(--anchor-width) min-w-64 p-0">
          <Command>
            <CommandInput placeholder={t('searchAreas')} aria-label={t('searchAreas')} />
            <CommandList>
              <CommandEmpty>{t('noAreas')}</CommandEmpty>
              <CommandGroup>
                <CommandItem
                  value={t('anySubCity')}
                  onSelect={() => {
                    onChange(undefined);
                    setOpen(false);
                  }}
                >
                  {t('anySubCity')}
                  {!value && <Check className="ml-auto" aria-hidden />}
                </CommandItem>
                {areas.map((a) => (
                  <CommandItem
                    key={a.id}
                    value={a.name}
                    onSelect={() => {
                      onChange(a.id);
                      setOpen(false);
                    }}
                  >
                    {a.name}
                    {a.id === value && <Check className="ml-auto" aria-hidden />}
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    );
  }

  const items = [{ value: ANY, label: t('anySubCity') }, ...areas.map((a) => ({ value: a.id, label: a.name }))];
  return (
    <Select items={items} value={value ?? ANY} onValueChange={(v) => onChange(v === ANY || v == null ? undefined : v)}>
      <SelectTrigger id={id} size="md" className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false}>
        {items.map((i) => (
          <SelectItem key={i.value} value={i.value}>
            {i.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
