'use client';

import React, { useState, useTransition } from 'react';
import { approveBrokerApplication, rejectBrokerApplication, errorMessage } from '@Gezalink/api';
import type { BrokerApplicationItem } from '@Gezalink/api';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogHeader,
  DialogTitle, DialogFooter, DialogDescription,
} from '@/components/ui/dialog';
import {
  Table, TableBody, TableCell, TableHead,
  TableHeader, TableRow,
} from '@/components/ui/table';
import {
  Select, SelectContent, SelectItem,
  SelectTrigger, SelectValue,
} from '@/components/ui/select';
import {
  CheckCircle2, XCircle, MapPin, Phone, Building2,
  Clock, User, FileText, Loader2, MessageSquare, ChevronLeft, ChevronRight,
  Download, ExternalLink, IdCard, ScrollText, ImageIcon, Mail, Briefcase,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { BrokerTabs } from './BrokerTabs';

const STATUS_COLORS: Record<string, string> = {
  pending:  'bg-amber-500/10 text-amber-500 border-amber-500/20',
  approved: 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20',
  rejected: 'bg-red-500/10 text-red-500 border-red-500/20',
};

function formatDate(d: Date | string) {
  return new Date(d).toLocaleDateString('en-US', {
    year: 'numeric', month: 'short', day: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });
}

/** Append Supabase Storage's `download` flag so the browser saves the file. */
function withDownload(url: string) {
  return url.includes('?') ? `${url}&download=` : `${url}?download=`;
}

function DocumentRow({
  icon: Icon,
  label,
  url,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  url: string | null;
}) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-muted/30 px-3 py-2.5">
      <div className="flex min-w-0 items-center gap-2.5">
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-indigo-500/10 text-indigo-400">
          <Icon className="h-4 w-4" />
        </div>
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-foreground">{label}</p>
          <p className="text-xs text-muted-foreground">{url ? 'Uploaded' : 'Not provided'}</p>
        </div>
      </div>
      {url ? (
        <div className="flex shrink-0 items-center gap-1">
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
          >
            <ExternalLink className="h-3.5 w-3.5" /> View
          </a>
          <a
            href={withDownload(url)}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border bg-background text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            title={`Download ${label}`}
          >
            <Download className="h-3.5 w-3.5" />
          </a>
        </div>
      ) : (
        <span className="text-xs italic text-muted-foreground/60">—</span>
      )}
    </div>
  );
}

interface BrokerRequestsTableProps {
  applications: BrokerApplicationItem[];
  total: number;
  page: number;
  pageSize: number;
  actorRole: string;
  subCities?: { id: string; name: string; city: { name: string } }[];
}

