import React from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { getMyProfile, getDashboardMetrics, getCityAdminDashboard } from '@Gezalink/api';
import { CityAdminSection } from '@/components/dashboard/CityAdminSection';
import { Building2, ShieldAlert } from 'lucide-react';

export default async function DashboardOverview() {
  const { data: profile } = await getMyProfile();

  const { data: metrics } = await getDashboardMetrics();

  const isCity = profile?.role === 'city_admin';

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

      </div>

      {cityDashboard && <CityAdminSection data={cityDashboard} />}
    </div>
  );
}
