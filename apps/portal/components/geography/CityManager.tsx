'use client';

import React, { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { createCity, updateCity, deleteCity, type PortalRole } from '@kiraylink/api';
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
import { Plus, Edit2, Trash2, MapPin, Loader2, ChevronRight } from 'lucide-react';

interface CityItem {
  id: string;
  name: string;
  _count: { sub_cities: number };
}

export function CityManager({ initialCities, actorRole }: { initialCities: CityItem[], actorRole: PortalRole }) {
  const router = useRouter();
  const [cities, setCities] = useState(initialCities);
  
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [currentCity, setCurrentCity] = useState<CityItem | null>(null);
  const [formName, setFormName] = useState('');
  
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [cityToDelete, setCityToDelete] = useState<CityItem | null>(null);
  
  const [loading, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const canEdit = actorRole === 'super_admin';

  const openCreate = () => {
    setCurrentCity(null);
    setFormName('');
    setError(null);
    setIsModalOpen(true);
  };

  const openEdit = (city: CityItem) => {
    setCurrentCity(city);
    setFormName(city.name);
    setError(null);
    setIsModalOpen(true);
  };

  const handleSave = () => {
    if (!formName.trim()) return;
    setError(null);
    startTransition(async () => {
      const fn = currentCity ? updateCity.bind(null, currentCity.id, formName) : createCity.bind(null, formName);
      const res = await fn();
      if (res.error) {
        setError(res.error as any);
      } else {
        setIsModalOpen(false);
        if (currentCity) {
          if (res.data) setCities(cities.map(c => c.id === currentCity.id ? { ...c, name: res.data!.name } : c));
        } else {
          if (res.data) setCities([...cities, { ...res.data, _count: { sub_cities: 0 } }]);
        }
      }
    });
  };

  const handleDelete = () => {
    if (!cityToDelete) return;
    setError(null);
    startTransition(async () => {
      const res = await deleteCity(cityToDelete.id);
      if (res.error) {
        setError(res.error as any);
      } else {
        setCities(cities.filter(c => c.id !== cityToDelete.id));
        setDeleteConfirmOpen(false);
      }
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-100">Cities</h1>
          <p className="text-sm text-zinc-400">Manage the top-level geographic regions.</p>
        </div>
        {canEdit && (
          <Button onClick={openCreate} className="bg-indigo-600 hover:bg-indigo-700 text-white">
            <Plus className="h-4 w-4 mr-2" /> Add City
          </Button>
        )}
      </div>

      <Card className="bg-zinc-900 border-zinc-800 shadow-none">
        <CardContent className="p-0">
          <Table>
            <TableHeader className="border-zinc-800">
              <TableRow className="border-zinc-800 hover:bg-transparent">
                <TableHead className="text-zinc-400 font-medium pl-6">City Name</TableHead>
                <TableHead className="text-zinc-400 font-medium">Sub-Cities</TableHead>
                <TableHead className="text-zinc-400 font-medium text-right pr-6">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {cities.length === 0 ? (
                <TableRow className="border-zinc-800">
                  <TableCell colSpan={3} className="text-center py-12 text-zinc-500">
                    No cities defined yet.
                  </TableCell>
                </TableRow>
              ) : (
                cities.map((city) => (
                  <TableRow key={city.id} className="border-zinc-800 hover:bg-zinc-800/40 group">
                    <TableCell className="pl-6 font-medium text-zinc-200">
                      <div className="flex items-center gap-2">
                        <MapPin className="h-4 w-4 text-indigo-400" />
                        {city.name}
                      </div>
                    </TableCell>
                    <TableCell className="text-zinc-400">
                      {city._count.sub_cities} configured
                    </TableCell>
                    <TableCell className="text-right pr-6">
                      <div className="flex items-center justify-end gap-2">
                        <Link href={`/dashboard/geography/${city.id}`}>
                          <Button variant="ghost" size="sm" className="text-zinc-400 hover:text-indigo-400 hover:bg-indigo-400/10 h-8 text-xs">
                            Manage Sub-Cities <ChevronRight className="h-3 w-3 ml-1" />
                          </Button>
                        </Link>
                        {canEdit && (
                          <>
                            <Button
                              variant="ghost" size="icon"
                              onClick={() => openEdit(city)}
                              className="h-8 w-8 text-zinc-500 hover:text-zinc-200"
                            >
                              <Edit2 className="h-4 w-4" />
                            </Button>
                            <Button
                              variant="ghost" size="icon"
                              onClick={() => { setCityToDelete(city); setDeleteConfirmOpen(true); }}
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
            <DialogTitle>{currentCity ? 'Edit City' : 'Create City'}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <label className="text-sm font-medium text-zinc-400">City Name</label>
              <Input
                value={formName}
                onChange={(e) => setFormName(e.target.value)}
                placeholder="e.g. Addis Ababa"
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
            <DialogTitle className="text-red-400">Delete City</DialogTitle>
          </DialogHeader>
          <div className="py-4">
            <p className="text-zinc-400 text-sm mb-4">
              Are you sure you want to delete <strong className="text-zinc-200">{cityToDelete?.name}</strong>?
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
