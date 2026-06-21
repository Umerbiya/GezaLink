'use client';

import React from 'react';

export function CreateBrokerModal({ actorRole, subCities }: { actorRole: string, subCities: any[] }) {
  return (
    <button className="px-4 py-2 bg-indigo-500 hover:bg-indigo-600 text-white rounded font-medium text-sm transition-colors">
      Create Broker
    </button>
  );
}
