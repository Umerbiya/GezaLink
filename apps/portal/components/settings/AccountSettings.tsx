'use client';

import React, { useState, useTransition } from 'react';
import {
  updateMyProfile,
  updateMyNotificationPrefs,
  changeMyPassword,
  errorMessage,
} from '@Gezalink/api';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import { PasswordReentryDialog } from '@/components/security/PasswordReentryDialog';
import {
  Loader2, Save, User, Phone, Mail, Bell, KeyRound, ShieldCheck,
} from 'lucide-react';

type NotificationPrefs = {
  push_enabled?: boolean;
  listings?: boolean;
  deals?: boolean;
  showings?: boolean;
  account?: boolean;
};

export interface AccountData {
  id: string;
  role: string;
  full_name: string;
  phone_number: string | null;
  avatar_url: string | null;
  email: string | null;
  assignment_status: string;
  notification_prefs: NotificationPrefs;
}

function StatusNote({ error, success, successMsg }: { error: string | null; success: boolean; successMsg: string }) {
  if (error) return <p className="text-sm text-red-400">{error}</p>;
  if (success) return <p className="text-sm text-emerald-400">✓ {successMsg}</p>;
  return null;
}

// ---------------------------------------------------------------------------
// Profile (name + phone)
// ---------------------------------------------------------------------------

