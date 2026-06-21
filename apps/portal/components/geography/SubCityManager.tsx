'use client';

import React, { useState, useTransition } from 'react';
import Link from 'next/link';
import { createSubCity, updateSubCity, deleteSubCity, type PortalRole } from '@kiraylink/api';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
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
import { Plus, Edit2, Trash2, MapPin, Loader2, ArrowLeft } from 'lucide-react';

interface SubCityItem {
  id: string;
  name: string;
  _count: { listings: number; subcity_admins: number; local_brokers: number };
}

export function SubCityManager({
  cityId,
  cityName,
  initialSubCities,
  actorRole,
}: {
  cityId: string;
  cityName: string;
  initialSubCities: SubCityItem[];
  actorRole: PortalRole;
}) {
  const [subCities, setSubCities] = useState(initialSubCities);
  
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [currentSubCity, setCurrentSubCity] = useState<SubCityItem | null>(null);
  const [formName, setFormName] = useState('');
  
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [subCityToDelete, setSubCityToDelete] = useState<SubCityItem | null>(null);
  
  const [loading, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const canEdit = actorRole === 'super_admin';

  const openCreate = () => {
    setCurrentSubCity(null);
    setFormName('');
    setError(null);
    setIsModalOpen(true);
  };

  const openEdit = (subCity: SubCityItem) => {
    setCurrentSubCity(subCity);
    setFormName(subCity.name);
    setError(null);
    setIsModalOpen(true);
  };

  const handleSave = () => {
    if (!formName.trim()) return;
    setError(null);
    startTransition(async () => {
      const fn = currentSubCity
        ? updateSubCity.bind(null, currentSubCity.id, formName)
        : createSubCity.bind(null, cityId, formName);
      const res = await fn();
      if (res.error) {
        setError(res.error as any);
      } else {
        setIsModalOpen(false);
        if (currentSubCity) {
          if (res.data) setSubCities(subCities.map(s => s.id === currentSubCity.id ? { ...s, name: res.data!.name } : s));
        } else {
          if (res.data) setSubCities([...subCities, { ...res.data, _count: { listings: 0, subcity_admins: 0, local_brokers: 0 } }]);
        }
      }
    });
  };

  const handleDelete = () => {
    if (!subCityToDelete) return;
    setError(null);
    startTransition(async () => {
      const res = await deleteSubCity(subCityToDelete.id);
      if (res.error) {
        setError(res.error as any);
      } else {
        setSubCities(subCities.filter(s => s.id !== subCityToDelete.id));
        setDeleteConfirmOpen(false);
      }
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4 mb-2">
        <Link href="/dashboard/geography">
          <Button variant="ghost" size="icon" className="text-zinc-400 hover:text-zinc-100">
            <ArrowLeft className="h-5 w-5" />
          </Button>
        </Link>
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-100">{cityName} Sub-Cities</h1>
          <p className="text-sm text-zinc-400">Manage districts within {cityName}.</p>
        </div>
      </div>

      <div className="flex justify-end">
        {canEdit && (
          <Button onClick={openCreate} className="bg-indigo-600 hover:bg-indigo-700 text-white">
            <Plus className="h-4 w-4 mr-2" /> Add Sub-City
          </Button>
        )}
      </div>

      <Card className="bg-zinc-900 border-zinc-800 shadow-none">
        <CardContent className="p-0">
          <Table>
            <TableHeader className="border-zinc-800">
              <TableRow className="border-zinc-800 hover:bg-transparent">
                <TableHead className="text-zinc-400 font-medium pl-6">Sub-City Name</TableHead>
                <TableHead className="text-zinc-400 font-medium">Dependencies</TableHead>
                <TableHead className="text-zinc-400 font-medium text-right pr-6">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {subCities.length === 0 ? (
                <TableRow className="border-zinc-800">
                  <TableCell colSpan={3} className="text-center py-12 text-zinc-500">
                    No sub-cities defined yet.
                  </TableCell>
                </TableRow>
              ) : (
                subCities.map((sub) => (
                  <TableRow key={sub.id} className="border-zinc-800 hover:bg-zinc-800/40 group">
                    <TableCell className="pl-6 font-medium text-zinc-200">
                      <div className="flex items-center gap-2">
                        <MapPin className="h-4 w-4 text-cyan-400" />
                        {sub.name}
                      </div>
                    </TableCell>
                    <TableCell className="text-zinc-400 text-sm">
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
                              className="h-8 w-8 text-zinc-500 hover:text-zinc-200"
                            >
                              <Edit2 className="h-4 w-4" />
                            </Button>
                            <Button
                              variant="ghost" size="icon"
                              onClick={() => { setSubCityToDelete(sub); setDeleteConfirmOpen(true); }}
                              className="h-8 w-8 text-zinc-500 hover:text-red-400 hover:bg-red-400/10"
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
        <DialogContent className="bg-zinc-950 border-zinc-800 text-zinc-100">
          <DialogHeader>
            <DialogTitle>{currentSubCity ? 'Edit Sub-City' : 'Create Sub-City'}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <label className="text-sm font-medium text-zinc-400">Sub-City Name</label>
              <Input
                value={formName}
                onChange={(e) => setFormName(e.target.value)}
                placeholder="e.g. Bole"
                className="bg-zinc-900 border-zinc-800 focus-visible:ring-indigo-500"
              />
            </div>
            {error && <p className="text-sm text-red-400">{error as any}</p>}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setIsModalOpen(false)} className="text-zinc-400">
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
        <DialogContent className="bg-zinc-950 border-zinc-800 text-zinc-100">
          <DialogHeader>
            <DialogTitle className="text-red-400">Delete Sub-City</DialogTitle>
          </DialogHeader>
          <div className="py-4">
            <p className="text-zinc-400 text-sm mb-4">
              Are you sure you want to delete <strong className="text-zinc-200">{subCityToDelete?.name}</strong>?
            </p>
            {error && <p className="text-sm text-red-400">{error as any}</p>}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDeleteConfirmOpen(false)} className="text-zinc-400">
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
