'use client';

import React from 'react';
import { useRouter } from 'next/navigation';
import {
  Select, SelectContent, SelectItem,
  SelectTrigger, SelectValue,
} from '@/components/ui/select';

interface TransactionSubCityFilterProps {
  subCities: { id: string; name: string; city: { name: string } }[];
  current?: string;
}

export function TransactionSubCityFilter({ subCities, current }: TransactionSubCityFilterProps) {
  const router = useRouter();

  const onChange = (v: string | null) => {
    const params = new URLSearchParams(window.location.search);
    if (v && v !== '__all__') params.set('sub_city_id', v);
    else params.delete('sub_city_id');
    router.push(`/dashboard/transactions?${params.toString()}`);
  };

  return (
    <Select value={current || '__all__'} onValueChange={onChange}>
      <SelectTrigger className="w-56 bg-card border-border text-foreground">
        <SelectValue placeholder="All Sub-Cities" />
      </SelectTrigger>
      <SelectContent className="bg-card border-border text-foreground">
        <SelectItem value="__all__" className="focus:bg-muted">All Sub-Cities</SelectItem>
        {subCities.map((sc) => (
          <SelectItem key={sc.id} value={sc.id} className="focus:bg-muted">
            {sc.city.name} → {sc.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
