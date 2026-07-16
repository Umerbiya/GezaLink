'use client';

import React, { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { createBroker, errorMessage } from '@Gezalink/api';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select, SelectContent, SelectItem,
  SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { Loader2, Shield, User, Mail, Phone, Lock } from 'lucide-react';

interface NewBrokerFormProps {
  subCities: { id: string; name: string; city: { name: string } }[];
  actorRole: string;
}

export function NewBrokerForm({ subCities, actorRole }: NewBrokerFormProps) {
  const router = useRouter();
  const [loading, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const [form, setForm] = useState({
    full_name: '',
    phone_number: '',
    email: '',
    temp_password: '',
    primary_sub_city_id: '',
  });

  const canProceed = form.full_name.length > 3 && form.phone_number.length > 8 && form.email.length > 5 &&
    (actorRole === 'subcity_admin' || form.primary_sub_city_id);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canProceed) return;

    setError(null);
    startTransition(async () => {
      const res = await createBroker({
        ...form,
        phone_number: form.phone_number.startsWith('+251') ? form.phone_number : `+251${form.phone_number.replace(/^0/, '')}`,
      });
      if (res.error) {
        setError(errorMessage(res.error));
      } else {
        router.push('/dashboard/brokers');
      }
    });
  };

  return (
    <div className="max-w-2xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">Register Broker</h1>
        <p className="text-sm text-muted-foreground">Onboard a new local broker into the platform.</p>
      </div>

      <Card className="bg-card border-border shadow-none">
        <CardHeader>
          <CardTitle className="text-base text-foreground flex items-center gap-2">
            <Shield className="h-4 w-4 text-indigo-400" /> Broker Details
          </CardTitle>
          <CardDescription className="text-muted-foreground">
            A standard tier broker profile will be created automatically.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-6">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-muted-foreground flex items-center gap-1.5">
                  <User className="h-3 w-3" /> Full Name *
                </label>
                <Input
                  value={form.full_name}
                  onChange={e => setForm(f => ({ ...f, full_name: e.target.value }))}
                  placeholder="e.g. Abebe Kebede"
                  className="bg-background border-border text-foreground"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-muted-foreground flex items-center gap-1.5">
                  <Phone className="h-3 w-3" /> Phone Number *
                </label>
                <Input
                  value={form.phone_number}
                  onChange={e => setForm(f => ({ ...f, phone_number: e.target.value }))}
                  placeholder="e.g. 911234567"
                  className="bg-background border-border text-foreground font-mono"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-muted-foreground flex items-center gap-1.5">
                  <Mail className="h-3 w-3" /> Email Address *
                </label>
                <Input
                  type="email"
                  value={form.email}
                  onChange={e => setForm(f => ({ ...f, email: e.target.value }))}
                  placeholder="broker@example.com"
                  className="bg-background border-border text-foreground"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-muted-foreground flex items-center gap-1.5">
                  <Lock className="h-3 w-3" /> Temporary Password (Optional)
                </label>
                <Input
                  type="text"
                  value={form.temp_password}
                  onChange={e => setForm(f => ({ ...f, temp_password: e.target.value }))}
                  placeholder="Leave blank to invite via email"
                  className="bg-background border-border text-foreground font-mono"
                />
              </div>

              {(actorRole === 'super_admin' || actorRole === 'city_admin') && (
                <div className="space-y-1.5 sm:col-span-2">
                  <label className="text-xs font-medium text-muted-foreground">Primary Sub-City *</label>
                  <Select value={form.primary_sub_city_id} onValueChange={(v) => setForm(f => ({ ...f, primary_sub_city_id: v ?? '' }))}>
                    <SelectTrigger className="bg-background border-border text-foreground">
                      <SelectValue placeholder="Select sub-city..." />
                    </SelectTrigger>
                    <SelectContent className="bg-card border-border text-foreground">
                      {subCities.map(sc => (
                        <SelectItem key={sc.id} value={sc.id} className="focus:bg-muted">
                          {sc.city.name} → {sc.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>

            {error && (
              <div className="p-3 bg-red-500/10 border border-red-500/20 rounded-md text-sm text-red-400">
                {error}
              </div>
            )}

            <div className="flex justify-end pt-2">
              <Button type="button" variant="ghost" onClick={() => router.back()} className="mr-2 text-muted-foreground">
                Cancel
              </Button>
              <Button type="submit" disabled={loading || !canProceed} className="bg-indigo-600 hover:bg-indigo-700 text-white">
                {loading && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
                Register Broker
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
