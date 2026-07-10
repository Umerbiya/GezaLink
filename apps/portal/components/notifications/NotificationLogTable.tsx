'use client';

import React, { useState, useTransition } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  Bell,
  RefreshCcw,
  CheckCircle2,
  XCircle,
  Clock,
  AlertTriangle,
  Loader2,
  Filter,
  Download,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { retryNotification } from '@Gezalink/api';

type NotificationLog = {
  id: string;
  channel: string;
  template: string;
  recipient: string;
  status: string;
  sent_at: string | null;
  failed_at: string | null;
  failure_reason: string | null;
  provider_message_id: string | null;
  retry_count: number;
  alert_sent: boolean;
  entity_type: string | null;
  entity_id: string | null;
  created_at: string;
};

const STATUS_CONFIG: Record<string, { label: string; className: string; Icon: React.FC<{ className?: string }> }> = {
  queued: {
    label: 'Queued',
    className: 'bg-amber-500/10 text-amber-400 border-amber-500/20',
    Icon: ({ className }) => <Clock className={className} />,
  },
  sent: {
    label: 'Sent',
    className: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20',
    Icon: ({ className }) => <CheckCircle2 className={className} />,
  },
  delivered: {
    label: 'Delivered',
    className: 'bg-indigo-500/10 text-indigo-400 border-indigo-500/20',
    Icon: ({ className }) => <CheckCircle2 className={className} />,
  },
  failed: {
    label: 'Failed',
    className: 'bg-red-500/10 text-red-400 border-red-500/20',
    Icon: ({ className }) => <XCircle className={className} />,
  },
};

const CHANNEL_BADGE: Record<string, string> = {
  sms: 'bg-sky-500/10 text-sky-400 border-sky-500/20',
  telegram: 'bg-blue-500/10 text-blue-400 border-blue-500/20',
  whatsapp: 'bg-green-500/10 text-green-400 border-green-500/20',
  in_app: 'bg-purple-500/10 text-purple-400 border-purple-500/20',
};

const ALL_STATUSES = ['__all__', 'queued', 'sent', 'delivered', 'failed'];
const ALL_CHANNELS = ['__all__', 'sms', 'telegram', 'whatsapp', 'in_app'];

function formatTime(dateStr: string | null) {
  if (!dateStr) return '—';
  return new Date(dateStr).toLocaleString('en-GB', {
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });
}

