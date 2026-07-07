import { redirect } from 'next/navigation';
import { getMyProfile, getInAppNotifications } from '@Gezalink/api';
import { Sidebar } from '@/components/layout/Sidebar';
import { TopBar } from '@/components/layout/TopBar';
import React from 'react';

// A simple RoleGuard implementation inside the layout since it's a Server Component
export default async function PortalLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { data: profile, error } = await getMyProfile();

  if (error || !profile) {
    redirect('/auth/login');
  }

  const allowedRoles = ['super_admin', 'city_admin', 'subcity_admin'];

  if (!allowedRoles.includes(profile.role)) {
    redirect('/auth/login');
  }

  // Pre-fetch initial notifications for SSR — the bell subscribes to realtime after hydration
  const { data: initialNotifications } = await getInAppNotifications();

  return (
    <div className="flex h-screen overflow-hidden bg-background text-foreground md:flex-row flex-col">
      <Sidebar
        role={profile.role}
        profileName={profile.full_name || 'Unknown User'}
        profileInitial={profile.full_name?.charAt(0) || 'U'}
      />

      {/* Main Content */}
      <div className="flex-1 flex flex-col overflow-hidden w-full relative bg-background">
        <TopBar
          recipientId={profile.id}
          initialNotifications={(initialNotifications ?? []) as any[]}
          role={profile.role}
          profileName={profile.full_name || 'Unknown User'}
          profileInitial={profile.full_name?.charAt(0) || 'U'}
        />

        <main className="flex-1 overflow-y-auto p-6 md:p-8">
          {children}
        </main>
      </div>
    </div>
  );
}
