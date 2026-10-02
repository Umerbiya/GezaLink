'use client';

import React, { useState, useEffect } from 'react';
import { authClient } from '@Gezalink/auth/client';
import { useRouter } from 'next/navigation';

export default function SetupPage() {
  const [error] = useState('');
  const router = useRouter();
  const { data: session, isPending } = authClient.useSession();

  useEffect(() => {
    // Wait for the session to resolve before deciding. The Supabase version read
    // a synchronous local session, so it could branch immediately; `useSession()`
    // starts as `{ data: null, isPending: true }`, and treating that first render
    // as "no session" would bounce every arriving user straight back to login.
    if (isPending) return;

    if (!session) {
      router.replace('/auth/login');
      return;
    }

    // Admin-seeded accounts already create the Profile row atomically in
    // packages/api/src/users.ts, so this page is only a gateway: confirm the
    // session exists, then hand off to the dashboard.
    router.replace('/admin');
  }, [session, isPending, router]);

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-gray-900 text-white p-4">
      <div className="max-w-md w-full p-8 bg-gray-800 rounded-lg shadow-xl text-center border border-gray-700">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-indigo-500 mx-auto mb-6"></div>
        <h2 className="text-2xl font-bold mb-2">Setting up your workspace...</h2>
        <p className="text-gray-400 mb-6">
          We are preparing your Gezalink dashboard. Please wait a moment.
        </p>
        {error && <div className="text-red-500 text-sm bg-red-500/10 p-3 rounded">{error as any}</div>}
      </div>
    </div>
  );
}