export function BrokerRequestsTable({
  applications,
  total,
  page,
  pageSize,
  actorRole,
  subCities = [],
}: BrokerRequestsTableProps) {
  const router = useRouter();
  const [statusFilter, setStatusFilter] = useState('pending');
  const [subCityFilter, setSubCityFilter] = useState('');
  const [approving, startApprove] = useTransition();
  const [rejecting, startReject] = useTransition();

  const [selectedApp, setSelectedApp] = useState<BrokerApplicationItem | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);

  const totalPages = Math.ceil(total / pageSize);

  const updateFilter = (key: string, value: string) => {
    const params = new URLSearchParams(window.location.search);
    if (value && value !== 'all') params.set(key, value);
    else params.delete(key);
    params.delete('page');
    router.push(`/dashboard/brokers/requests?${params.toString()}`);
  };

  const handleApprove = (app: BrokerApplicationItem) => {
    setActionError(null);
    startApprove(async () => {
      const res = await approveBrokerApplication(app.id);
      if (res.error) {
        setActionError(errorMessage(res.error));
      } else {
        setDetailOpen(false);
        router.refresh();
      }
    });
  };

  const handleReject = () => {
    if (!selectedApp || !rejectReason.trim()) return;
    setActionError(null);
    startReject(async () => {
      const res = await rejectBrokerApplication(selectedApp.id, rejectReason.trim());
      if (res.error) {
        setActionError(errorMessage(res.error));
      } else {
        setRejectOpen(false);
        setDetailOpen(false);
        setRejectReason('');
        router.refresh();
      }
    });
  };

  const openDetail = (app: BrokerApplicationItem) => {
    setSelectedApp(app);
    setActionError(null);
    setDetailOpen(true);
  };

  return (
    <div className="space-y-6">
      <BrokerTabs />
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Broker Requests</h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            {total} application{total !== 1 ? 's' : ''} total · Review and approve new broker registrations.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {(actorRole === 'super_admin' || actorRole === 'city_admin') && subCities.length > 0 && (
            <Select
              value={subCityFilter || '__all__'}
              onValueChange={(v) => { const next = v && v !== '__all__' ? v : ''; setSubCityFilter(next); updateFilter('sub_city_id', next); }}
            >
              <SelectTrigger className="w-52 bg-card border-border text-foreground">
                <SelectValue placeholder="All Sub-Cities" />
              </SelectTrigger>
              <SelectContent className="bg-card border-border text-foreground">
                <SelectItem value="__all__" className="focus:bg-muted">All Sub-Cities</SelectItem>
                {subCities.map((sc) => (
                  <SelectItem key={sc.id} value={sc.id} className="focus:bg-muted">
                    {sc.city.name} → {sc.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <Select
            value={statusFilter}
            onValueChange={(v) => { const next = v ?? 'all'; setStatusFilter(next); updateFilter('status', next); }}
          >
            <SelectTrigger className="w-40 bg-card border-border text-foreground">
              <SelectValue placeholder="Filter status" />
            </SelectTrigger>
            <SelectContent className="bg-card border-border text-foreground">
              <SelectItem value="all" className="focus:bg-muted">All</SelectItem>
              <SelectItem value="pending" className="focus:bg-muted">Pending</SelectItem>
              <SelectItem value="approved" className="focus:bg-muted">Approved</SelectItem>
              <SelectItem value="rejected" className="focus:bg-muted">Rejected</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* Error banner */}
      {actionError && (
        <div className="p-4 rounded-lg border border-red-500/20 bg-red-500/10 text-red-500 text-sm flex items-start gap-2">
          <XCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <p>{actionError}</p>
        </div>
      )}

      {/* Table */}
      <Card className="bg-card border-border shadow-none">
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow className="border-border hover:bg-transparent">
                <TableHead className="pl-6 text-muted-foreground">Applicant</TableHead>
                <TableHead className="text-muted-foreground">Phone</TableHead>
                <TableHead className="text-muted-foreground">Sub-City</TableHead>
                <TableHead className="text-muted-foreground">Properties</TableHead>
                <TableHead className="text-muted-foreground">Note</TableHead>
                <TableHead className="text-muted-foreground">Status</TableHead>
                <TableHead className="text-muted-foreground">Submitted</TableHead>
                <TableHead className="text-right pr-6 text-muted-foreground">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {applications.length === 0 ? (
                <TableRow className="border-border">
                  <TableCell colSpan={8} className="text-center py-20 text-muted-foreground">
                    <FileText className="h-10 w-10 mx-auto mb-3 opacity-30" />
                    No applications found.
                  </TableCell>
                </TableRow>
              ) : (
                applications.map((app) => (
                  <TableRow key={app.id} className="border-border hover:bg-muted/40 cursor-pointer" onClick={() => openDetail(app)}>
                    {/* Applicant */}
                    <TableCell className="pl-6">
                      <div className="flex items-center gap-3">
                        <div className="h-9 w-9 rounded-full bg-muted flex items-center justify-center text-muted-foreground font-medium shrink-0">
                          {(app.applicant_name ?? app.phone).charAt(0).toUpperCase()}
                        </div>
                        <div>
                          <p className="text-sm font-medium text-foreground">
                            {app.applicant_name ?? <span className="italic text-muted-foreground">Unknown</span>}
                          </p>
                          <p className="text-xs text-muted-foreground font-mono">{app.applicant_id.slice(0, 8)}…</p>
                        </div>
                      </div>
                    </TableCell>
                    {/* Phone */}
                    <TableCell>
                      <div className="flex items-center gap-1.5 text-sm text-foreground font-mono">
                        <Phone className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                        {app.phone}
                      </div>
                    </TableCell>
                    {/* Sub-city */}
                    <TableCell>
                      <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
                        <MapPin className="h-3.5 w-3.5 shrink-0" />
                        {app.sub_city.city.name} · {app.sub_city.name}
                      </div>
                    </TableCell>
                    {/* Property count */}
                    <TableCell>
                      <div className="flex items-center gap-1.5 text-sm text-foreground">
                        <Building2 className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                        {app.property_count}
                      </div>
                    </TableCell>
                    {/* Note */}
                    <TableCell className="max-w-[180px]">
                      {app.note ? (
                        <p className="text-sm text-muted-foreground truncate">{app.note}</p>
                      ) : (
                        <span className="text-xs text-muted-foreground/50 italic">—</span>
                      )}
                    </TableCell>
                    {/* Status */}
                    <TableCell>
                      <Badge variant="outline" className={`text-xs capitalize ${STATUS_COLORS[app.status] ?? ''}`}>
                        {app.status}
                      </Badge>
                    </TableCell>
                    {/* Date */}
                    <TableCell className="text-sm text-muted-foreground whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        <Clock className="h-3.5 w-3.5 shrink-0" />
                        {formatDate(app.created_at)}
                      </div>
                    </TableCell>
                    {/* Action */}
                    <TableCell className="text-right pr-6" onClick={(e) => e.stopPropagation()}>
                      {app.status === 'pending' && (
                        <div className="flex items-center justify-end gap-1">
                          <Button
                            size="sm"
                            variant="ghost"
                            className="text-emerald-500 hover:text-emerald-400 hover:bg-emerald-500/10 h-8 px-2"
                            onClick={(e) => { e.stopPropagation(); setSelectedApp(app); handleApprove(app); }}
                            disabled={approving}
                          >
                            {approving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="text-red-500 hover:text-red-400 hover:bg-red-500/10 h-8 px-2"
                            onClick={(e) => { e.stopPropagation(); setSelectedApp(app); setRejectOpen(true); }}
                          >
                            <XCircle className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      )}
                      {app.status !== 'pending' && (
                        <Button size="sm" variant="ghost" className="text-muted-foreground h-8 px-2" onClick={() => openDetail(app)}>
                          View
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between text-sm text-muted-foreground px-1">
          <span>Page {page} of {totalPages} · {total} total</span>
          <div className="flex items-center gap-1">
            <Button
              variant="outline"
              size="sm"
              className="h-8 w-8 p-0 border-border bg-background"
              disabled={page <= 1}
              onClick={() => {
                const params = new URLSearchParams(window.location.search);
                params.set('page', String(page - 1));
                router.push(`/dashboard/brokers/requests?${params.toString()}`);
              }}
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="h-8 w-8 p-0 border-border bg-background"
              disabled={page >= totalPages}
              onClick={() => {
                const params = new URLSearchParams(window.location.search);
                params.set('page', String(page + 1));
                router.push(`/dashboard/brokers/requests?${params.toString()}`);
              }}
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      )}

      {/* Detail Modal */}
      <Dialog open={detailOpen} onOpenChange={setDetailOpen}>
        <DialogContent className="bg-background border-border text-foreground max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <User className="h-4 w-4 text-indigo-400" />
              Broker Application
            </DialogTitle>
            <DialogDescription className="text-muted-foreground">
              Review the applicant&apos;s details before approving or rejecting.
            </DialogDescription>
          </DialogHeader>

          {selectedApp && (
            <div className="space-y-4 py-2">
              {/* Status */}
              <div className="flex items-center gap-2">
                <Badge variant="outline" className={`capitalize ${STATUS_COLORS[selectedApp.status] ?? ''}`}>
                  {selectedApp.status}
                </Badge>
                <span className="text-xs text-muted-foreground">{formatDate(selectedApp.created_at)}</span>
              </div>

              {/* Info grid */}
              <div className="grid grid-cols-2 gap-3">
                <div className="p-3 rounded-lg bg-muted/30 border border-border space-y-1">
                  <p className="text-xs text-muted-foreground">Applicant Name</p>
                  <p className="text-sm font-medium text-foreground">
                    {selectedApp.applicant_name ?? <span className="italic text-muted-foreground">Not registered</span>}
                  </p>
                </div>
                <div className="p-3 rounded-lg bg-muted/30 border border-border space-y-1">
                  <p className="text-xs text-muted-foreground">Phone Number</p>
                  <p className="text-sm font-mono text-foreground">{selectedApp.phone}</p>
                </div>
                <div className="p-3 rounded-lg bg-muted/30 border border-border space-y-1">
                  <p className="text-xs text-muted-foreground">Sub-City</p>
                  <p className="text-sm text-foreground">{selectedApp.sub_city.city.name} · {selectedApp.sub_city.name}</p>
                </div>
                <div className="p-3 rounded-lg bg-muted/30 border border-border space-y-1">
                  <p className="text-xs text-muted-foreground flex items-center gap-1">
                    <Building2 className="h-3 w-3" /> Properties Managed
                  </p>
                  <p className="text-2xl font-bold text-foreground">{selectedApp.property_count}</p>
                </div>
              </div>

              {/* Contact & business details */}
              {(selectedApp.email || selectedApp.company_name || selectedApp.years_experience ||
                selectedApp.national_id_number || selectedApp.business_license_no) && (
                <div className="grid grid-cols-2 gap-3">
                  {selectedApp.email && (
                    <div className="p-3 rounded-lg bg-muted/30 border border-border space-y-1">
                      <p className="text-xs text-muted-foreground flex items-center gap-1"><Mail className="h-3 w-3" /> Email</p>
                      <p className="text-sm text-foreground break-all">{selectedApp.email}</p>
                    </div>
                  )}
                  {selectedApp.company_name && (
                    <div className="p-3 rounded-lg bg-muted/30 border border-border space-y-1">
                      <p className="text-xs text-muted-foreground flex items-center gap-1"><Briefcase className="h-3 w-3" /> Company</p>
                      <p className="text-sm text-foreground">{selectedApp.company_name}</p>
                    </div>
                  )}
                  {selectedApp.years_experience && (
                    <div className="p-3 rounded-lg bg-muted/30 border border-border space-y-1">
                      <p className="text-xs text-muted-foreground">Experience</p>
                      <p className="text-sm text-foreground">{selectedApp.years_experience}</p>
                    </div>
                  )}
                  {selectedApp.national_id_number && (
                    <div className="p-3 rounded-lg bg-muted/30 border border-border space-y-1">
                      <p className="text-xs text-muted-foreground">National ID No.</p>
                      <p className="text-sm font-mono text-foreground break-all">{selectedApp.national_id_number}</p>
                    </div>
                  )}
                  {selectedApp.business_license_no && (
                    <div className="p-3 rounded-lg bg-muted/30 border border-border space-y-1">
                      <p className="text-xs text-muted-foreground">Business License No.</p>
                      <p className="text-sm font-mono text-foreground break-all">{selectedApp.business_license_no}</p>
                    </div>
                  )}
                </div>
              )}

              {/* Documents — view / download */}
              <div className="space-y-2">
                <p className="text-xs font-medium text-muted-foreground flex items-center gap-1">
                  <FileText className="h-3 w-3" /> Documents
                </p>
                <DocumentRow icon={IdCard} label="Digital ID" url={selectedApp.national_id_url} />
                <DocumentRow icon={ScrollText} label="Business License" url={selectedApp.business_license_url} />
                <DocumentRow icon={ImageIcon} label="Profile Photo" url={selectedApp.profile_photo_url} />
              </div>

              {/* Note */}
              {selectedApp.note && (
                <div className="p-3 rounded-lg bg-muted/30 border border-border space-y-1">
                  <p className="text-xs text-muted-foreground flex items-center gap-1">
                    <MessageSquare className="h-3 w-3" /> Applicant Note
                  </p>
                  <p className="text-sm text-foreground leading-relaxed">{selectedApp.note}</p>
                </div>
              )}

              {/* Rejection reason (if rejected) */}
              {selectedApp.status === 'rejected' && selectedApp.rejection_reason && (
                <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/20 space-y-1">
                  <p className="text-xs text-red-500 font-medium">Rejection Reason</p>
                  <p className="text-sm text-foreground">{selectedApp.rejection_reason}</p>
                </div>
              )}

              {actionError && (
                <p className="text-sm text-red-500">{actionError}</p>
              )}
            </div>
          )}

          <DialogFooter className="gap-2">
            <Button variant="ghost" onClick={() => setDetailOpen(false)} className="text-muted-foreground">
              Close
            </Button>
            {selectedApp?.status === 'pending' && (
              <>
                <Button
                  variant="outline"
                  className="border-red-500/30 text-red-500 hover:bg-red-500/10"
                  onClick={() => { setDetailOpen(false); setRejectOpen(true); }}
                >
                  <XCircle className="h-4 w-4 mr-1.5" /> Reject
                </Button>
                <Button
                  className="bg-emerald-600 hover:bg-emerald-700 text-white"
                  onClick={() => selectedApp && handleApprove(selectedApp)}
                  disabled={approving}
                >
                  {approving ? <Loader2 className="h-4 w-4 animate-spin mr-1.5" /> : <CheckCircle2 className="h-4 w-4 mr-1.5" />}
                  Approve
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Reject Modal */}
      <Dialog open={rejectOpen} onOpenChange={(v) => { setRejectOpen(v); if (!v) setRejectReason(''); }}>
        <DialogContent className="bg-background border-border text-foreground max-w-md">
          <DialogHeader>
            <DialogTitle className="text-red-500 flex items-center gap-2">
              <XCircle className="h-4 w-4" /> Reject Application
            </DialogTitle>
            <DialogDescription className="text-muted-foreground">
              Provide a reason for rejection. This will be visible to the applicant.
            </DialogDescription>
          </DialogHeader>

          <div className="py-3">
            <label className="text-xs font-medium text-muted-foreground block mb-1.5">Rejection Reason *</label>
            <textarea
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              rows={4}
              placeholder="e.g. Insufficient experience, missing documentation, or operating area not covered..."
              className="w-full rounded-lg border border-border bg-muted/30 text-foreground text-sm px-3 py-2 resize-none focus:outline-none focus:ring-1 focus:ring-indigo-500 placeholder:text-muted-foreground/50"
            />
            {actionError && <p className="text-sm text-red-500 mt-2">{actionError}</p>}
          </div>

          <DialogFooter>
            <Button variant="ghost" onClick={() => setRejectOpen(false)} className="text-muted-foreground">Cancel</Button>
            <Button
              onClick={handleReject}
              disabled={rejecting || !rejectReason.trim()}
              className="bg-red-600 hover:bg-red-700 text-white"
            >
              {rejecting && <Loader2 className="h-4 w-4 animate-spin mr-1.5" />}
              Confirm Rejection
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
