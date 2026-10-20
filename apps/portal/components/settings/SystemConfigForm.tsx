'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { updateSystemConfig, reclassifyAllListings } from '@Gezalink/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { PasswordReentryDialog } from '@/components/security/PasswordReentryDialog';
import { Loader2, AlertTriangle } from 'lucide-react';

export interface SystemConfigFormProps {
  initialConfig: {
    anti_leakage_threshold_etb: string;
    boost_cap_per_subcity: number;
    offer_reminder_hours: number;
    offer_ghost_hours: number;
    ghost_exit_calls: number;
    ghost_exit_days: number;
    offer_counter_cap: number;
    reserve_ttl_hours: number;
    lease_renewal_lead_days: number;
    requirement_budget_band_pct: number;
    variance_tolerance_pct: string;
    call_center_phone: string | null;
    company_whatsapp: string | null;
    company_telegram: string | null;
  };
  /** Drives which fields are editable. Only super_admin may edit financial knobs. */
  role: string;
}

type SettingKey =
  | 'offer_reminder_hours' | 'offer_ghost_hours' | 'ghost_exit_calls' | 'ghost_exit_days'
  | 'offer_counter_cap' | 'reserve_ttl_hours' | 'lease_renewal_lead_days'
  | 'requirement_budget_band_pct' | 'variance_tolerance_pct';

const SETTING_FIELDS: Array<{ key: SettingKey; label: string; help: string; step?: string }> = [
  { key: 'offer_reminder_hours', label: 'Offer reminder (hours)', help: 'An idle offer turn gets an SMS reminder after this long.' },
  { key: 'offer_ghost_hours', label: 'Offer goes quiet after (hours)', help: 'An idle offer turn is marked ghost after this long. Must be later than the reminder.' },
  { key: 'ghost_exit_calls', label: 'Calls that end a ghost offer', help: 'Logged call attempts after which a ghost offer expires.' },
  { key: 'ghost_exit_days', label: 'Days in ghost that end an offer', help: 'A ghost offer expires after this many days, calls or not.' },
  { key: 'offer_counter_cap', label: 'Counter-offer rounds', help: 'Maximum counters on one offer before it must be accepted or declined.' },
  { key: 'reserve_ttl_hours', label: 'Reserve window (hours)', help: 'How long a signed agreement holds a single-unit listing (and the length of an extension).' },
  { key: 'lease_renewal_lead_days', label: 'Lease renewal lead (days)', help: 'Renewal reminders are due this many days before a lease ends. Applies to leases created from now on.' },
  { key: 'requirement_budget_band_pct', label: 'Requirement budget band (±%)', help: 'Budget range of a requirement created from a listing inquiry, around the listing price.' },
  { key: 'variance_tolerance_pct', label: 'Agreed-amount variance tolerance (%)', help: 'A deal whose closing price differs from the signed paper by more than this needs a City Admin variance approval before it can be verified.', step: '0.01' },
];

export function SystemConfigForm({ initialConfig, role }: SystemConfigFormProps) {
  const isSuperAdmin = role === 'super_admin';
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<{ text: string; type: 'success' | 'error' } | null>(null);

  const [antiLeakage, setAntiLeakage] = useState(initialConfig.anti_leakage_threshold_etb);
  // P4.5: operating settings, kept as strings while typing.
  const [settings, setSettings] = useState<Record<SettingKey, string>>(() =>
    Object.fromEntries(SETTING_FIELDS.map((f) => [f.key, String(initialConfig[f.key])])) as Record<SettingKey, string>,
  );
  const [boostCap, setBoostCap] = useState(String(initialConfig.boost_cap_per_subcity));
  const [companyPhone, setCompanyPhone] = useState(initialConfig.call_center_phone ?? '');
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
        call_center_phone: companyPhone.trim() || null,
        company_whatsapp: companyWhatsapp.trim() || null,
        company_telegram: companyTelegram.trim() || null,
        // Financial settings are super_admin-only; the action ignores them for
        // other roles, so we only send them when editable.
        ...(isSuperAdmin && {
          anti_leakage_threshold_etb: antiLeakage,
          boost_cap_per_subcity: Number(boostCap),
          settings: Object.fromEntries(SETTING_FIELDS.map((f) => [f.key, Number(settings[f.key])])),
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
            value={companyPhone}
            onChange={(e) => setCompanyPhone(e.target.value)}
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

        <div className="rounded-md border border-border bg-background/50 p-3 text-xs text-muted-foreground">
          Commission rates are not set here. Every deal&apos;s commission comes from the versioned rules on the{' '}
          <Link href="/admin/commission/rules" className="font-medium text-indigo-400 underline underline-offset-2">Commission rules</Link> page.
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

        <div className="space-y-4 border-t border-border pt-4">
          <h3 className="text-sm font-semibold text-foreground">Operating settings</h3>
          {SETTING_FIELDS.map((f) => (
            <div key={f.key} className="space-y-2">
              <label htmlFor={f.key} className="block text-sm font-medium text-muted-foreground">{f.label}</label>
              <Input
                id={f.key}
                type="number"
                step={f.step ?? '1'}
                min="0"
                required
                value={settings[f.key]}
                onChange={(e) => setSettings((prev) => ({ ...prev, [f.key]: e.target.value }))}
                className="bg-background border-border text-foreground focus-visible:ring-indigo-500"
              />
              <p className="text-xs text-muted-foreground">{f.help}</p>
            </div>
          ))}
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
