'use client';

import React, { useState, useTransition } from 'react';
import Link from 'next/link';
import { createSubCity, updateSubCity, deleteSubCity, setSubCityActive, type PortalRole } from '@Gezalink/api';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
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
import { Plus, Edit2, Trash2, MapPin, Loader2, ArrowLeft, Power } from 'lucide-react';

interface SubCityItem {
  id: string;
  name: string;
  slug: string | null;
  polygon: unknown | null;
  is_active: boolean;
  /** Smart search: the Amharic name and other spellings it is searched by. */
  name_am?: string | null;
  aliases?: string[];
  _count: { listings: number; subcity_admins: number; local_brokers: number };
}

type SubCityRow = Omit<SubCityItem, '_count'>;

export function SubCityManager({
  cityId,
  cityName,
  initialSubCities,
  canEdit,
}: {
  cityId: string;
  cityName: string;
  initialSubCities: SubCityItem[];
  actorRole: PortalRole;
  canEdit: boolean;
}) {
  const [subCities, setSubCities] = useState(initialSubCities);

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [currentSubCity, setCurrentSubCity] = useState<SubCityItem | null>(null);
  const [form, setForm] = useState({ name: '', slug: '', polygon: '', name_am: '', aliases: '' });

  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [subCityToDelete, setSubCityToDelete] = useState<SubCityItem | null>(null);

  const [loading, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const openCreate = () => {
    setCurrentSubCity(null);
    setForm({ name: '', slug: '', polygon: '', name_am: '', aliases: '' });
    setError(null);
    setIsModalOpen(true);
  };

  const openEdit = (subCity: SubCityItem) => {
    setCurrentSubCity(subCity);
    setForm({
      name: subCity.name,
      slug: subCity.slug ?? '',
      polygon: subCity.polygon ? JSON.stringify(subCity.polygon, null, 2) : '',
      name_am: subCity.name_am ?? '',
      aliases: (subCity.aliases ?? []).join(', '),
    });
    setError(null);
    setIsModalOpen(true);
  };

  const upsertLocal = (row: SubCityRow) => {
    setSubCities((prev) =>
      prev.some((s) => s.id === row.id)
        ? prev.map((s) => (s.id === row.id ? { ...s, ...row } : s))
        : [...prev, { ...row, _count: { listings: 0, subcity_admins: 0, local_brokers: 0 } }],
    );
  };

  const handleSave = () => {
    if (!form.name.trim()) return;
    setError(null);

    // Polygon is optional; when present it must be valid JSON (GeoJSON).
    let polygon: unknown = null;
    if (form.polygon.trim() !== '') {
      try {
        polygon = JSON.parse(form.polygon);
      } catch {
        setError('Polygon must be valid GeoJSON (JSON).');
        return;
      }
    }

    const input = {
      name: form.name,
      slug: form.slug.trim() === '' ? null : form.slug.trim(),
      polygon,
      name_am: form.name_am,
      aliases: form.aliases,
    };
    startTransition(async () => {
      const res = currentSubCity
        ? await updateSubCity(currentSubCity.id, input)
        : await createSubCity(cityId, input);
      if (res.error) {
        setError(res.error.message);
      } else if (res.data) {
        upsertLocal(res.data as SubCityRow);
        setIsModalOpen(false);
      }
    });
  };

  const handleToggleActive = (sub: SubCityItem) => {
    setError(null);
    startTransition(async () => {
      const res = await setSubCityActive(sub.id, !sub.is_active);
      if (res.error) setError(res.error.message);
      else if (res.data) upsertLocal(res.data as SubCityRow);
    });
  };

  const handleDelete = () => {
    if (!subCityToDelete) return;
    setError(null);
    startTransition(async () => {
      const res = await deleteSubCity(subCityToDelete.id);
      if (res.error) {
        setError(res.error.message);
      } else {
        setSubCities((prev) => prev.filter((s) => s.id !== subCityToDelete.id));
        setDeleteConfirmOpen(false);
      }
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4 mb-2">
        <Link href="/admin/geography">
          <Button variant="ghost" size="icon" className="text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-5 w-5" />
          </Button>
        </Link>
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">{cityName} Sub-Cities</h1>
          <p className="text-sm text-muted-foreground">Manage districts within {cityName}.</p>
        </div>
      </div>

      <div className="flex justify-end">
        {canEdit && (
          <Button onClick={openCreate} className="bg-indigo-600 hover:bg-indigo-700 text-white">
            <Plus className="h-4 w-4 mr-2" /> Add Sub-City
          </Button>
        )}
      </div>

      <Card className="bg-card border-border shadow-none">
        <CardContent className="p-0">
          <Table>
            <TableHeader className="border-border">
              <TableRow className="border-border hover:bg-transparent">
                <TableHead className="text-muted-foreground font-medium pl-6">Sub-City</TableHead>
                <TableHead className="text-muted-foreground font-medium">Slug</TableHead>
                <TableHead className="text-muted-foreground font-medium">Dependencies</TableHead>
                <TableHead className="text-muted-foreground font-medium text-right pr-6">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {subCities.length === 0 ? (
                <TableRow className="border-border">
                  <TableCell colSpan={4} className="text-center py-12 text-muted-foreground">
                    No sub-cities defined yet.
                  </TableCell>
                </TableRow>
              ) : (
                subCities.map((sub) => (
                  <TableRow key={sub.id} className="border-border hover:bg-muted/40 group">
                    <TableCell className="pl-6 font-medium text-foreground">
                      <div className="flex items-center gap-2">
                        <MapPin className="h-4 w-4 text-cyan-400" />
                        {sub.name}
                        {sub.name_am ? <span lang="am" className="text-muted-foreground font-normal">{sub.name_am}</span> : null}
                        {!sub.is_active && <Badge variant="secondary" className="text-amber-500">Inactive</Badge>}
                        {sub.polygon ? <Badge variant="secondary" className="text-cyan-400">Polygon</Badge> : null}
                      </div>
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {sub.slug ?? <span className="italic">—</span>}
                    </TableCell>
                    <TableCell className="text-muted-foreground text-sm">
                      <div className="flex gap-4">
                        <span>{sub._count.listings} Listings</span>
                        <span>{sub._count.subcity_admins} Admins</span>
                        <span>{sub._count.local_brokers} Brokers</span>
                      </div>
                    </TableCell>
                    <TableCell className="text-right pr-6">
                      <div className="flex items-center justify-end gap-2">
                        {canEdit && (
                          <>
                            <Button
                              variant="ghost" size="icon"
                              onClick={() => openEdit(sub)}
                              className="h-8 w-8 text-muted-foreground hover:text-foreground"
                              title="Edit"
                            >
                              <Edit2 className="h-4 w-4" />
                            </Button>
                            <Button
                              variant="ghost" size="icon"
                              onClick={() => handleToggleActive(sub)}
                              disabled={loading}
                              className={`h-8 w-8 ${sub.is_active ? 'text-muted-foreground hover:text-amber-500' : 'text-amber-500 hover:text-emerald-500'}`}
                              title={sub.is_active ? 'Deactivate' : 'Reactivate'}
                            >
                              <Power className="h-4 w-4" />
                            </Button>
                            <Button
                              variant="ghost" size="icon"
                              onClick={() => { setSubCityToDelete(sub); setError(null); setDeleteConfirmOpen(true); }}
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
            <DialogTitle>{currentSubCity ? 'Edit Sub-City' : 'Create Sub-City'}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <label className="text-sm font-medium text-muted-foreground">Sub-City Name</label>
              <Input
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="e.g. Bole"
                className="bg-card border-border focus-visible:ring-indigo-500"
              />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium text-muted-foreground">Slug (optional)</label>
              <Input
                value={form.slug}
                onChange={(e) => setForm((f) => ({ ...f, slug: e.target.value }))}
                placeholder="e.g. bole"
                className="bg-card border-border focus-visible:ring-indigo-500"
              />
              <p className="text-xs text-muted-foreground">Lowercase letters, numbers, and single hyphens. Preserved across renames.</p>
            </div>
            <div className="space-y-2">
              <label htmlFor="sub-city-name-am" className="text-sm font-medium text-muted-foreground">Amharic name (optional)</label>
              <Input
                id="sub-city-name-am"
                lang="am"
                value={form.name_am}
                onChange={(e) => setForm((f) => ({ ...f, name_am: e.target.value }))}
                placeholder="e.g. ቦሌ"
                className="bg-card border-border focus-visible:ring-indigo-500"
              />
            </div>
            <div className="space-y-2">
              <label htmlFor="sub-city-aliases" className="text-sm font-medium text-muted-foreground">Other spellings and area names (optional)</label>
              <Input
                id="sub-city-aliases"
                value={form.aliases}
                onChange={(e) => setForm((f) => ({ ...f, aliases: e.target.value }))}
                placeholder="e.g. Kazanchis, Qirqos"
                className="bg-card border-border focus-visible:ring-indigo-500"
              />
              <p className="text-xs text-muted-foreground">Comma-separated, up to 20. Search and suggestions match these, in either language.</p>
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium text-muted-foreground">Polygon GeoJSON (optional)</label>
              <Textarea
                value={form.polygon}
                onChange={(e) => setForm((f) => ({ ...f, polygon: e.target.value }))}
                placeholder='{"type":"Polygon","coordinates":[...]}'
                rows={4}
                className="bg-card border-border focus-visible:ring-indigo-500 font-mono text-xs"
              />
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
            <DialogTitle className="text-red-400">Delete Sub-City</DialogTitle>
          </DialogHeader>
          <div className="py-4">
            <p className="text-muted-foreground text-sm mb-4">
              Are you sure you want to delete <strong className="text-foreground">{subCityToDelete?.name}</strong>?
              A sub-city referenced by listings cannot be deleted — deactivate it instead.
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
