'use client';

import React, { useState } from 'react';
import { updateSystemConfig } from '@Gezalink/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Loader2 } from 'lucide-react';

export interface SystemConfigFormProps {
  initialConfig: {
    offer_counter_cap: number;
    offer_response_hours: number;
    spot_check_rate: number;
    vat_rate: number;
    free_window_duration_days: number;
    premium_slots_per_page: number;
    featured_slots_per_city: number;
    reveal_daily_limit: number;
    call_center_phone: string | null;
    company_whatsapp: string | null;
    company_telegram: string | null;
  };
  /** Drives which fields are editable (`settings.manage`: Admin only). */
  role: string;
}

type SettingKey = 'offer_counter_cap' | 'offer_response_hours' | 'spot_check_rate' | 'vat_rate' | 'free_window_duration_days' | 'premium_slots_per_page' | 'featured_slots_per_city' | 'reveal_daily_limit';

const SETTING_FIELDS: Array<{ key: SettingKey; label: string; help: string; step?: string }> = [
  { key: 'offer_counter_cap', label: 'Counter-offers per side (1 to 50)', help: 'How many times the seeker, and separately the lister, may counter one offer before it must be accepted, declined or left to expire.' },
  { key: 'offer_response_hours', label: 'Offer response time, hours (1 to 720)', help: 'How long an open offer waits for the other side\'s move. After this the offer expires and both sides are told in the thread.' },
  { key: 'spot_check_rate', label: 'Spot-check rate (0 to 1)', help: 'The share of auto-published listings that a moderator reviews afterwards. 0.2 is one in five; 0 turns the sampling off.', step: '0.05' },
  { key: 'vat_rate', label: 'VAT rate (0 to 1)', help: 'Catalog prices include VAT; this is the rate a quote takes out of them. 0.15 is 15%. Each invoice keeps the rate it was issued at.', step: '0.01' },
  { key: 'free_window_duration_days', label: 'Free-window listing duration (days)', help: 'While listing fees are not charged, every listing submitted is given a free slot this long, and goes live for this many days once approved. It has no effect once fees are charged.' },
  { key: 'premium_slots_per_page', label: 'Premium places per search (1 to 10)', help: 'How many listings with a live Premium boost fill the labelled strip at the top of a search. They are chosen from the ones that match the search and rotate every hour.' },
  { key: 'featured_slots_per_city', label: 'Featured places per city (1 to 20)', help: 'How many Featured listings a city carousel shows at a time. A city can run three times this many Featured boosts at once; a boost bought when it is full starts on the first date with room.' },
  { key: 'reveal_daily_limit', label: 'Phone reveals per member per day (1 to 1000)', help: 'How many different listings one signed-in, phone-verified member may "Show phone" on in 24 hours. Asking again for a number already shown today is free. Past the limit they are told to try tomorrow.' },
];

export function SystemConfigForm({ initialConfig, role }: SystemConfigFormProps) {
  const isAdmin = role === 'admin';
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<{ text: string; type: 'success' | 'error' } | null>(null);

  // Operating settings, kept as strings while typing.
  const [settings, setSettings] = useState<Record<SettingKey, string>>(() =>
    Object.fromEntries(SETTING_FIELDS.map((f) => [f.key, String(initialConfig[f.key])])) as Record<SettingKey, string>,
  );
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
