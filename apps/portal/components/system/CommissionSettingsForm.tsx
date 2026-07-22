'use client';

import React, { useState, useTransition } from 'react';
import { updateCommissionSetting, logFailedCommissionAttempt, errorMessage } from '@Gezalink/api';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { History, Save, XCircle } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';

const SOURCE_LABELS: Record<string, string> = {
  owner_self_listed: 'Owner Self-Listed',
  subcity_admin_sourced: 'SubCity Admin Sourced',
  standard_broker_sourced: 'Standard Broker Sourced',
  premium_broker_sourced: 'Premium Broker Sourced',
};

export function CommissionSettingCard({
  source,
  setting,
  logs
}: {
  source: string,
  setting: any,
  logs: any[]
}) {
  const [isPending, startTransition] = useTransition();
  const [saveError, setSaveError] = useState<string | null>(null);
  const [values, setValues] = useState({
    broker_share_percentage: setting?.broker_share_percentage || '0',
    subcity_admin_share_percentage: setting?.subcity_admin_share_percentage || '0',
    city_admin_share_percentage: setting?.city_admin_share_percentage || '0',
    company_share_percentage: setting?.company_share_percentage || '0',
  });

  const b = parseFloat(values.broker_share_percentage) || 0;
  const s = parseFloat(values.subcity_admin_share_percentage) || 0;
  const c = parseFloat(values.city_admin_share_percentage) || 0;
  const o = parseFloat(values.company_share_percentage) || 0;
  const total = b + s + c + o;

  const isValid = Math.abs(total - 100) < 0.001;

  const handleSave = () => {
    setSaveError(null);
    if (!isValid) {
      startTransition(async () => {
        // Log the failed attempt to AuditLog as per spec
        await logFailedCommissionAttempt(source, values);
      });
      return;
    }

    startTransition(async () => {
      const res = await updateCommissionSetting(source, values);
      if (res?.error) {
        setSaveError(errorMessage(res.error));
      }
    });
  };

  return (
    <Card className="bg-card border-border shadow-none">
      <CardHeader className="border-b border-border pb-4">
        <div className="flex items-center justify-between">
          <div>
            <CardTitle className="text-lg text-foreground">{SOURCE_LABELS[source] || source}</CardTitle>
            <CardDescription className="text-muted-foreground mt-1">Configure splits for this listing source.</CardDescription>
          </div>
          <Dialog>
            <DialogTrigger render={<Button variant="ghost" size="icon" className="text-muted-foreground hover:text-indigo-400 hover:bg-indigo-400/10" title="Version History" />}>
              <History className="h-5 w-5" />
            </DialogTrigger>
            <DialogContent className="bg-card border-border text-foreground sm:max-w-md">
              <DialogHeader>
                <DialogTitle>Audit Logs: {SOURCE_LABELS[source]}</DialogTitle>
              </DialogHeader>
              <div className="space-y-4 max-h-[60vh] overflow-y-auto pr-2">
                {logs.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No previous changes found.</p>
                ) : (
                  logs.map((log) => (
                    <div key={log.id} className="text-sm border-b border-border pb-3 last:border-0 last:pb-0">
                      <div className="flex justify-between items-center mb-2">
                        <span className="font-medium text-muted-foreground">{log.actor.full_name}</span>
                        <span className="text-xs text-muted-foreground">{new Date(log.created_at).toLocaleString()}</span>
                      </div>
                      <div className="bg-background p-2 rounded text-xs font-mono text-muted-foreground space-y-1">
                        <div>Broker: {log.new_value.broker_share_percentage}%</div>
                        <div>SubCity: {log.new_value.subcity_admin_share_percentage}%</div>
                        <div>City: {log.new_value.city_admin_share_percentage}%</div>
                        <div>Company: {log.new_value.company_share_percentage}%</div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </DialogContent>
          </Dialog>
        </div>
      </CardHeader>
      <CardContent className="pt-6 space-y-4">
        {saveError && (
          <div className="flex items-start gap-2 rounded-lg border border-destructive/20 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <p>{saveError}</p>
          </div>
        )}
        <div className="grid grid-cols-2 gap-4">
          <div className="space-y-2">
            <label className="text-xs font-medium text-muted-foreground">Broker Share (%)</label>
            <Input
              type="number"
              step="0.01"
              value={values.broker_share_percentage}
              onChange={e => setValues({ ...values, broker_share_percentage: e.target.value })}
              className="bg-background border-border text-foreground"
            />
          </div>
          <div className="space-y-2">
            <label className="text-xs font-medium text-muted-foreground">SubCity Admin Share (%)</label>
            <Input
              type="number"
              step="0.01"
              value={values.subcity_admin_share_percentage}
              onChange={e => setValues({ ...values, subcity_admin_share_percentage: e.target.value })}
              className="bg-background border-border text-foreground"
            />
          </div>
          <div className="space-y-2">
            <label className="text-xs font-medium text-muted-foreground">City Admin Share (%)</label>
            <Input
              type="number"
              step="0.01"
              value={values.city_admin_share_percentage}
              onChange={e => setValues({ ...values, city_admin_share_percentage: e.target.value })}
              className="bg-background border-border text-foreground"
            />
          </div>
          <div className="space-y-2">
            <label className="text-xs font-medium text-muted-foreground">Company Share (%)</label>
            <Input
              type="number"
              step="0.01"
              value={values.company_share_percentage}
              onChange={e => setValues({ ...values, company_share_percentage: e.target.value })}
              className="bg-background border-border text-foreground"
            />
          </div>
        </div>

        <div className="pt-4 flex flex-col items-end gap-3 border-t border-border">
          {!isValid && (
            <div className="w-full text-right">
              <p className="text-sm text-destructive font-medium">
                Percentages must sum to 100%. Current sum: {total.toFixed(2)}%.
              </p>
            </div>
          )}
          <div className="flex w-full items-center justify-between">
            <div className="flex items-center gap-3">
              <span className="text-sm text-muted-foreground">Total Sum:</span>
              <Badge variant="outline" className={`font-mono text-base px-3 py-1 ${isValid ? 'bg-emerald-500/10 text-emerald-600 border-emerald-500/20 dark:text-emerald-400' : 'bg-red-500/10 text-red-600 border-red-500/20 dark:text-red-400 animate-pulse'}`}>
                {total.toFixed(2)}%
              </Badge>
            </div>
            <Button
              onClick={handleSave}
              disabled={isPending}
              className={isValid
                ? "bg-indigo-600 hover:bg-indigo-700 text-white"
                : "bg-red-600/20 text-red-600 dark:text-red-400 hover:bg-red-600/30"}
            >
              {isPending ? 'Saving...' : <><Save className="h-4 w-4 mr-2" /> Save Settings</>}
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

export function CommissionSettingsForm({
  settingsMap,
  logsMap
}: {
  settingsMap: Record<string, any>,
  logsMap: Record<string, any[]>
}) {
  const sources = [
    'owner_self_listed',
    'subcity_admin_sourced',
    'standard_broker_sourced',
    'premium_broker_sourced'
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">Commission Settings</h1>
        <p className="text-sm text-muted-foreground">Configure exact percentage splits for different listing origin types. Total must equal exactly 100.00%.</p>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {sources.map(source => (
          <CommissionSettingCard
            key={source}
            source={source}
            setting={settingsMap[source]}
            logs={logsMap[source] || []}
          />
        ))}
      </div>
    </div>
  );
}
