'use client';

import React from 'react';
import type { CallCenterSubCity } from '@Gezalink/api';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuCheckboxItem,
} from '@/components/ui/dropdown-menu';
import { MapPin, Building2, X, ChevronDown } from 'lucide-react';

/**
 * Sub-city + property-type narrowing, shared by both intake queues (Phase 6 —
 * first audit C5.3; Sep-22 audit §D.3 "Multi-Subcity & Priority Filtering").
 *
 * These are the two axes a shift is actually divided along — "I'm taking Bole
 * today", "somebody else is on commercial" — and neither was expressible, so an
 * agent covering three cities read one undifferentiated list and picked by eye.
 * Multi-select on purpose: an agent covering two sub-cities is the normal case,
 * and forcing them to choose one at a time is the same problem in a smaller box.
 *
 * Selecting nothing means NO narrowing, not "match nothing" — both server clauses
 * treat an empty array that way, so clearing a filter can never silently empty a
 * queue.
 */

export const PROPERTY_TYPE_OPTIONS = [
  { value: 'house', label: 'House' },
  { value: 'apartment', label: 'Apartment' },
  { value: 'condo', label: 'Condo' },
  { value: 'commercial', label: 'Commercial' },
  { value: 'land', label: 'Land' },
] as const;

export type PropertyTypeValue = (typeof PROPERTY_TYPE_OPTIONS)[number]['value'];

export interface QueueScope {
  subCityIds: string[];
  propertyTypes: PropertyTypeValue[];
}

export const EMPTY_SCOPE: QueueScope = { subCityIds: [], propertyTypes: [] };

export function isScoped(scope: QueueScope): boolean {
  return scope.subCityIds.length > 0 || scope.propertyTypes.length > 0;
}

function toggle<T>(list: T[], value: T): T[] {
  return list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
}

export function QueueScopeFilter({
  subCities,
  scope,
  onChange,
  disabled,
}: {
  subCities: CallCenterSubCity[];
  scope: QueueScope;
  onChange: (next: QueueScope) => void;
  disabled?: boolean;
}) {
  const subCityLabel =
    scope.subCityIds.length === 0
      ? 'All sub-cities'
      : scope.subCityIds.length === 1
        ? subCities.find((s) => s.id === scope.subCityIds[0])?.name ?? '1 sub-city'
        : `${scope.subCityIds.length} sub-cities`;

  const typeLabel =
    scope.propertyTypes.length === 0
      ? 'All property types'
      : scope.propertyTypes.length === 1
        ? PROPERTY_TYPE_OPTIONS.find((t) => t.value === scope.propertyTypes[0])?.label ?? '1 type'
        : `${scope.propertyTypes.length} types`;

  return (
    <div className="flex flex-wrap items-center gap-2">
      {/* An agent assigned to no city sees no sub-cities; offering an empty menu
          would read as "there are none", so the control simply isn't there. */}
      {subCities.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="outline" size="sm" disabled={disabled} className="gap-1.5" />}>
            <MapPin className="h-3.5 w-3.5" /> {subCityLabel} <ChevronDown className="h-3.5 w-3.5 opacity-60" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="max-h-80 w-56 overflow-y-auto">
            <DropdownMenuLabel>Sub-city</DropdownMenuLabel>
            <DropdownMenuSeparator />
            {subCities.map((s) => (
              <DropdownMenuCheckboxItem
                key={s.id}
                checked={scope.subCityIds.includes(s.id)}
                onCheckedChange={() => onChange({ ...scope, subCityIds: toggle(scope.subCityIds, s.id) })}
              >
                <span className="truncate">{s.name}</span>
                <span className="ml-auto pl-2 text-xs text-muted-foreground">{s.city}</span>
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}

      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="outline" size="sm" disabled={disabled} className="gap-1.5" />}>
          <Building2 className="h-3.5 w-3.5" /> {typeLabel} <ChevronDown className="h-3.5 w-3.5 opacity-60" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-48">
          <DropdownMenuLabel>Property type</DropdownMenuLabel>
          <DropdownMenuSeparator />
          {PROPERTY_TYPE_OPTIONS.map((t) => (
            <DropdownMenuCheckboxItem
              key={t.value}
              checked={scope.propertyTypes.includes(t.value)}
              onCheckedChange={() => onChange({ ...scope, propertyTypes: toggle(scope.propertyTypes, t.value) })}
            >
              {t.label}
            </DropdownMenuCheckboxItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>

      {isScoped(scope) && (
        <Button variant="ghost" size="sm" disabled={disabled} onClick={() => onChange(EMPTY_SCOPE)} className="text-muted-foreground">
          <X className="h-3.5 w-3.5" /> Clear scope
        </Button>
      )}
    </div>
  );
}
