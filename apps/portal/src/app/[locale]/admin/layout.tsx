import { redirect } from 'next/navigation';
import { getMyProfile, getInAppNotifications } from '@Gezalink/api';
import { isStaffRole } from '@Gezalink/core-sdk/roles';
import { Sidebar } from '@/components/layout/Sidebar';
import { TopBar } from '@/components/layout/TopBar';
import { BlockedBanner } from '@/components/layout/BlockedBanner';
import { IdleTimeout } from '@/components/layout/IdleTimeout';
import React from 'react';

// A simple RoleGuard implementation inside the layout since it's a Server Component
export default async function PortalLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { data: profile, error } = await getMyProfile();

  if (error || !profile) {
    redirect('/auth/login?error=unauthorized');
  }

  if (!isStaffRole(profile.role)) {
    redirect('/auth/login?error=unauthorized');
  }

  // Deleted accounts are terminal — no portal access (defence-in-depth; the
  // middleware already blocks them). A suspended account that gets this far (the
  // middleware's deny-list normally stops it) gets a read-only session with a
  // persistent banner (§0.1, §1.5).
  if (profile.status === 'deleted') {
    redirect('/auth/login?error=revoked');
  }
  const isBlocked = profile.status === 'suspended';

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
          // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the rows carry `created_at` as a Date, TopBar's InAppNotification types it as a string (follow-up: align that type)
          initialNotifications={(initialNotifications ?? []) as any[]}
          role={profile.role}
          profileName={profile.full_name || 'Unknown User'}
          profileInitial={profile.full_name?.charAt(0) || 'U'}
        />

        {isBlocked ? <BlockedBanner /> : null}

        <main className="flex-1 overflow-y-auto p-6 md:p-8">
          {children}
        </main>
      </div>

      {/* Idle-session policy (§6.7): sign out after 12h of inactivity. */}
      <IdleTimeout />
    </div>
  );
}
