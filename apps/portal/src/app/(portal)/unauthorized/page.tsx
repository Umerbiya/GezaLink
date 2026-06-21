import React from 'react';
import Link from 'next/link';

export const metadata = {
  title: 'Unauthorized | KirayLink',
};

export default function UnauthorizedPage() {
  return (
    <div className="flex flex-col items-center justify-center h-full">
      <div className="bg-gray-800 rounded-lg p-8 border border-gray-700 text-center max-w-md w-full">
        <h2 className="text-2xl font-bold text-red-500 mb-4">Access Denied</h2>
        <p className="text-gray-300 mb-6">
          You do not have the required permissions to view this page. If you believe this is an error, please contact your system administrator.
        </p>
        <Link 
          href="/portal/dashboard" 
          className="inline-block bg-blue-600 hover:bg-blue-700 text-white font-medium py-2 px-6 rounded transition-colors"
        >
          Return to Dashboard
        </Link>
      </div>
    </div>
  );
}
