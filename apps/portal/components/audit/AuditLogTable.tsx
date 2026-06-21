'use client';

import React, { useState } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { FileCode, Download, CalendarDays, Activity } from 'lucide-react';

export function AuditLogTable({ logs }: { logs: any[] }) {
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const toggleExpand = (id: string) => {
    setExpandedId(expandedId === id ? null : id);
  };

  const handleExport = () => {
    // Generate CSV string
    const headers = ['Timestamp', 'Action', 'Entity Type', 'Entity ID', 'Actor Name', 'Actor Role', 'Note'];
    const rows = logs.map(l => [
      new Date(l.created_at).toISOString(),
      l.action,
      l.entity_type,
      l.entity_id,
      l.actor?.full_name || 'System',
      l.actor?.role || 'System',
      `"${(l.note || '').replace(/"/g, '""')}"`
    ]);
    const csv = [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
    
    // Trigger download
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `kiraylink_audit_log_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-100 flex items-center gap-2">
            <Activity className="h-6 w-6 text-indigo-500" /> System Audit Log
          </h1>
          <p className="text-sm text-zinc-400 mt-1">Immutable ledger of all state-changing operational events.</p>
        </div>
        <div className="flex items-center gap-3">
          <button onClick={handleExport} className="inline-flex items-center justify-center rounded-md text-sm font-medium h-10 px-4 py-2 bg-zinc-800 hover:bg-zinc-700 text-zinc-100 transition-colors">
            <Download className="h-4 w-4 mr-2" /> Export CSV
          </button>
        </div>
      </div>

      <Card className="bg-zinc-900 border-zinc-800 shadow-none">
        <CardContent className="p-0 overflow-x-auto">
          <Table>
            <TableHeader className="border-zinc-800">
              <TableRow className="border-zinc-800 hover:bg-transparent">
                <TableHead className="text-zinc-400 pl-6">Timestamp</TableHead>
                <TableHead className="text-zinc-400">Actor</TableHead>
                <TableHead className="text-zinc-400">Action</TableHead>
                <TableHead className="text-zinc-400">Entity</TableHead>
                <TableHead className="text-zinc-400">Entity ID</TableHead>
                <TableHead className="text-zinc-400 text-right pr-6">Diff</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {logs.length === 0 ? (
                <TableRow className="border-zinc-800">
                  <TableCell colSpan={6} className="text-center py-12 text-zinc-500">
                    No audit records found.
                  </TableCell>
                </TableRow>
              ) : (
                logs.map((log) => (
                  <React.Fragment key={log.id}>
                    <TableRow className="border-zinc-800 hover:bg-zinc-800/40 group cursor-pointer" onClick={() => toggleExpand(log.id)}>
                      <TableCell className="pl-6">
                        <div className="flex items-center gap-2 text-sm text-zinc-300 whitespace-nowrap">
                          <CalendarDays className="h-4 w-4 text-zinc-500" />
                          {new Date(log.created_at).toLocaleString()}
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="text-sm font-medium text-zinc-200">{log.actor?.full_name || 'System'}</div>
                        <div className="text-xs text-zinc-500 capitalize">{log.actor?.role?.replace(/_/g, ' ') || 'Internal'}</div>
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className="bg-zinc-800 text-zinc-300 border-zinc-700 capitalize whitespace-nowrap">
                          {log.action.replace(/_/g, ' ')}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <span className="text-sm text-zinc-400 font-medium capitalize whitespace-nowrap">
                          {log.entity_type.replace(/_/g, ' ')}
                        </span>
                      </TableCell>
                      <TableCell>
                        <span className="text-xs font-mono text-indigo-400 hover:underline">
                          {log.entity_id.split('-')[0]}
                        </span>
                      </TableCell>
                      <TableCell className="text-right pr-6">
                        <button className="text-zinc-500 hover:text-indigo-400 p-1 transition-colors">
                          <FileCode className="h-4 w-4" />
                        </button>
                      </TableCell>
                    </TableRow>
                    {expandedId === log.id && (
                      <TableRow className="border-zinc-800 bg-zinc-950/50">
                        <TableCell colSpan={6} className="p-0 border-b border-zinc-800">
                          <div className="p-6 grid grid-cols-1 md:grid-cols-2 gap-6">
                            {log.note && (
                              <div className="col-span-full mb-2">
                                <div className="text-xs font-medium text-zinc-500 mb-1">Auditor Note</div>
                                <div className="text-sm text-zinc-300 italic border-l-2 border-indigo-500/30 pl-3">
                                  {log.note}
                                </div>
                              </div>
                            )}
                            <div>
                              <div className="text-xs font-medium text-red-400 mb-2">Old Value</div>
                              <pre className="bg-zinc-950 border border-zinc-800 rounded p-3 text-xs font-mono text-zinc-400 overflow-x-auto">
                                {log.old_value ? JSON.stringify(log.old_value, null, 2) : 'null'}
                              </pre>
                            </div>
                            <div>
                              <div className="text-xs font-medium text-emerald-400 mb-2">New Value</div>
                              <pre className="bg-zinc-950 border border-zinc-800 rounded p-3 text-xs font-mono text-zinc-400 overflow-x-auto">
                                {log.new_value ? JSON.stringify(log.new_value, null, 2) : 'null'}
                              </pre>
                            </div>
                          </div>
                        </TableCell>
                      </TableRow>
                    )}
                  </React.Fragment>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
