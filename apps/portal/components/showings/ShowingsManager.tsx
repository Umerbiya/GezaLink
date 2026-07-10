'use client';

import React, { useState, useTransition, useMemo, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  scheduleShowing, assignShowingToAdmin, dispatchShowing, cancelShowing,
} from '@Gezalink/api';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  ChevronLeft, ChevronRight, CalendarDays, User, MapPin, Clock,
  ArrowRight, CheckCircle2, AlertCircle, ShieldAlert, UserCheck,
  Send, XCircle, Filter, Users,
} from 'lucide-react';
import { cn } from '@/lib/utils';

// ─── Types ───────────────────────────────────────────────────────────────────

type SubcityAdmin = {
  id: string;
  profile: { id: string; full_name: string; phone_number: string };
  assigned_sub_city: { id: string; name: string; city: { name: string } };
  is_active: boolean;
};

type Showing = {
  id: string;
  status: string;
  scheduled_at: string | null;
  created_at: string;
  tenant_note: string | null;
  is_suspicious_bypass: boolean;
  last_client_interaction_at: string | null;
  owner_confirmed: boolean;
  client_confirmed: boolean;
  listing: { title: string; price: string; sub_city: { name: string } };
  client: { full_name: string; phone_number: string };
  assigned_subcity_admin: { profile: { full_name: string } } | null;
};

// ─── Constants ───────────────────────────────────────────────────────────────

const STATUS_COLORS: Record<string, string> = {
  requested: 'bg-indigo-500/10 text-indigo-400 border-indigo-500/20',
  dispatched: 'bg-amber-500/10 text-amber-400 border-amber-500/20',
  confirmed: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20',
  completed: 'bg-cyan-500/10 text-cyan-400 border-cyan-500/20',
  cancelled: 'bg-zinc-500/10 text-muted-foreground border-muted-foreground/20',
  bypassed: 'bg-red-500/10 text-red-400 border-red-500/20',
};

const STATUS_DOT: Record<string, string> = {
  requested: 'bg-indigo-400',
  dispatched: 'bg-amber-400',
  confirmed: 'bg-emerald-400',
  completed: 'bg-cyan-400',
  cancelled: 'bg-zinc-500',
  bypassed: 'bg-red-400',
};

const MONTH_NAMES = ['January','February','March','April','May','June','July','August','September','October','November','December'];
const DAY_NAMES = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];

// ─── Calendar ────────────────────────────────────────────────────────────────