function ProfileCard({ account }: { account: AccountData }) {
  const [fullName, setFullName] = useState(account.full_name);
  const [phone, setPhone] = useState(account.phone_number ?? '');
  const [saving, startSave] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  const dirty = fullName !== account.full_name || phone !== (account.phone_number ?? '');

  const handleSave = () => {
    setError(null);
    setSuccess(false);
    startSave(async () => {
      const res = await updateMyProfile({ full_name: fullName, phone_number: phone });
      if (res.error) setError(errorMessage(res.error));
      else {
        setSuccess(true);
        setTimeout(() => setSuccess(false), 3000);
      }
    });
  };

  return (
    <Card className="bg-card border-border shadow-none">
      <CardHeader>
        <CardTitle className="text-base text-foreground flex items-center gap-2">
          <User className="h-4 w-4 text-indigo-400" /> Profile
        </CardTitle>
        <CardDescription className="text-muted-foreground">
          Your display name and contact phone number.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground flex items-center gap-1.5">
              <User className="h-3 w-3" /> Full Name
            </label>
            <Input
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Your full name"
              className="bg-background border-border text-foreground focus-visible:ring-indigo-500"
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground flex items-center gap-1.5">
              <Phone className="h-3 w-3" /> Phone Number
            </label>
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground font-mono">+251</span>
              <Input
                value={phone.replace(/^\+251/, '')}
                onChange={(e) => setPhone('+251' + e.target.value.replace(/[^0-9]/g, ''))}
                placeholder="9xxxxxxxx"
                maxLength={9}
                className="pl-12 bg-background border-border text-foreground focus-visible:ring-indigo-500 font-mono"
              />
            </div>
          </div>
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-medium text-muted-foreground flex items-center gap-1.5">
            <Mail className="h-3 w-3" /> Email (sign-in)
          </label>
          <Input
            value={account.email ?? '—'}
            disabled
            className="bg-muted/30 border-border text-muted-foreground"
          />
          <p className="text-xs text-muted-foreground/70">
            Your sign-in email is managed by an administrator and can&apos;t be changed here.
          </p>
        </div>

        <StatusNote error={error} success={success} successMsg="Profile saved." />

        <Button
          onClick={handleSave}
          disabled={saving || !dirty}
          className="bg-indigo-600 hover:bg-indigo-700 text-white"
        >
          {saving ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Save className="h-4 w-4 mr-2" />}
          Save Profile
        </Button>
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Notification preferences
// ---------------------------------------------------------------------------

const CATEGORIES: { key: keyof NotificationPrefs; label: string; hint: string }[] = [
  { key: 'listings', label: 'Listings', hint: 'Approvals, boosts, and lifecycle changes.' },
  { key: 'deals', label: 'Deals & Payouts', hint: 'Closures, commission claims, and settlements.' },
  { key: 'showings', label: 'Showings', hint: 'Scheduling, confirmations, and reminders.' },
  { key: 'account', label: 'Account & Security', hint: 'Assignment and access changes.' },
];

function NotificationsCard({ account }: { account: AccountData }) {
  // Missing/undefined means enabled (mirrors the push layer default).
  const initial: NotificationPrefs = {
    push_enabled: account.notification_prefs?.push_enabled !== false,
    listings: account.notification_prefs?.listings !== false,
    deals: account.notification_prefs?.deals !== false,
    showings: account.notification_prefs?.showings !== false,
    account: account.notification_prefs?.account !== false,
  };
  const [prefs, setPrefs] = useState<NotificationPrefs>(initial);
  const [saving, startSave] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  const set = (key: keyof NotificationPrefs, value: boolean) =>
    setPrefs((p) => ({ ...p, [key]: value }));

  const handleSave = () => {
    setError(null);
    setSuccess(false);
    startSave(async () => {
      const res = await updateMyNotificationPrefs(prefs);
      if (res.error) setError(errorMessage(res.error));
      else {
        setSuccess(true);
        setTimeout(() => setSuccess(false), 3000);
      }
    });
  };

  const master = prefs.push_enabled !== false;

  return (
    <Card className="bg-card border-border shadow-none">
      <CardHeader>
        <CardTitle className="text-base text-foreground flex items-center gap-2">
          <Bell className="h-4 w-4 text-indigo-400" /> Notifications
        </CardTitle>
        <CardDescription className="text-muted-foreground">
          Choose which notifications you receive.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-sm font-medium text-foreground">All notifications</p>
            <p className="text-xs text-muted-foreground">Master switch — turn everything off.</p>
          </div>
          <Switch checked={master} onCheckedChange={(v) => set('push_enabled', v)} />
        </div>

        <Separator className="bg-muted" />

        <div className="space-y-3">
          {CATEGORIES.map((c) => (
            <div key={c.key} className="flex items-center justify-between">
              <div>
                <p className="text-sm font-medium text-foreground">{c.label}</p>
                <p className="text-xs text-muted-foreground">{c.hint}</p>
              </div>
              <Switch
                checked={master && prefs[c.key] !== false}
                disabled={!master}
                onCheckedChange={(v) => set(c.key, v)}
              />
            </div>
          ))}
        </div>

        <StatusNote error={error} success={success} successMsg="Preferences saved." />

        <Button
          onClick={handleSave}
          disabled={saving}
          className="bg-indigo-600 hover:bg-indigo-700 text-white"
        >
          {saving ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Save className="h-4 w-4 mr-2" />}
          Save Preferences
        </Button>
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Security: password change + 2FA status
// ---------------------------------------------------------------------------

function SecurityCard() {
  const [newPassword, setNewPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [reauthOpen, setReauthOpen] = useState(false);

  const canSubmit = newPassword.length >= 8 && newPassword === confirm;

  const openReauth = () => {
    setError(null);
    setSuccess(false);
    if (newPassword.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirm) {
      setError('Passwords do not match.');
      return;
    }
    setReauthOpen(true);
  };

  return (
    <Card className="bg-card border-border shadow-none">
      <CardHeader>
        <CardTitle className="text-base text-foreground flex items-center gap-2">
          <KeyRound className="h-4 w-4 text-indigo-400" /> Security
        </CardTitle>
        <CardDescription className="text-muted-foreground">
          Change your password and review your sign-in protection.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="flex items-center justify-between rounded-lg border border-border bg-background/40 p-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-emerald-400" />
            <div>
              <p className="text-sm font-medium text-foreground">Two-factor authentication</p>
              <p className="text-xs text-muted-foreground">Every sign-in requires a one-time code sent to your email.</p>
            </div>
          </div>
          <Badge variant="outline" className="bg-emerald-500/10 text-emerald-400 border-emerald-500/20 shrink-0">
            Email OTP · On
          </Badge>
        </div>

        <Separator className="bg-muted" />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">New Password</label>
            <Input
              type="password"
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="At least 8 characters"
              className="bg-background border-border text-foreground focus-visible:ring-indigo-500"
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">Confirm Password</label>
            <Input
              type="password"
              autoComplete="new-password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              placeholder="Re-enter new password"
              className="bg-background border-border text-foreground focus-visible:ring-indigo-500"
            />
          </div>
        </div>

        <StatusNote error={error} success={success} successMsg="Password changed." />

        <Button
          onClick={openReauth}
          disabled={!canSubmit}
          className="bg-indigo-600 hover:bg-indigo-700 text-white"
        >
          <KeyRound className="h-4 w-4 mr-2" /> Change Password
        </Button>
      </CardContent>

      <PasswordReentryDialog
        open={reauthOpen}
        onOpenChange={setReauthOpen}
        title="Confirm your current password"
        description="Re-enter your current password to set a new one."
        confirmLabel="Change password"
        onConfirmed={async () => {
          const res = await changeMyPassword(newPassword);
          if (res.error) throw new Error(errorMessage(res.error));
          setNewPassword('');
          setConfirm('');
          setSuccess(true);
          setTimeout(() => setSuccess(false), 3000);
        }}
      />
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

export function AccountSettings({ account }: { account: AccountData }) {
  return (
    <div className="space-y-6">
      <ProfileCard account={account} />
      <NotificationsCard account={account} />
      <SecurityCard />
    </div>
  );
}
