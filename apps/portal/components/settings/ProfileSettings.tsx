'use client';

import React, { useState, useTransition } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  updateSubCityPhone,
  updateSubCityBankDetails,
  clearSubCityBankDetails,
  errorMessage,
} from '@Gezalink/api';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import {
  Dialog, DialogContent, DialogHeader,
  DialogTitle, DialogFooter, DialogDescription,
} from '@/components/ui/dialog';
import {
  Loader2, Phone, Save, MessageCircle, Send,
  Copy, Check, Eye, EyeOff, CreditCard,
  Landmark, User, Trash2, ExternalLink, Lock,
} from 'lucide-react';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function maskAccountNumber(num: string): string {
  if (!num || num.length <= 4) return '••••';
  return '•'.repeat(num.length - 4) + num.slice(-4);
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(value);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  return (
    <button
      onClick={copy}
      title={`Copy ${label}`}
      className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-indigo-400 transition-colors group"
    >
      {copied ? (
        <><Check className="h-3.5 w-3.5 text-emerald-400" /><span className="text-emerald-400">Copied!</span></>
      ) : (
        <><Copy className="h-3.5 w-3.5" /><span className="group-hover:underline">{label}</span></>
      )}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Routing Card
// ---------------------------------------------------------------------------

function RoutingCard({ phone, onPhoneChange }: {
  phone: string;
  onPhoneChange: (p: string) => void;
}) {
  const [saving, startSave] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [activeQr, setActiveQr] = useState<'whatsapp' | 'telegram' | null>(null);
  const [committedPhone, setCommittedPhone] = useState(phone);

  const whatsappLink = committedPhone
    ? `https://wa.me/${committedPhone.replace('+', '')}?text=Hi%2C%20I%27m%20interested%20in%20a%20listing`
    : '';
  const telegramLink = committedPhone ? `https://t.me/${committedPhone}` : '';

  // Extract adminId from the profile — passed via parent
  const handleSave = (adminId: string) => {
    setError(null);
    setSuccess(false);
    startSave(async () => {
      const res = await updateSubCityPhone(adminId, phone);
      if (res.error) {
        setError(errorMessage(res.error));
      } else {
        setCommittedPhone(phone);
        setSuccess(true);
        setTimeout(() => setSuccess(false), 3000);
      }
    });
  };

  return { whatsappLink, telegramLink, saving, error, success, handleSave, activeQr, setActiveQr };
}

// ---------------------------------------------------------------------------
// Main Component
// ---------------------------------------------------------------------------

export function ProfileSettings({ subProfile, actorId }: {
  subProfile: {
    id: string;
    is_active: boolean;
    subcity_phone_number: string | null;
    bank_account_name: string | null;
    bank_account_number: string | null;
    bank_name: string | null;
    profile: { full_name: string; phone_number: string };
    assigned_sub_city: { name: string; city: { name: string } };
  };
  actorId: string;
}) {
  // ── Phone state ──
  const [phone, setPhone] = useState(subProfile.subcity_phone_number ?? '');
  const [committedPhone, setCommittedPhone] = useState(subProfile.subcity_phone_number ?? '');
  const [phoneSaving, startPhoneSave] = useTransition();
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [phoneSuccess, setPhoneSuccess] = useState(false);

  // ── Bank state ──
  const [bankName, setBankName] = useState(subProfile.bank_name ?? '');
  const [bankAccName, setBankAccName] = useState(subProfile.bank_account_name ?? '');
  const [bankAccNum, setBankAccNum] = useState(subProfile.bank_account_number ?? '');
  const [showAccNum, setShowAccNum] = useState(false);
  const [bankSaving, startBankSave] = useTransition();
  const [bankClearing, startBankClear] = useTransition();
  const [bankError, setBankError] = useState<string | null>(null);
  const [bankSuccess, setBankSuccess] = useState(false);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);

  // ── QR modal ──
  const [qrModal, setQrModal] = useState<{ url: string; label: string } | null>(null);

  const whatsappLink = committedPhone
    ? `https://wa.me/${committedPhone.replace('+', '')}?text=Hi%2C%20I%27m%20interested%20in%20a%20listing`
    : '';
  const telegramLink = committedPhone ? `https://t.me/${committedPhone}` : '';

  const handlePhoneSave = () => {
    setPhoneError(null);
    setPhoneSuccess(false);
    startPhoneSave(async () => {
      const res = await updateSubCityPhone(subProfile.id, phone);
      if (res.error) {
        setPhoneError(errorMessage(res.error));
      } else {
        setCommittedPhone(phone);
        setPhoneSuccess(true);
        setTimeout(() => setPhoneSuccess(false), 3000);
      }
    });
  };

  const handleBankSave = () => {
    setBankError(null);
    setBankSuccess(false);
    startBankSave(async () => {
      const res = await updateSubCityBankDetails(subProfile.id, {
        bank_account_name: bankAccName,
        bank_account_number: bankAccNum,
        bank_name: bankName,
      });
      if (res.error) {
        setBankError(errorMessage(res.error));
      } else {
        setBankSuccess(true);
        setTimeout(() => setBankSuccess(false), 3000);
      }
    });
  };

  const handleBankClear = () => {
    startBankClear(async () => {
      await clearSubCityBankDetails(subProfile.id);
      setBankName('');
      setBankAccName('');
      setBankAccNum('');
      setClearConfirmOpen(false);
    });
  };

  const phoneDirty = phone !== committedPhone;
  const bankHasData = !!(subProfile.bank_account_name || subProfile.bank_account_number);

  return (
    <div className="space-y-6">
      {/* ─── Identity Header ─── */}
      <div className="flex items-center gap-4 p-5 rounded-xl bg-gradient-to-r from-indigo-950/60 to-zinc-900 border border-indigo-500/10">
        <div className="h-14 w-14 rounded-full bg-gradient-to-br from-indigo-500 to-cyan-500 flex items-center justify-center text-white text-2xl font-bold shadow-lg shadow-indigo-500/20 shrink-0">
          {subProfile.profile.full_name.charAt(0).toUpperCase()}
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-lg font-semibold text-foreground truncate">{subProfile.profile.full_name}</p>
          <p className="text-sm text-muted-foreground">
            {subProfile.assigned_sub_city.name}, {subProfile.assigned_sub_city.city.name}
          </p>
        </div>
        <Badge
          variant="outline"
          className={subProfile.is_active
            ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20 shrink-0'
            : 'bg-red-500/10 text-red-400 border-red-500/20 shrink-0'
          }
        >
          {subProfile.is_active ? 'Active' : 'Inactive'}
        </Badge>
      </div>

      {/* ─── Phone / Routing Card ─── */}
      <Card className="bg-card border-border shadow-none">
        <CardHeader>
          <CardTitle className="text-base text-foreground flex items-center gap-2">
            <Phone className="h-4 w-4 text-indigo-400" />
            Routing Phone Number
          </CardTitle>
          <CardDescription className="text-muted-foreground">
            Tenant WhatsApp and Telegram lead links route to this number.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="space-y-2 max-w-sm">
            <label className="text-xs font-medium text-muted-foreground">Ethiopian Mobile Number</label>
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground font-mono">+251</span>
              <Input
                value={phone.replace(/^\+251/, '')}
                onChange={e => setPhone('+251' + e.target.value.replace(/[^0-9]/g, ''))}
                placeholder="9xxxxxxxx"
                className="pl-12 bg-background border-border text-foreground focus-visible:ring-indigo-500 font-mono"
                maxLength={9}
              />
            </div>
            <p className="text-xs text-muted-foreground/70">Must start with 9 or 7 (+2519... or +2517...).</p>
            {phoneError && <p className="text-sm text-red-400">{phoneError}</p>}
            {phoneSuccess && <p className="text-sm text-emerald-400">✓ Phone number saved.</p>}
          </div>

          <Button
            onClick={handlePhoneSave}
            disabled={phoneSaving || !phoneDirty}
            className="bg-indigo-600 hover:bg-indigo-700 text-white"
          >
            {phoneSaving ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Save className="h-4 w-4 mr-2" />}
            Save Number
          </Button>

          {committedPhone && (
            <>
              <Separator className="bg-muted" />
              <div>
                <p className="text-xs font-medium text-muted-foreground mb-3">Routing Preview</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {/* WhatsApp */}
                  <div className="p-4 rounded-lg border border-border bg-background/40 space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2 text-emerald-400 font-medium text-sm">
                        <MessageCircle className="h-4 w-4" /> WhatsApp
                      </div>
                      <button
                        onClick={() => setQrModal({ url: whatsappLink, label: 'WhatsApp' })}
                        className="text-muted-foreground/70 hover:text-muted-foreground transition-colors"
                        title="Show QR code"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <p className="text-xs text-muted-foreground break-all font-mono leading-relaxed">{whatsappLink}</p>
                    <div className="flex items-center gap-3">
                      <CopyButton value={whatsappLink} label="Copy link" />
                    </div>
                  </div>
                  {/* Telegram */}
                  <div className="p-4 rounded-lg border border-border bg-background/40 space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2 text-cyan-400 font-medium text-sm">
                        <Send className="h-4 w-4" /> Telegram
                      </div>
                      <button
                        onClick={() => setQrModal({ url: telegramLink, label: 'Telegram' })}
                        className="text-muted-foreground/70 hover:text-muted-foreground transition-colors"
                        title="Show QR code"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <p className="text-xs text-muted-foreground break-all font-mono leading-relaxed">{telegramLink}</p>
                    <div className="flex items-center gap-3">
                      <CopyButton value={telegramLink} label="Copy link" />
                    </div>
                  </div>
                </div>
                <p className="text-xs text-muted-foreground/70 mt-3">
                  These links are injected into the public listing page after a tenant submits a lead (Phase 11).
                </p>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {/* ─── Bank Details Card ─── */}
      <Card className="bg-card border-border shadow-none">
        <CardHeader>
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="text-base text-foreground flex items-center gap-2">
                <CreditCard className="h-4 w-4 text-indigo-400" />
                Bank Details
                <span title="Stored encrypted at rest (pgcrypto)">
                  <Lock className="h-3.5 w-3.5 text-muted-foreground/70 ml-1" />
                </span>
              </CardTitle>
              <CardDescription className="text-muted-foreground">
                Payout destination. Stored encrypted at rest via pgcrypto. Shown masked in the UI.
              </CardDescription>
            </div>
            {bankHasData && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setClearConfirmOpen(true)}
                className="text-red-400 hover:text-red-300 hover:bg-red-400/10 text-xs"
              >
                <Trash2 className="h-3.5 w-3.5 mr-1" /> Clear
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground flex items-center gap-1.5">
                <Landmark className="h-3 w-3" /> Bank Name
              </label>
              <Input
                value={bankName}
                onChange={e => setBankName(e.target.value)}
                placeholder="e.g. Commercial Bank of Ethiopia"
                className="bg-background border-border text-foreground focus-visible:ring-indigo-500"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground flex items-center gap-1.5">
                <User className="h-3 w-3" /> Account Holder Name
              </label>
              <Input
                value={bankAccName}
                onChange={e => setBankAccName(e.target.value)}
                placeholder="Full name as on account"
                className="bg-background border-border text-foreground focus-visible:ring-indigo-500"
              />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <label className="text-xs font-medium text-muted-foreground">Account Number</label>
              <div className="relative">
                <Input
                  value={showAccNum ? bankAccNum : (bankAccNum ? maskAccountNumber(bankAccNum) : '')}
                  onChange={e => showAccNum && setBankAccNum(e.target.value)}
                  onFocus={() => setShowAccNum(true)}
                  onBlur={() => setShowAccNum(false)}
                  placeholder="Account number"
                  className="bg-background border-border text-foreground focus-visible:ring-indigo-500 pr-10 font-mono"
                />
                <button
                  type="button"
                  onClick={() => setShowAccNum(v => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-muted-foreground"
                >
                  {showAccNum ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              {bankAccNum && !showAccNum && (
                <div className="flex items-center gap-3 mt-1">
                  <CopyButton value={bankAccNum} label="Copy full number" />
                </div>
              )}
            </div>
          </div>

          {bankError && <p className="text-sm text-red-400">{bankError}</p>}
          {bankSuccess && <p className="text-sm text-emerald-400">✓ Bank details saved securely.</p>}

          <Button
            onClick={handleBankSave}
            disabled={bankSaving}
            className="bg-indigo-600 hover:bg-indigo-700 text-white"
          >
            {bankSaving ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Save className="h-4 w-4 mr-2" />}
            Save Bank Details
          </Button>
        </CardContent>
      </Card>

      {/* ─── QR Code Modal ─── */}
      <Dialog open={!!qrModal} onOpenChange={() => setQrModal(null)}>
        <DialogContent className="bg-background border-border text-foreground max-w-xs">
          <DialogHeader>
            <DialogTitle>{qrModal?.label} QR Code</DialogTitle>
            <DialogDescription className="text-muted-foreground">
              Scan with a phone to open the link directly.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col items-center gap-4 py-4">
            {qrModal && (
              <div className="p-4 bg-white rounded-xl">
                <QRCodeSVG
                  value={qrModal.url}
                  size={200}
                  level="M"
                  bgColor="#ffffff"
                  fgColor="#09090b"
                />
              </div>
            )}
            {qrModal && (
              <div className="w-full">
                <p className="text-xs text-muted-foreground break-all text-center font-mono leading-relaxed">
                  {qrModal.url}
                </p>
                <div className="flex justify-center mt-2">
                  <CopyButton value={qrModal.url} label="Copy link" />
                </div>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* ─── Bank Clear Confirm Modal ─── */}
      <Dialog open={clearConfirmOpen} onOpenChange={setClearConfirmOpen}>
        <DialogContent className="bg-background border-border text-foreground">
          <DialogHeader>
            <DialogTitle className="text-red-400">Clear Bank Details</DialogTitle>
            <DialogDescription className="text-muted-foreground">
              This will permanently remove all saved bank details. Payout requests will require re-entry. Are you sure?
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setClearConfirmOpen(false)} className="text-muted-foreground">
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={handleBankClear}
              disabled={bankClearing}
              className="bg-red-600 hover:bg-red-700"
            >
              {bankClearing && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
              Clear Details
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
