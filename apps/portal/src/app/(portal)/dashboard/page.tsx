import React from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { getMyProfile, getDashboardMetrics } from '@kiraylink/api';
import { Building2, Users, FileText, CreditCard, ShieldAlert, BadgeAlert, History, Activity } from 'lucide-react';

export default async function DashboardOverview() {
  const { data: profile } = await getMyProfile();
  const { data: metrics } = await getDashboardMetrics();

  const isSuper = profile?.role === 'super_admin';
  const isCity = profile?.role === 'city_admin';
  const isSubcity = profile?.role === 'subcity_admin';

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-zinc-100">Overview</h1>
        <p className="text-sm text-zinc-400">
          Welcome back, {profile?.full_name}. Here is your operational summary.
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        {/* Universal */}
        <Card className="bg-zinc-900 border-zinc-800 shadow-none hover:bg-zinc-800/50 transition-colors">
          <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0">
            <CardTitle className="text-sm font-medium text-zinc-300">Active Listings</CardTitle>
            <Building2 className="h-4 w-4 text-zinc-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-zinc-100">{metrics?.activeListings || 0}</div>
          </CardContent>
        </Card>

        {/* Ops / Leads */}
        <Card className="bg-zinc-900 border-zinc-800 shadow-none hover:bg-zinc-800/50 transition-colors">
          <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0">
            <CardTitle className="text-sm font-medium text-zinc-300">Open Leads</CardTitle>
            <Users className="h-4 w-4 text-indigo-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-indigo-400">{metrics?.openLeads || 0}</div>
          </CardContent>
        </Card>

        {/* Verifications */}
        <Card className="bg-zinc-900 border-zinc-800 shadow-none hover:bg-zinc-800/50 transition-colors">
          <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0">
            <CardTitle className="text-sm font-medium text-zinc-300">Pending Verifications</CardTitle>
            <ShieldAlert className="h-4 w-4 text-amber-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-amber-400">{metrics?.pendingVerifications || 0}</div>
          </CardContent>
        </Card>

        {/* Renewals */}
        <Card className="bg-zinc-900 border-zinc-800 shadow-none hover:bg-zinc-800/50 transition-colors">
          <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0">
            <CardTitle className="text-sm font-medium text-zinc-300">Upcoming Renewals (14d)</CardTitle>
            <History className="h-4 w-4 text-blue-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-blue-400">{metrics?.leaseRenewalsDue || 0}</div>
          </CardContent>
        </Card>

        {/* SLA Breaches */}
        <Card className="bg-zinc-900 border-zinc-800 shadow-none hover:bg-zinc-800/50 transition-colors">
          <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0">
            <CardTitle className="text-sm font-medium text-zinc-300">SLA Breaches</CardTitle>
            <BadgeAlert className="h-4 w-4 text-red-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-red-400">{metrics?.slaBreachedLeads || 0}</div>
          </CardContent>
        </Card>

        {/* Higher level metrics */}
        {(isCity || isSuper) && (
          <>
            <Card className="bg-zinc-900 border-zinc-800 shadow-none hover:bg-zinc-800/50 transition-colors">
              <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0">
                <CardTitle className="text-sm font-medium text-zinc-300">Pending Payouts</CardTitle>
                <CreditCard className="h-4 w-4 text-emerald-500" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold text-emerald-400">{metrics?.pendingPayouts || 0}</div>
              </CardContent>
            </Card>

            <Card className="bg-zinc-900 border-zinc-800 shadow-none hover:bg-zinc-800/50 transition-colors">
              <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0">
                <CardTitle className="text-sm font-medium text-zinc-300">Closed Deals (MTD)</CardTitle>
                <FileText className="h-4 w-4 text-zinc-500" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold text-zinc-100">{metrics?.closedDealsMTD || 0}</div>
              </CardContent>
            </Card>

            <Card className="bg-zinc-900 border-zinc-800 shadow-none hover:bg-zinc-800/50 transition-colors">
              <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0">
                <CardTitle className="text-sm font-medium text-zinc-300">Active Disputes</CardTitle>
                <Activity className="h-4 w-4 text-amber-500" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold text-amber-400">{metrics?.activeDisputes || 0}</div>
              </CardContent>
            </Card>
          </>
        )}
      </div>
    </div>
  );
}
