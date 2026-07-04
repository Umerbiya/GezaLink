'use client';

import React, { useState } from 'react';
import { updateSystemConfig } from '@kiraylink/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Loader2 } from 'lucide-react';

export interface SystemConfigFormProps {
  initialConfig: {
    anti_leakage_threshold_etb: string;
    company_commission_percentage: string;
    boost_cap_per_subcity: number;
  };
}

export function SystemConfigForm({ initialConfig }: SystemConfigFormProps) {
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<{ text: string; type: 'success' | 'error' } | null>(null);
  
  const [antiLeakage, setAntiLeakage] = useState(initialConfig.anti_leakage_threshold_etb);
  const [companyCommission, setCompanyCommission] = useState(initialConfig.company_commission_percentage);
  const [boostCap, setBoostCap] = useState(String(initialConfig.boost_cap_per_subcity));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setMessage(null);

    try {
      const { error } = await updateSystemConfig({
        anti_leakage_threshold_etb: antiLeakage,
        company_commission_percentage: companyCommission,
        boost_cap_per_subcity: Number(boostCap),
      });

      if (error) {
        setMessage({ text: error.message || 'Failed to update system config', type: 'error' });
      } else {
        setMessage({ text: 'System configuration updated successfully.', type: 'success' });
      }
    } catch (err: any) {
      setMessage({ text: err.message || 'An unexpected error occurred', type: 'error' });
    } finally {
      setLoading(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="p-6 border border-zinc-800 bg-zinc-900/50 rounded-xl space-y-6">
      {message && (
        <div className={`p-4 rounded-md text-sm ${message.type === 'success' ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20' : 'bg-red-500/10 text-red-400 border border-red-500/20'}`}>
          {message.text}
        </div>
      )}
      <div className="space-y-4">
        <div className="space-y-2">
          <label htmlFor="anti_leakage" className="block text-sm font-medium text-zinc-300">Anti-Leakage Threshold (ETB)</label>
          <div className="relative">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500 text-sm">ETB</span>
            <Input
              id="anti_leakage"
              type="number"
              step="0.01"
              required
              value={antiLeakage}
              onChange={(e) => setAntiLeakage(e.target.value)}
              className="pl-12 bg-zinc-950 border-zinc-800 text-zinc-200 focus-visible:ring-indigo-500"
            />
          </div>
          <p className="text-xs text-zinc-500">
            Listings priced at or above this threshold will have direct contact links hidden to enforce platform capture.
          </p>
        </div>

        <div className="space-y-2">
          <label htmlFor="company_commission" className="block text-sm font-medium text-zinc-300">Company Commission Percentage</label>
          <div className="relative">
            <Input
              id="company_commission"
              type="number"
              step="0.01"
              required
              value={companyCommission}
              onChange={(e) => setCompanyCommission(e.target.value)}
              className="pr-12 bg-zinc-950 border-zinc-800 text-zinc-200 focus-visible:ring-indigo-500"
            />
            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-500 text-sm">%</span>
          </div>
          <p className="text-xs text-zinc-500">
            The base platform commission percentage applied to closed deals.
          </p>
        </div>

        <div className="space-y-2">
          <label htmlFor="boost_cap" className="block text-sm font-medium text-zinc-300">Featured Boost Cap (per subcity)</label>
          <Input
            id="boost_cap"
            type="number"
            step="1"
            min="0"
            required
            value={boostCap}
            onChange={(e) => setBoostCap(e.target.value)}
            className="bg-zinc-950 border-zinc-800 text-zinc-200 focus-visible:ring-indigo-500"
          />
          <p className="text-xs text-zinc-500">
            Maximum number of concurrently boosted listings allowed in a single subcity&apos;s Featured section. Set to 0 to disable boosting entirely.
          </p>
        </div>
      </div>

      <div className="flex justify-end pt-4 border-t border-zinc-800">
        <Button 
          type="submit" 
          disabled={loading}
          className="bg-indigo-600 hover:bg-indigo-500 text-white min-w-[120px]"
        >
          {loading ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            'Save Changes'
          )}
        </Button>
      </div>
    </form>
  );
}
