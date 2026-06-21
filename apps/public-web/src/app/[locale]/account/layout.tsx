import Link from 'next/link';
import { Home, List, Calendar, Bookmark, Settings, LogOut } from 'lucide-react';

export default function AccountLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-[calc(100vh-64px)] bg-slate-50">
      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        <div className="flex flex-col gap-8 md:flex-row">
          
          {/* Sidebar */}
          <div className="w-full md:w-64 flex-shrink-0">
            <nav className="flex flex-col gap-1 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
              <Link href="/account" className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 hover:text-indigo-600">
                <Home size={18} /> Dashboard
              </Link>
              <Link href="/account/leads" className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 hover:text-indigo-600">
                <List size={18} /> My Leads
              </Link>
              <Link href="/account/showings" className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 hover:text-indigo-600">
                <Calendar size={18} /> My Showings
              </Link>
              <Link href="/account/saved" className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 hover:text-indigo-600">
                <Bookmark size={18} /> Saved Listings
              </Link>
              
              <div className="my-2 border-t border-slate-100"></div>
              
              <Link href="/account/settings" className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 hover:text-indigo-600">
                <Settings size={18} /> Settings
              </Link>
              
              <form action="/auth/logout" method="POST" className="w-full">
                <button type="submit" className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-rose-600 hover:bg-rose-50">
                  <LogOut size={18} /> Sign out
                </button>
              </form>
            </nav>
          </div>

          {/* Main Content */}
          <div className="flex-1">
            {children}
          </div>
          
        </div>
      </div>
    </div>
  );
}