export function NotificationLogTable({ logs: initialLogs }: { logs: NotificationLog[] }) {
  const [logs, setLogs] = useState(initialLogs);
  const [statusFilter, setStatusFilter] = useState('__all__');
  const [channelFilter, setChannelFilter] = useState('__all__');
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  const filtered = logs.filter((l) => {
    if (statusFilter !== '__all__' && l.status !== statusFilter) return false;
    if (channelFilter !== '__all__' && l.channel !== channelFilter) return false;
    return true;
  });

  const handleRetry = (logId: string) => {
    setRetryingId(logId);
    startTransition(async () => {
      const result = await retryNotification(logId);
      if (result.data?.success) {
        setLogs((prev) =>
          prev.map((l) =>
            l.id === logId
              ? { ...l, status: 'sent', sent_at: new Date().toISOString() }
              : l,
          ),
        );
      }
      setRetryingId(null);
    });
  };

  const handleExport = () => {
    const headers = ['ID', 'Channel', 'Template', 'Recipient', 'Status', 'Sent At', 'Failure Reason', 'Retry Count', 'Created At'];
    const rows = filtered.map((l) => [
      l.id,
      l.channel,
      l.template,
      l.recipient,
      l.status,
      l.sent_at ?? '',
      `"${(l.failure_reason ?? '').replace(/"/g, '""')}"`,
      l.retry_count,
      l.created_at,
    ]);
    const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `Gezalink_notifications_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Summary stats
  const stats = {
    total: logs.length,
    sent: logs.filter((l) => l.status === 'sent' || l.status === 'delivered').length,
    failed: logs.filter((l) => l.status === 'failed').length,
    queued: logs.filter((l) => l.status === 'queued').length,
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground flex items-center gap-2">
            <Bell className="h-6 w-6 text-indigo-500" />
            Notification Log
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Outbound message history — SMS, Telegram, WhatsApp &amp; in-app.
          </p>
        </div>
        <button
          onClick={handleExport}
          className="inline-flex items-center gap-2 rounded-md text-sm font-medium h-10 px-4 bg-muted hover:bg-muted-foreground/20 text-foreground transition-colors"
        >
          <Download className="h-4 w-4" />
          Export CSV
        </button>
      </div>

      {/* Stats strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[
          { label: 'Total', value: stats.total, color: 'text-muted-foreground', bg: 'bg-card' },
          { label: 'Delivered', value: stats.sent, color: 'text-emerald-400', bg: 'bg-emerald-500/5 border border-emerald-500/10' },
          { label: 'Failed', value: stats.failed, color: 'text-red-400', bg: 'bg-red-500/5 border border-red-500/10' },
          { label: 'Queued', value: stats.queued, color: 'text-amber-400', bg: 'bg-amber-500/5 border border-amber-500/10' },
        ].map((s) => (
          <div key={s.label} className={cn('rounded-lg px-4 py-3', s.bg)}>
            <p className="text-xs text-muted-foreground mb-1">{s.label}</p>
            <p className={cn('text-2xl font-bold', s.color)}>{s.value}</p>
          </div>
        ))}
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        <Filter className="h-4 w-4 text-muted-foreground flex-shrink-0" />
        {/* Status filter */}
        <div className="flex flex-wrap gap-1.5">
          {ALL_STATUSES.map((s) => (
            <button
              key={s}
              id={`filter-status-${s}`}
              onClick={() => setStatusFilter(s)}
              className={cn(
                'text-xs px-3 py-1.5 rounded-full border transition-colors',
                statusFilter === s
                  ? 'bg-indigo-500 border-indigo-500 text-white'
                  : 'border-border text-muted-foreground hover:border-muted-foreground/50 hover:text-foreground',
              )}
            >
              {s === '__all__' ? 'All Status' : s.charAt(0).toUpperCase() + s.slice(1)}
            </button>
          ))}
        </div>

        <span className="text-muted-foreground/50">|</span>

        {/* Channel filter */}
        <div className="flex flex-wrap gap-1.5">
          {ALL_CHANNELS.map((c) => (
            <button
              key={c}
              id={`filter-channel-${c}`}
              onClick={() => setChannelFilter(c)}
              className={cn(
                'text-xs px-3 py-1.5 rounded-full border transition-colors',
                channelFilter === c
                  ? 'bg-indigo-500 border-indigo-500 text-white'
                  : 'border-border text-muted-foreground hover:border-muted-foreground/50 hover:text-foreground',
              )}
            >
              {c === '__all__' ? 'All Channels' : c.replace('_', ' ').toUpperCase()}
            </button>
          ))}
        </div>
      </div>

      {/* Table */}
      <Card className="bg-card border-border shadow-none">
        <CardContent className="p-0 overflow-x-auto">
          <Table>
            <TableHeader className="border-border">
              <TableRow className="border-border hover:bg-transparent">
                <TableHead className="text-muted-foreground pl-6">Created</TableHead>
                <TableHead className="text-muted-foreground">Channel</TableHead>
                <TableHead className="text-muted-foreground">Template</TableHead>
                <TableHead className="text-muted-foreground">Recipient</TableHead>
                <TableHead className="text-muted-foreground">Status</TableHead>
                <TableHead className="text-muted-foreground">Sent At</TableHead>
                <TableHead className="text-muted-foreground">Failure</TableHead>
                <TableHead className="text-muted-foreground text-right pr-6">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.length === 0 ? (
                <TableRow className="border-border">
                  <TableCell colSpan={8} className="text-center py-16 text-muted-foreground">
                    <Bell className="h-8 w-8 mx-auto mb-3 text-muted-foreground/50" />
                    No notification logs match the current filters.
                  </TableCell>
                </TableRow>
              ) : (
                filtered.map((log) => {
                  const statusCfg = STATUS_CONFIG[log.status] ?? STATUS_CONFIG.queued;
                  const StatusIcon = statusCfg.Icon;
                  const isRetrying = retryingId === log.id;
                  const canRetry = log.status === 'failed';

                  return (
                    <TableRow
                      key={log.id}
                      className="border-border hover:bg-muted/30 group"
                    >
                      {/* Created */}
                      <TableCell className="pl-6 whitespace-nowrap">
                        <span className="text-xs text-muted-foreground font-mono">
                          {formatTime(log.created_at)}
                        </span>
                      </TableCell>

                      {/* Channel */}
                      <TableCell>
                        <Badge
                          variant="outline"
                          className={cn(
                            'text-[10px] font-semibold uppercase tracking-wide border',
                            CHANNEL_BADGE[log.channel] ?? 'bg-muted text-muted-foreground',
                          )}
                        >
                          {log.channel.replace('_', ' ')}
                        </Badge>
                      </TableCell>

                      {/* Template */}
                      <TableCell>
                        <span className="text-xs font-mono text-muted-foreground">
                          {log.template}
                        </span>
                      </TableCell>

                      {/* Recipient */}
                      <TableCell>
                        <span className="text-xs text-muted-foreground font-mono">
                          {log.recipient}
                        </span>
                      </TableCell>

                      {/* Status */}
                      <TableCell>
                        <div className={cn('inline-flex items-center gap-1.5 px-2 py-1 rounded-full border text-xs font-medium', statusCfg.className)}>
                          <StatusIcon className="h-3 w-3" />
                          {statusCfg.label}
                          {log.retry_count > 0 && (
                            <span className="ml-0.5 opacity-60">(×{log.retry_count})</span>
                          )}
                        </div>
                        {log.alert_sent && (
                          <div className="flex items-center gap-1 mt-1 text-[10px] text-red-400">
                            <AlertTriangle className="h-3 w-3" />
                            Admin alerted
                          </div>
                        )}
                      </TableCell>

                      {/* Sent At */}
                      <TableCell className="whitespace-nowrap">
                        <span className="text-xs text-muted-foreground">
                          {formatTime(log.sent_at)}
                        </span>
                      </TableCell>

                      {/* Failure reason */}
                      <TableCell>
                        {log.failure_reason ? (
                          <span
                            className="text-xs text-red-400 max-w-[180px] truncate block"
                            title={log.failure_reason}
                          >
                            {log.failure_reason}
                          </span>
                        ) : (
                          <span className="text-xs text-muted-foreground/50">—</span>
                        )}
                      </TableCell>

                      {/* Action */}
                      <TableCell className="text-right pr-6">
                        {canRetry ? (
                          <button
                            id={`retry-btn-${log.id}`}
                            onClick={() => handleRetry(log.id)}
                            disabled={isRetrying}
                            title="Re-queue this notification"
                            className={cn(
                              'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors',
                              'bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-400 border border-indigo-500/20',
                              'disabled:opacity-50 disabled:cursor-not-allowed',
                            )}
                          >
                            {isRetrying ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <RefreshCcw className="h-3 w-3" />
                            )}
                            Retry
                          </button>
                        ) : (
                          <span className="text-muted-foreground/50 text-xs">—</span>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
