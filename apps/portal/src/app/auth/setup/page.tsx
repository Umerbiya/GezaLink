'use client';

import React, { useState, useEffect } from 'react';
import { createBrowserClient } from '@supabase/ssr';
import { useRouter } from 'next/navigation';

export default function SetupPage() {
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const router = useRouter();

  useEffect(() => {
    async function verifySetup() {
      const supabase = createBrowserClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
      );
      
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        router.replace('/auth/login');
        return;
      }
      
      // Since admin-seeded accounts via API already create the Profile row atomically in packages/api/src/users.ts,
      // this setup page just functions as a gateway to verify the session and redirect.
      router.replace('/dashboard');
    }
    
    verifySetup();
  }, [router]);

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-gray-900 text-white p-4">
      <div className="max-w-md w-full p-8 bg-gray-800 rounded-lg shadow-xl text-center border border-gray-700">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-indigo-500 mx-auto mb-6"></div>
        <h2 className="text-2xl font-bold mb-2">Setting up your workspace...</h2>
        <p className="text-gray-400 mb-6">
          We are preparing your KirayLink dashboard. Please wait a moment.
        </p>
        {error && <div className="text-red-500 text-sm bg-red-500/10 p-3 rounded">{error as any}</div>}
      </div>
    </div>
  );
}
