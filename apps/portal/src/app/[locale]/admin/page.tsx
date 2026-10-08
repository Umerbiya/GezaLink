import React from 'react';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { getMyProfile, getDashboardMetrics, getCityAdminDashboard } from '@Gezalink/api';
import { CityAdminSection } from '@/components/dashboard/CityAdminSection';
import { Building2, Users, FileText, CreditCard, ShieldAlert, BadgeAlert, History, Activity, UserX } from 'lucide-react';

export default async function DashboardOverview() {
  const { data: profile } = await getMyProfile();

  // The advisor's dashboard is a dedicated surface, not this generic staff
  // grid (docs/advisor/sep_25_implementationplan.md Phase 1, §3).
  if (profile?.role === 'advisor') redirect('/admin/advisor');
  // Same reasoning for intake_agent: the intake dashboard carries their inbox,
  // active intake and follow-ups due, which this org-wide grid never did.
  if (profile?.role === 'intake_agent') redirect('/admin/intake');

  const { data: metrics } = await getDashboardMetrics();

  const isSuper = profile?.role === 'super_admin';
  const isCity = profile?.role === 'city_admin';
  const isSubcity = profile?.role === 'subcity_admin';

  const { data: cityDashboard } = isCity ? await getCityAdminDashboard() : { data: null };

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">Overview</h1>
        <p className="text-sm text-muted-foreground">
          Welcome back, {profile?.full_name}. Here is your operational summary.
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        {/* Universal */}
        <Card className="bg-card border-border shadow-none hover:bg-muted/30 transition-colors">
          <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0">
            <CardTitle className="text-sm font-medium text-muted-foreground">Active Listings</CardTitle>
            <Building2 className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-foreground">{metrics?.activeListings || 0}</div>
          </CardContent>
        </Card>

        {/* Ops / Requirements — links to the list it counts (same scope filter). */}
        <Link href="/admin/requirements" className="block">
          <Card className="bg-card border-border shadow-none hover:bg-muted/30 transition-colors">
            <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0">
              <CardTitle className="text-sm font-medium text-muted-foreground">Open Requirements</CardTitle>
              <Users className="h-4 w-4 text-indigo-500" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-indigo-500">{metrics?.openRequirements || 0}</div>
            </CardContent>
          </Card>
        </Link>

        {/* Verifications */}
        <Card className="bg-card border-border shadow-none hover:bg-muted/30 transition-colors">
          <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0">
            <CardTitle className="text-sm font-medium text-muted-foreground">Pending Verifications</CardTitle>
            <ShieldAlert className="h-4 w-4 text-amber-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-amber-500">{metrics?.pendingVerifications || 0}</div>
          </CardContent>
        </Card>

        {/* Renewals */}
        <Card className="bg-card border-border shadow-none hover:bg-muted/30 transition-colors">
          <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0">
            <CardTitle className="text-sm font-medium text-muted-foreground">Upcoming Renewals (14d)</CardTitle>
            <History className="h-4 w-4 text-blue-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-blue-500">{metrics?.leaseRenewalsDue || 0}</div>
          </CardContent>
        </Card>

        {/* Intake past its SLA — derived from age and the configured window, not stored. */}
        <Card className="bg-card border-border shadow-none hover:bg-muted/30 transition-colors">
          <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0">
            <CardTitle className="text-sm font-medium text-muted-foreground">Intake Past SLA</CardTitle>
            <BadgeAlert className="h-4 w-4 text-red-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-red-500">{metrics?.intakeOverSla || 0}</div>
          </CardContent>
        </Card>

        {/* Live briefs whose advisor is blocked, revoked or gone. */}
        <Link href="/admin/requirements?needsReassignment=1" className="block">
          <Card className="bg-card border-border shadow-none hover:bg-muted/30 transition-colors">
            <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0">
              <CardTitle className="text-sm font-medium text-muted-foreground">Needs Reassignment</CardTitle>
              <UserX className="h-4 w-4 text-amber-500" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-amber-500">{metrics?.needsReassignment || 0}</div>
            </CardContent>
          </Card>
        </Link>

        {/* Higher level metrics */}
        {(isCity || isSuper) && (
          <>
            <Card className="bg-card border-border shadow-none hover:bg-muted/30 transition-colors">
              <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0">
                <CardTitle className="text-sm font-medium text-muted-foreground">Pending Payouts</CardTitle>
                <CreditCard className="h-4 w-4 text-emerald-500" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold text-emerald-500">{metrics?.pendingPayouts || 0}</div>
              </CardContent>
            </Card>

            <Card className="bg-card border-border shadow-none hover:bg-muted/30 transition-colors">
              <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0">
                <CardTitle className="text-sm font-medium text-muted-foreground">Closed Deals (MTD)</CardTitle>
                <FileText className="h-4 w-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold text-foreground">{metrics?.closedDealsMTD || 0}</div>
              </CardContent>
            </Card>

            <Card className="bg-card border-border shadow-none hover:bg-muted/30 transition-colors">
              <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0">
                <CardTitle className="text-sm font-medium text-muted-foreground">Active Disputes</CardTitle>
                <Activity className="h-4 w-4 text-amber-500" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold text-amber-500">{metrics?.activeDisputes || 0}</div>
              </CardContent>
            </Card>
          </>
        )}
      </div>

      {cityDashboard && <CityAdminSection data={cityDashboard} />}
    </div>
  );
}
