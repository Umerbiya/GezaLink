'use client';

import React, { useState } from 'react';
import { updateSystemConfig, reclassifyAllListings } from '@Gezalink/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { PasswordReentryDialog } from '@/components/security/PasswordReentryDialog';
import { Loader2, AlertTriangle } from 'lucide-react';

export interface SystemConfigFormProps {
  initialConfig: {
    anti_leakage_threshold_etb: string;
    company_commission_percentage: string;
    boost_cap_per_subcity: number;
    call_center_phone: string | null;
    company_whatsapp: string | null;
    company_telegram: string | null;
  };
  /** Drives which fields are editable. Only super_admin may edit financial knobs. */
  role: string;
}

export function SystemConfigForm({ initialConfig, role }: SystemConfigFormProps) {
  const isSuperAdmin = role === 'super_admin';
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<{ text: string; type: 'success' | 'error' } | null>(null);

  const [antiLeakage, setAntiLeakage] = useState(initialConfig.anti_leakage_threshold_etb);
  const [companyCommission, setCompanyCommission] = useState(initialConfig.company_commission_percentage);
  const [boostCap, setBoostCap] = useState(String(initialConfig.boost_cap_per_subcity));
  const [callCenterPhone, setCallCenterPhone] = useState(initialConfig.call_center_phone ?? '');
  const [companyWhatsapp, setCompanyWhatsapp] = useState(initialConfig.company_whatsapp ?? '');
  const [companyTelegram, setCompanyTelegram] = useState(initialConfig.company_telegram ?? '');

  const thresholdChanged = antiLeakage !== initialConfig.anti_leakage_threshold_etb;

  // Re-classify all listings (§1.3) — destructive, guarded by password re-entry.
  const [reauthOpen, setReauthOpen] = useState(false);
  const [reclassMsg, setReclassMsg] = useState<{ text: string; type: 'success' | 'error' } | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setMessage(null);

    try {
      const { error } = await updateSystemConfig({
        call_center_phone: callCenterPhone.trim() || null,
        company_whatsapp: companyWhatsapp.trim() || null,
        company_telegram: companyTelegram.trim() || null,
        // Financial settings are super_admin-only; the action ignores them for
        // other roles, so we only send them when editable.
        ...(isSuperAdmin && {
          anti_leakage_threshold_etb: antiLeakage,
          company_commission_percentage: companyCommission,
          boost_cap_per_subcity: Number(boostCap),
        }),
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
    <div className="space-y-6">
    <form onSubmit={handleSubmit} className="p-6 border border-border bg-card/50 rounded-xl space-y-6">
      {message && (
        <div className={`p-4 rounded-md text-sm ${message.type === 'success' ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20' : 'bg-red-500/10 text-red-400 border border-red-500/20'}`}>
          {message.text}
        </div>
      )}
      <div className="space-y-4">
        <div className="space-y-2">
          <label htmlFor="call_center_phone" className="block text-sm font-medium text-muted-foreground">Call Center Phone Number</label>
          <Input
            id="call_center_phone"
            type="tel"
            inputMode="tel"
            placeholder="+251960010010"
            value={callCenterPhone}
            onChange={(e) => setCallCenterPhone(e.target.value)}
            className="bg-background border-border text-foreground focus-visible:ring-indigo-500"
          />
          <p className="text-xs text-muted-foreground">
            The number tenants dial via &ldquo;Call GezaLink&rdquo; on high-value listings. Leave blank to use the app fallback.
          </p>
        </div>

        <div className="space-y-2">
          <label htmlFor="company_whatsapp" className="block text-sm font-medium text-muted-foreground">Company WhatsApp</label>
          <Input
            id="company_whatsapp"
            type="text"
            placeholder="e.g. +251911234567 or wa.me/..."
            value={companyWhatsapp}
            onChange={(e) => setCompanyWhatsapp(e.target.value)}
            className="bg-background border-border text-foreground focus-visible:ring-indigo-500"
          />
          <p className="text-xs text-muted-foreground">
            The number or link used for the WhatsApp button on high-value listings.
          </p>
        </div>

        <div className="space-y-2">
          <label htmlFor="company_telegram" className="block text-sm font-medium text-muted-foreground">Company Telegram</label>
          <Input
            id="company_telegram"
            type="text"
            placeholder="e.g. t.me/GezalinkSupport or @username"
            value={companyTelegram}
            onChange={(e) => setCompanyTelegram(e.target.value)}
            className="bg-background border-border text-foreground focus-visible:ring-indigo-500"
          />
          <p className="text-xs text-muted-foreground">
            The username or link used for the Telegram button on high-value listings.
          </p>
        </div>

        {isSuperAdmin && (
        <>
        <div className="space-y-2">
          <label htmlFor="anti_leakage" className="block text-sm font-medium text-muted-foreground">Anti-Leakage Threshold (ETB)</label>
          <div className="relative">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground text-sm">ETB</span>
            <Input
              id="anti_leakage"
              type="number"
              step="0.01"
              required
              value={antiLeakage}
              onChange={(e) => setAntiLeakage(e.target.value)}
              className="pl-12 bg-background border-border text-foreground focus-visible:ring-indigo-500"
            />
          </div>
          <p className="text-xs text-muted-foreground">
            Listings priced at or above this threshold will have direct contact links hidden to enforce platform capture.
          </p>
          {thresholdChanged && (
            <div className="flex items-start gap-2 rounded-md border border-amber-500/20 bg-amber-500/10 p-3 text-xs text-amber-400">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>
                This applies only to newly published listings. Existing listings keep their current
                classification — use <strong>Re-classify all listings</strong> below to override.
              </span>
            </div>
          )}
        </div>

        <div className="space-y-2">
          <label htmlFor="company_commission" className="block text-sm font-medium text-muted-foreground">Company Commission Percentage</label>
          <div className="relative">
            <Input
              id="company_commission"
              type="number"
              step="0.01"
              required
              value={companyCommission}
              onChange={(e) => setCompanyCommission(e.target.value)}
              className="pr-12 bg-background border-border text-foreground focus-visible:ring-indigo-500"
            />
            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground text-sm">%</span>
          </div>
          <p className="text-xs text-muted-foreground">
            The base platform commission percentage applied to closed deals.
          </p>
        </div>

        <div className="space-y-2">
          <label htmlFor="boost_cap" className="block text-sm font-medium text-muted-foreground">Featured Boost Cap (per subcity)</label>
          <Input
            id="boost_cap"
            type="number"
            step="1"
            min="0"
            required
            value={boostCap}
            onChange={(e) => setBoostCap(e.target.value)}
            className="bg-background border-border text-foreground focus-visible:ring-indigo-500"
          />
          <p className="text-xs text-muted-foreground">
            Maximum number of concurrently boosted listings allowed in a single subcity&apos;s Featured section. Set to 0 to disable boosting entirely.
          </p>
        </div>
        </>
        )}
      </div>

      <div className="flex justify-end pt-4 border-t border-border">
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

    {isSuperAdmin && (
      <div className="p-6 border border-amber-500/20 bg-amber-500/5 rounded-xl space-y-3">
        <div className="flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 text-amber-400" />
          <h3 className="text-sm font-semibold text-foreground">Re-classify all listings</h3>
        </div>
        <p className="text-xs text-muted-foreground">
          Recompute every published listing&apos;s high-value classification against the current
          threshold. This overrides the frozen publication-time classification and is irreversible per
          listing. Requires password re-entry.
        </p>
        {reclassMsg && (
          <p className={`text-xs ${reclassMsg.type === 'success' ? 'text-emerald-400' : 'text-red-400'}`}>
            {reclassMsg.text}
          </p>
        )}
        <Button
          type="button"
          variant="outline"
          className="border-amber-500/40 text-amber-400 hover:bg-amber-500/10"
          onClick={() => { setReclassMsg(null); setReauthOpen(true); }}
        >
          Re-classify all listings
        </Button>
      </div>
    )}

    <PasswordReentryDialog
      open={reauthOpen}
      onOpenChange={setReauthOpen}
      title="Re-classify all listings"
      description="Re-enter your password to recompute every listing's high-value classification against the current threshold."
      confirmLabel="Re-classify"
      onConfirmed={async () => {
        const res = await reclassifyAllListings();
        if (res.error) throw new Error(res.error.message);
        setReclassMsg({ text: `Re-classified ${res.data!.updated} of ${res.data!.scanned} listings.`, type: 'success' });
      }}
    />
    </div>
  );
}
