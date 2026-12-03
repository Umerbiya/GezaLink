'use client';

import React, { useState } from 'react';
import { updateSystemConfig } from '@Gezalink/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Loader2 } from 'lucide-react';

export interface SystemConfigFormProps {
  initialConfig: {
    boost_cap_per_subcity: number;
    offer_counter_cap: number;
    spot_check_rate: number;
    vat_rate: number;
    free_window_duration_days: number;
    call_center_phone: string | null;
    company_whatsapp: string | null;
    company_telegram: string | null;
  };
  /** Drives which fields are editable (`settings.manage`: Admin only). */
  role: string;
}

type SettingKey = 'offer_counter_cap' | 'spot_check_rate' | 'vat_rate' | 'free_window_duration_days';

const SETTING_FIELDS: Array<{ key: SettingKey; label: string; help: string; step?: string }> = [
  { key: 'offer_counter_cap', label: 'Counter-offer rounds', help: 'Maximum counters on one offer before it must be accepted or declined.' },
  { key: 'spot_check_rate', label: 'Spot-check rate (0 to 1)', help: 'The share of auto-published listings that a moderator reviews afterwards. 0.2 is one in five; 0 turns the sampling off.', step: '0.05' },
  { key: 'vat_rate', label: 'VAT rate (0 to 1)', help: 'Catalog prices include VAT; this is the rate a quote takes out of them. 0.15 is 15%. Each invoice keeps the rate it was issued at.', step: '0.01' },
  { key: 'free_window_duration_days', label: 'Free-window listing duration (days)', help: 'While listing fees are not charged, every listing submitted is given a free slot this long, and goes live for this many days once approved. It has no effect once fees are charged.' },
];

export function SystemConfigForm({ initialConfig, role }: SystemConfigFormProps) {
  const isAdmin = role === 'admin';
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<{ text: string; type: 'success' | 'error' } | null>(null);

  // Operating settings, kept as strings while typing.
  const [settings, setSettings] = useState<Record<SettingKey, string>>(() =>
    Object.fromEntries(SETTING_FIELDS.map((f) => [f.key, String(initialConfig[f.key])])) as Record<SettingKey, string>,
  );
  const [boostCap, setBoostCap] = useState(String(initialConfig.boost_cap_per_subcity));
  const [companyPhone, setCompanyPhone] = useState(initialConfig.call_center_phone ?? '');
  const [companyWhatsapp, setCompanyWhatsapp] = useState(initialConfig.company_whatsapp ?? '');
  const [companyTelegram, setCompanyTelegram] = useState(initialConfig.company_telegram ?? '');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setMessage(null);

    try {
      const { error } = await updateSystemConfig({
        call_center_phone: companyPhone.trim() || null,
        company_whatsapp: companyWhatsapp.trim() || null,
        company_telegram: companyTelegram.trim() || null,
        // `settings.manage` is Admin only; the action ignores these for other roles, so we only send them when editable.
        ...(isAdmin && {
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

        {isAdmin && (
        <>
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

    </div>
  );
}
