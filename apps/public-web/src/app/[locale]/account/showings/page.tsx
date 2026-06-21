import { Suspense } from 'react';
import { getTenantShowings } from '@kiraylink/api/public/showings';
import { ShowingListClient } from './ShowingListClient';
import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'My Showing Requests | KirayLink',
};

export default async function TenantShowingsPage() {
  const { data: showings, error } = await getTenantShowings();

  if (error || !showings) {
    return (
      <div className="p-8 text-center text-rose-600">
        <p>Failed to load showing requests. Please try again later.</p>
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto py-8 px-4 sm:px-6 lg:px-8">
      <h1 className="text-2xl font-bold tracking-tight text-slate-900 mb-6">
        My Showing Requests
      </h1>
      <Suspense fallback={
        <div className="animate-pulse space-y-4">
          <div className="h-24 bg-slate-200 rounded-xl"></div>
          <div className="h-24 bg-slate-200 rounded-xl"></div>
        </div>
      }>
        <ShowingListClient initialShowings={showings} />
      </Suspense>
    </div>
  );
}
