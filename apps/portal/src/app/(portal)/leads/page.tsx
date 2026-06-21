import React from 'react';
import { redirect } from 'next/navigation';
import { getMyProfile } from '@kiraylink/api';

export const metadata = { title: 'Leads | KirayLink' };

export default async function LeadsPage() {
  const { data: profile } = await getMyProfile();
  if (!profile || !['city_admin', 'subcity_admin'].includes(profile.role)) {
    redirect('/portal/unauthorized');
  }

  return (
    <div className="bg-gray-800 rounded-lg p-6 border border-gray-700 h-full">
      <h2 className="text-xl font-bold mb-2">Leads</h2>
      <p className="text-gray-400 text-sm">This module is under construction.</p>
    </div>
  );
}
