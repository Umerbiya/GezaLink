'use client';

import React, { useState, useTransition } from 'react';
import Link from 'next/link';
import { createCity, updateCity, deleteCity, setCityActive, type PortalRole } from '@Gezalink/api';
import { formatETB } from '@Gezalink/core-sdk';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import { Plus, Edit2, Trash2, MapPin, Loader2, ChevronRight, Power } from 'lucide-react';

interface CityItem {
  id: string;
  name: string;
  country: string;
  timezone: string;
  is_active: boolean;
  /** Smart search: the Amharic name and other spellings it is searched by. */
  name_am?: string | null;
  aliases?: string[];
  _count: { sub_cities: number };
}

const DEFAULT_COUNTRY = 'Ethiopia';
const DEFAULT_TZ = 'Africa/Addis_Ababa';

export function CityManager({ initialCities, actorRole }: { initialCities: CityItem[]; actorRole: PortalRole }) {
  const [cities, setCities] = useState(initialCities);

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [currentCity, setCurrentCity] = useState<CityItem | null>(null);
  const [form, setForm] = useState({ name: '', country: DEFAULT_COUNTRY, timezone: DEFAULT_TZ, name_am: '', aliases: '' });

  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [cityToDelete, setCityToDelete] = useState<CityItem | null>(null);

  const [loading, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const canEdit = actorRole === 'admin';

  const openCreate = () => {
    setCurrentCity(null);
    setForm({ name: '', country: DEFAULT_COUNTRY, timezone: DEFAULT_TZ, name_am: '', aliases: '' });
    setError(null);
    setIsModalOpen(true);
  };

  const openEdit = (city: CityItem) => {
    setCurrentCity(city);
    setForm({
      name: city.name,
      country: city.country,
      timezone: city.timezone,
      name_am: city.name_am ?? '',
      aliases: (city.aliases ?? []).join(', '),
    });
    setError(null);
    setIsModalOpen(true);
  };

  const upsertLocal = (row: Omit<CityItem, '_count'>) => {
    setCities((prev) =>
      prev.some((c) => c.id === row.id)
        ? prev.map((c) => (c.id === row.id ? { ...c, ...row } : c))
        : [...prev, { ...row, _count: { sub_cities: 0 } }],
    );
  };

  const handleSave = () => {
    if (!form.name.trim()) return;
    setError(null);
    const input = {
      name: form.name,
      country: form.country,
      timezone: form.timezone,
      name_am: form.name_am,
      aliases: form.aliases,
    };
    startTransition(async () => {
      const res = currentCity ? await updateCity(currentCity.id, input) : await createCity(input);
      if (res.error) {
        setError(res.error.message);
      } else if (res.data) {
        upsertLocal(res.data as Omit<CityItem, '_count'>);
        setIsModalOpen(false);
      }
    });
  };

  const handleToggleActive = (city: CityItem) => {
    setError(null);
    startTransition(async () => {
      const res = await setCityActive(city.id, !city.is_active);
      if (res.error) setError(res.error.message);
      else if (res.data) upsertLocal(res.data as Omit<CityItem, '_count'>);
    });
  };

  const handleDelete = () => {
    if (!cityToDelete) return;
    setError(null);
    startTransition(async () => {
      const res = await deleteCity(cityToDelete.id);
      if (res.error) {
        setError(res.error.message);
      } else {
        setCities((prev) => prev.filter((c) => c.id !== cityToDelete.id));
        setDeleteConfirmOpen(false);
      }
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Cities</h1>
          <p className="text-sm text-muted-foreground">Manage the top-level geographic regions.</p>
        </div>
        {canEdit && (
          <Button onClick={openCreate} className="bg-indigo-600 hover:bg-indigo-700 text-white">
            <Plus className="h-4 w-4 mr-2" /> Add City
          </Button>
        )}
      </div>

      <Card className="bg-card border-border shadow-none">
        <CardContent className="p-0">
          <Table>
            <TableHeader className="border-border">
              <TableRow className="border-border hover:bg-transparent">
                <TableHead className="text-muted-foreground font-medium pl-6">City</TableHead>
                <TableHead className="text-muted-foreground font-medium">Country</TableHead>
                <TableHead className="text-muted-foreground font-medium">Sub-Cities</TableHead>
                <TableHead className="text-muted-foreground font-medium text-right pr-6">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {cities.length === 0 ? (
                <TableRow className="border-border">
                  <TableCell colSpan={5} className="text-center py-12 text-muted-foreground">
                    No cities defined yet.
                  </TableCell>
                </TableRow>
              ) : (
                cities.map((city) => (
                  <TableRow key={city.id} className="border-border hover:bg-muted/40 group">
                    <TableCell className="pl-6 font-medium text-foreground">
                      <div className="flex items-center gap-2">
                        <MapPin className="h-4 w-4 text-indigo-400" />
                        {city.name}
                        {city.name_am ? <span lang="am" className="text-muted-foreground font-normal">{city.name_am}</span> : null}
                        {!city.is_active && (
                          <Badge variant="secondary" className="text-amber-500">Inactive</Badge>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="text-muted-foreground">{city.country}</TableCell>
                    <TableCell className="text-muted-foreground">{city._count.sub_cities} configured</TableCell>
                    <TableCell className="text-right pr-6">
                      <div className="flex items-center justify-end gap-2">
                        <Link href={`/admin/geography/${city.id}`}>
                          <Button variant="ghost" size="sm" className="text-muted-foreground hover:text-indigo-400 hover:bg-indigo-400/10 h-8 text-xs">
                            Manage Sub-Cities <ChevronRight className="h-3 w-3 ml-1" />
                          </Button>
                        </Link>
                        {canEdit && (
                          <>
                            <Button
                              variant="ghost" size="icon"
                              onClick={() => openEdit(city)}
                              className="h-8 w-8 text-muted-foreground hover:text-foreground"
                              title="Edit"
                            >
                              <Edit2 className="h-4 w-4" />
                            </Button>
                            <Button
                              variant="ghost" size="icon"
                              onClick={() => handleToggleActive(city)}
                              disabled={loading}
                              className={`h-8 w-8 ${city.is_active ? 'text-muted-foreground hover:text-amber-500' : 'text-amber-500 hover:text-emerald-500'}`}
                              title={city.is_active ? 'Deactivate' : 'Reactivate'}
                            >
                              <Power className="h-4 w-4" />
                            </Button>
                            <Button
                              variant="ghost" size="icon"
                              onClick={() => { setCityToDelete(city); setError(null); setDeleteConfirmOpen(true); }}
                              className="h-8 w-8 text-muted-foreground hover:text-red-400 hover:bg-red-400/10"
                              title="Delete"
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Create/Edit Modal */}
      <Dialog open={isModalOpen} onOpenChange={setIsModalOpen}>
        <DialogContent className="bg-background border-border text-foreground">
          <DialogHeader>
            <DialogTitle>{currentCity ? 'Edit City' : 'Create City'}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <label className="text-sm font-medium text-muted-foreground">City Name</label>
              <Input
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="e.g. Addis Ababa"
                className="bg-card border-border focus-visible:ring-indigo-500"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <label className="text-sm font-medium text-muted-foreground">Country</label>
                <Input
                  value={form.country}
                  onChange={(e) => setForm((f) => ({ ...f, country: e.target.value }))}
                  className="bg-card border-border focus-visible:ring-indigo-500"
                />
              </div>
              <div className="space-y-2">
                <label className="text-sm font-medium text-muted-foreground">Timezone</label>
                <Input
                  value={form.timezone}
                  onChange={(e) => setForm((f) => ({ ...f, timezone: e.target.value }))}
                  className="bg-card border-border focus-visible:ring-indigo-500"
                />
              </div>
            </div>
            <div className="space-y-2">
              <label htmlFor="city-name-am" className="text-sm font-medium text-muted-foreground">Amharic name (optional)</label>
              <Input
                id="city-name-am"
                lang="am"
                value={form.name_am}
                onChange={(e) => setForm((f) => ({ ...f, name_am: e.target.value }))}
                placeholder="e.g. አዲስ አበባ"
                className="bg-card border-border focus-visible:ring-indigo-500"
              />
            </div>
            <div className="space-y-2">
              <label htmlFor="city-aliases" className="text-sm font-medium text-muted-foreground">Other spellings (optional)</label>
              <Input
                id="city-aliases"
                value={form.aliases}
                onChange={(e) => setForm((f) => ({ ...f, aliases: e.target.value }))}
                placeholder="e.g. Addis, Finfinne"
                className="bg-card border-border focus-visible:ring-indigo-500"
              />
              <p className="text-xs text-muted-foreground">Comma-separated, up to 20. Search and suggestions match these, in either language.</p>
            </div>
            {error && <p className="text-sm text-red-400">{error}</p>}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setIsModalOpen(false)} className="text-muted-foreground">
              Cancel
            </Button>
            <Button onClick={handleSave} disabled={loading} className="bg-indigo-600 hover:bg-indigo-700 text-white">
              {loading && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Confirm */}
      <Dialog open={deleteConfirmOpen} onOpenChange={setDeleteConfirmOpen}>
        <DialogContent className="bg-background border-border text-foreground">
          <DialogHeader>
            <DialogTitle className="text-red-400">Delete City</DialogTitle>
          </DialogHeader>
          <div className="py-4">
            <p className="text-muted-foreground text-sm mb-4">
              Are you sure you want to delete <strong className="text-foreground">{cityToDelete?.name}</strong>?
              A city that has ever held a listing cannot be deleted — deactivate it instead.
            </p>
            {error && <p className="text-sm text-red-400">{error}</p>}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDeleteConfirmOpen(false)} className="text-muted-foreground">
              Cancel
            </Button>
            <Button variant="destructive" onClick={handleDelete} disabled={loading} className="bg-red-600 hover:bg-red-700">
              {loading && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