function ShowingCalendar({ showings, selectedDate, onSelectDate }: {
  showings: Showing[];
  selectedDate: Date | null;
  onSelectDate: (d: Date) => void;
}) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const [viewYear, setViewYear] = useState(today.getFullYear());
  const [viewMonth, setViewMonth] = useState(today.getMonth());

  const scheduledDates = useMemo(() => {
    const map: Record<string, Showing[]> = {};
    showings.forEach((s) => {
      if (s.scheduled_at) {
        const d = new Date(s.scheduled_at);
        const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
        if (!map[key]) map[key] = [];
        map[key].push(s);
      }
    });
    return map;
  }, [showings]);

  const firstDay = new Date(viewYear, viewMonth, 1).getDay();
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();

  const prevMonth = () => {
    if (viewMonth === 0) { setViewYear(y => y - 1); setViewMonth(11); }
    else setViewMonth(m => m - 1);
  };
  const nextMonth = () => {
    if (viewMonth === 11) { setViewYear(y => y + 1); setViewMonth(0); }
    else setViewMonth(m => m + 1);
  };

  const cells: (number | null)[] = [
    ...Array(firstDay).fill(null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];

  return (
    <Card className="bg-card border-border shadow-none">
      <CardHeader className="border-b border-border pb-4">
        <div className="flex items-center justify-between">
          <CardTitle className="text-base font-semibold text-foreground flex items-center gap-2">
            <CalendarDays className="h-4 w-4 text-indigo-400" />
            Showing Calendar
          </CardTitle>
          <div className="flex items-center gap-1">
            <Button variant="ghost" size="icon" className="h-7 w-7" onClick={prevMonth}>
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <span className="text-sm font-medium min-w-[130px] text-center">
              {MONTH_NAMES[viewMonth]} {viewYear}
            </span>
            <Button variant="ghost" size="icon" className="h-7 w-7" onClick={nextMonth}>
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent className="pt-4 px-3">
        <div className="grid grid-cols-7 mb-1">
          {DAY_NAMES.map(d => (
            <div key={d} className="text-center text-[10px] font-semibold text-muted-foreground uppercase py-1">{d}</div>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-0.5">
          {cells.map((day, idx) => {
            if (!day) return <div key={`e-${idx}`} />;
            const cellDate = new Date(viewYear, viewMonth, day);
            cellDate.setHours(0, 0, 0, 0);
            const isPast = cellDate < today;
            const isToday = cellDate.getTime() === today.getTime();
            const isSelected = selectedDate &&
              selectedDate.getFullYear() === viewYear &&
              selectedDate.getMonth() === viewMonth &&
              selectedDate.getDate() === day;
            const key = `${viewYear}-${viewMonth}-${day}`;
            const dayShowings = scheduledDates[key] ?? [];

            return (
              <button
                key={day}
                onClick={() => onSelectDate(new Date(viewYear, viewMonth, day))}
                className={cn(
                  'relative flex flex-col items-center justify-start pt-1 pb-1 rounded-lg min-h-[52px] transition-all text-sm',
                  isSelected
                    ? 'bg-indigo-500 text-white'
                    : isToday
                    ? 'bg-indigo-500/10 text-indigo-400 ring-1 ring-indigo-500/30'
                    : isPast
                    ? 'opacity-35 cursor-default hover:opacity-50'
                    : 'hover:bg-muted/50 text-foreground',
                )}
              >
                <span className="text-xs font-medium">{day}</span>
                {dayShowings.length > 0 && (
                  <div className="flex flex-wrap justify-center gap-0.5 mt-0.5 px-0.5">
                    {dayShowings.slice(0, 3).map((s, i) => (
                      <span key={i} className={cn('h-1.5 w-1.5 rounded-full', isSelected ? 'bg-white/80' : (STATUS_DOT[s.status] ?? 'bg-zinc-500'))} />
                    ))}
                    {dayShowings.length > 3 && (
                      <span className={cn('text-[8px] leading-none', isSelected ? 'text-white/70' : 'text-muted-foreground')}>
                        +{dayShowings.length - 3}
                      </span>
                    )}
                  </div>
                )}
              </button>
            );
          })}
        </div>
        {/* Legend */}
        <div className="flex flex-wrap gap-3 mt-3 pt-3 border-t border-border">
          {Object.entries(STATUS_DOT).map(([s, c]) => (
            <div key={s} className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
              <span className={cn('h-2 w-2 rounded-full', c)} />
              <span className="capitalize">{s}</span>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

// ─── Showing Card ─────────────────────────────────────────────────────────────

function ShowingCard({ showing, isSelected, onSelect, actorRole, subcityAdmins }: {
  showing: Showing;
  isSelected: boolean;
  onSelect: () => void;
  actorRole: string;
  subcityAdmins: SubcityAdmin[];
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [scheduledAt, setScheduledAt] = useState(
    showing.scheduled_at ? new Date(showing.scheduled_at).toISOString().slice(0, 16) : ''
  );
  const [assignTo, setAssignTo] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const isStale = showing.status === 'dispatched' &&
    showing.last_client_interaction_at &&
    new Date(showing.last_client_interaction_at).getTime() < Date.now() - 48 * 60 * 60 * 1000;

  const act = useCallback((fn: () => Promise<{ data: any; error: any }>, msg: string) => {
    setActionError(null); setActionSuccess(null);
    startTransition(async () => {
      const res = await fn();
      if (res?.error) {
        setActionError(typeof res.error === 'string' ? res.error : 'Action failed');
      } else {
        setActionSuccess(msg);
        router.refresh();
        setTimeout(() => setActionSuccess(null), 2500);
      }
    });
  }, [router]);

  const canAssign = ['city_admin', 'super_admin'].includes(actorRole);

  return (
    <div
      className={cn(
        'rounded-xl border transition-all',
        isSelected
          ? 'border-indigo-500/50 bg-indigo-500/5 shadow-sm'
          : 'border-border bg-card hover:border-border/70 hover:bg-muted/20',
      )}
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-3 p-4 cursor-pointer" onClick={onSelect}>
        <div className="flex items-center gap-3 min-w-0">
          <div className="h-9 w-9 rounded-full bg-muted flex items-center justify-center shrink-0">
            <User className="h-4 w-4 text-muted-foreground" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-foreground truncate">{showing.client.full_name}</p>
            <p className="text-xs text-muted-foreground">{showing.client.phone_number}</p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {showing.is_suspicious_bypass && <span title="Suspicious bypass"><ShieldAlert className="h-4 w-4 text-red-400" /></span>}
          {isStale && <span title="Stale 48h"><AlertCircle className="h-4 w-4 text-amber-400" /></span>}
          <Badge variant="outline" className={cn('capitalize text-xs', STATUS_COLORS[showing.status])}>{showing.status}</Badge>
        </div>
      </div>

      {/* Meta row */}
      <div className="px-4 pb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground border-t border-border/40 pt-3 cursor-pointer" onClick={onSelect}>
        <span className="flex items-center gap-1 truncate max-w-[240px]">
          <MapPin className="h-3 w-3 shrink-0" />{showing.listing.title} — {showing.listing.sub_city.name}
        </span>
        <span className="flex items-center gap-1">
          <Clock className="h-3 w-3" />
          {showing.scheduled_at
            ? new Date(showing.scheduled_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })
            : 'No date set'}
        </span>
        {showing.assigned_subcity_admin && (
          <span className="flex items-center gap-1">
            <UserCheck className="h-3 w-3" />{showing.assigned_subcity_admin.profile.full_name}
          </span>
        )}
      </div>

      {/* Expanded panel */}
      {isSelected && (
        <div className="border-t border-border/60 px-4 py-4 space-y-4" onClick={(e) => e.stopPropagation()}>
          {actionError && <p className="text-xs text-red-400 bg-red-500/10 border border-red-500/20 px-3 py-2 rounded">{actionError}</p>}
          {actionSuccess && (
            <p className="text-xs text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-3 py-2 rounded flex items-center gap-2">
              <CheckCircle2 className="h-3.5 w-3.5" />{actionSuccess}
            </p>
          )}

          {/* Schedule */}
          <div className="space-y-2">
            <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
              {actorRole === 'subcity_admin' ? 'Update Schedule' : 'Schedule Date & Time'}
            </p>
            <div className="flex items-center gap-2">
              <input
                type="datetime-local"
                value={scheduledAt}
                onChange={(e) => setScheduledAt(e.target.value)}
                className="flex-1 h-9 rounded-md border border-border bg-background text-sm text-foreground px-3 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
              <Button size="sm" disabled={isPending || !scheduledAt} onClick={() => act(() => scheduleShowing(showing.id, new Date(scheduledAt).toISOString()), 'Date saved!')} className="bg-indigo-600 hover:bg-indigo-700 text-white h-9">
                Save
              </Button>
            </div>
          </div>

          {/* Assign (city_admin / super_admin only) */}
          {canAssign && subcityAdmins.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Assign to SubCity Admin</p>
              <div className="flex items-center gap-2">
                <Select value={assignTo} onValueChange={(v) => setAssignTo(v ?? '')}>
                  <SelectTrigger className="flex-1 h-9 bg-background border-border text-foreground text-sm">
                    <SelectValue placeholder="Select admin..." />
                  </SelectTrigger>
                  <SelectContent className="bg-background border-border text-foreground">
                    {subcityAdmins.map((a) => (
                      <SelectItem key={a.id} value={a.id} className="focus:bg-muted">
                        {a.profile.full_name} — {a.assigned_sub_city.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button size="sm" disabled={isPending || !assignTo} onClick={() => act(() => assignShowingToAdmin(showing.id, assignTo), 'Assigned!')} className="bg-cyan-600 hover:bg-cyan-700 text-white h-9">
                  Assign
                </Button>
              </div>
            </div>
          )}

          {/* Quick actions */}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {actorRole !== 'subcity_admin' && (
              <Button size="sm" variant="outline" disabled={isPending || showing.status !== 'requested'} onClick={() => act(() => dispatchShowing(showing.id), 'Dispatched!')} className="border-amber-500/30 text-amber-400 hover:bg-amber-500/10 h-8 text-xs">
                <Send className="h-3.5 w-3.5 mr-1.5" />Dispatch
              </Button>
            )}
            <Button size="sm" variant="outline" disabled={isPending || ['completed','cancelled'].includes(showing.status)} onClick={() => { const n = window.prompt('Cancellation reason:'); if (n === null) return; act(() => cancelShowing(showing.id, n ?? undefined), 'Cancelled'); }} className="border-border text-muted-foreground hover:bg-muted h-8 text-xs">
              <XCircle className="h-3.5 w-3.5 mr-1.5" />Cancel
            </Button>
            <Link href={`/dashboard/showings/${showing.id}`} className="ml-auto">
              <Button size="sm" variant="ghost" className="text-muted-foreground hover:text-foreground h-8 text-xs">
                Full Detail <ArrowRight className="h-3.5 w-3.5 ml-1" />
              </Button>
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Main Manager ─────────────────────────────────────────────────────────────

export function ShowingsManager({ showings, actorRole, subcityAdmins, selectedAdminId }: {
  showings: Showing[];
  actorRole: string;
  subcityAdmins: SubcityAdmin[];
  selectedAdminId: string | null;
}) {
  const router = useRouter();
  const [selectedDate, setSelectedDate] = useState<Date | null>(null);
  const [statusFilter, setStatusFilter] = useState('__all__');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const isCityAdmin = actorRole === 'city_admin' || actorRole === 'super_admin';
  const isSubcityAdmin = actorRole === 'subcity_admin';

  // Navigate with URL params
  const pushParam = (key: string, val: string | null) => {
    const params = new URLSearchParams(window.location.search);
    if (val && val !== '__all__') params.set(key, val); else params.delete(key);
    router.push(`/dashboard/showings?${params.toString()}`);
  };

  // Selected subcity admin info
  const selectedAdmin = subcityAdmins.find(a => a.id === selectedAdminId) ?? null;

  const filteredShowings = useMemo(() => {
    let list = showings;
    if (statusFilter && statusFilter !== '__all__') list = list.filter(s => s.status === statusFilter);
    if (selectedDate) {
      list = list.filter(s => {
        if (!s.scheduled_at) return false;
        const d = new Date(s.scheduled_at);
        return d.getFullYear() === selectedDate.getFullYear() &&
          d.getMonth() === selectedDate.getMonth() &&
          d.getDate() === selectedDate.getDate();
      });
    }
    return list;
  }, [showings, statusFilter, selectedDate]);

  const stats = useMemo(() => ({
    requested: showings.filter(s => s.status === 'requested').length,
    dispatched: showings.filter(s => s.status === 'dispatched').length,
    confirmed: showings.filter(s => s.status === 'confirmed').length,
    scheduled: showings.filter(s => s.scheduled_at).length,
  }), [showings]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Showing Requests</h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            {isSubcityAdmin
              ? 'Your assigned showings and subcity schedule.'
              : 'Manage appointments, assign subcity admins, and track the pipeline.'}
          </p>
        </div>
      </div>

      {/* City admin: subcity admin selector */}
      {isCityAdmin && subcityAdmins.length > 0 && (
        <Card className="bg-card border-border shadow-none">
          <CardContent className="p-4">
            <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3">
              <div className="flex items-center gap-2 text-sm font-medium text-foreground shrink-0">
                <Users className="h-4 w-4 text-indigo-400" />
                View by SubCity Admin
              </div>
              <Select value={selectedAdminId ?? '__all__'} onValueChange={(v) => pushParam('admin', v === '__all__' ? null : v)}>
                <SelectTrigger className="w-64 h-9 bg-background border-border text-foreground text-sm">
                  <SelectValue placeholder="All admins" />
                </SelectTrigger>
                <SelectContent className="bg-background border-border text-foreground">
                  <SelectItem value="__all__">All Admins (City Overview)</SelectItem>
                  {subcityAdmins.map(a => (
                    <SelectItem key={a.id} value={a.id} className="focus:bg-muted">
                      {a.profile.full_name} — {a.assigned_sub_city.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {selectedAdmin && (
                <div className="flex items-center gap-2 text-xs text-muted-foreground bg-muted/40 px-3 py-1.5 rounded-full border border-border">
                  <UserCheck className="h-3 w-3 text-cyan-400" />
                  Viewing: <span className="text-foreground font-medium">{selectedAdmin.profile.full_name}</span>
                  <span className="text-muted-foreground/60">·</span>
                  {selectedAdmin.assigned_sub_city.name}
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Stats */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {[
          { label: 'Requested', value: stats.requested, color: 'text-indigo-400', bg: 'bg-indigo-500/10', icon: Clock },
          { label: 'Dispatched', value: stats.dispatched, color: 'text-amber-400', bg: 'bg-amber-500/10', icon: Send },
          { label: 'Confirmed', value: stats.confirmed, color: 'text-emerald-400', bg: 'bg-emerald-500/10', icon: CheckCircle2 },
          { label: 'Scheduled', value: stats.scheduled, color: 'text-cyan-400', bg: 'bg-cyan-500/10', icon: CalendarDays },
        ].map(({ label, value, color, bg, icon: Icon }) => (
          <Card key={label} className="bg-card border-border shadow-none">
            <CardContent className="p-4 flex items-center gap-3">
              <div className={cn('h-9 w-9 rounded-lg flex items-center justify-center shrink-0', bg)}>
                <Icon className={cn('h-4 w-4', color)} />
              </div>
              <div>
                <p className={cn('text-xl font-bold', color)}>{value}</p>
                <p className="text-xs text-muted-foreground">{label}</p>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Main: calendar + list side by side */}
      <div className="grid grid-cols-1 xl:grid-cols-[360px_1fr] gap-6 items-start">
        {/* Calendar */}
        <div className="xl:sticky xl:top-4">
          <ShowingCalendar
            showings={showings}
            selectedDate={selectedDate}
            onSelectDate={(d) => setSelectedDate(prev => prev && prev.toDateString() === d.toDateString() ? null : d)}
          />
          {selectedDate && (
            <button onClick={() => setSelectedDate(null)} className="mt-2 w-full text-xs text-muted-foreground hover:text-foreground text-center py-1 transition-colors">
              ✕ Clear — {selectedDate.toLocaleDateString([], { dateStyle: 'medium' })}
            </button>
          )}
        </div>

        {/* List */}
        <div className="space-y-4">
          <div className="flex items-center gap-3">
            <Filter className="h-4 w-4 text-muted-foreground shrink-0" />
            <Select value={statusFilter} onValueChange={(val) => setStatusFilter(val ?? '__all__')}>
              <SelectTrigger className="w-48 h-9 bg-card border-border text-foreground text-sm">
                <SelectValue placeholder="Filter by status" />
              </SelectTrigger>
              <SelectContent className="bg-card border-border text-foreground">
                <SelectItem value="__all__">All Showings</SelectItem>
                <SelectItem value="requested">Requested</SelectItem>
                <SelectItem value="dispatched">Dispatched</SelectItem>
                <SelectItem value="confirmed">Confirmed</SelectItem>
                <SelectItem value="completed">Completed</SelectItem>
                <SelectItem value="bypassed">Bypassed</SelectItem>
                <SelectItem value="cancelled">Cancelled</SelectItem>
              </SelectContent>
            </Select>
            <span className="text-xs text-muted-foreground ml-auto">
              {filteredShowings.length} result{filteredShowings.length !== 1 ? 's' : ''}
              {selectedDate && ` · ${selectedDate.toLocaleDateString([], { dateStyle: 'medium' })}`}
            </span>
          </div>

          {filteredShowings.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 text-center text-muted-foreground bg-card border border-border rounded-xl">
              <CalendarDays className="h-10 w-10 mb-3 opacity-30" />
              <p className="font-medium">No showings found</p>
              <p className="text-sm mt-1">{selectedDate ? 'No showings scheduled for this date.' : 'Adjust filters or check back later.'}</p>
            </div>
          ) : (
            <div className="space-y-2">
              {filteredShowings.map(showing => (
                <ShowingCard
                  key={showing.id}
                  showing={showing}
                  isSelected={selectedId === showing.id}
                  onSelect={() => setSelectedId(prev => prev === showing.id ? null : showing.id)}
                  actorRole={actorRole}
                  subcityAdmins={subcityAdmins}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
