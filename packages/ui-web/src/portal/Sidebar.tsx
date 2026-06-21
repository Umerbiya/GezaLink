'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { PortalRole } from '@kiraylink/api';
import {
  LayoutDashboard,
  MapPin,
  Users,
  Briefcase,
  Home,
  UserCheck,
  Calendar,
  CreditCard,
  Settings,
  ShieldAlert,
  Sliders,
  Menu,
  X
} from 'lucide-react';

interface NavItem {
  label: string;
  href: string;
  icon: React.ReactNode;
  allowedRoles: PortalRole[];
}

const NAV_ITEMS: NavItem[] = [
  { label: 'Dashboard', href: '/portal/dashboard', icon: <LayoutDashboard className="w-5 h-5" />, allowedRoles: ['super_admin', 'city_admin', 'subcity_admin'] },
  { label: 'Geography', href: '/portal/geography', icon: <MapPin className="w-5 h-5" />, allowedRoles: ['super_admin'] },
  { label: 'Users', href: '/portal/users', icon: <Users className="w-5 h-5" />, allowedRoles: ['super_admin', 'city_admin'] },
  { label: 'Brokers', href: '/portal/brokers', icon: <Briefcase className="w-5 h-5" />, allowedRoles: ['subcity_admin', 'city_admin'] },
  { label: 'Listings', href: '/portal/listings', icon: <Home className="w-5 h-5" />, allowedRoles: ['super_admin', 'city_admin', 'subcity_admin'] },
  { label: 'Leads', href: '/portal/leads', icon: <UserCheck className="w-5 h-5" />, allowedRoles: ['city_admin', 'subcity_admin'] },
  { label: 'Showings', href: '/portal/showings', icon: <Calendar className="w-5 h-5" />, allowedRoles: ['subcity_admin'] },
  { label: 'Transactions', href: '/portal/transactions', icon: <CreditCard className="w-5 h-5" />, allowedRoles: ['super_admin', 'city_admin', 'subcity_admin'] },
  { label: 'Payouts', href: '/portal/payouts', icon: <CreditCard className="w-5 h-5" />, allowedRoles: ['city_admin'] },
  { label: 'Commission Settings', href: '/portal/commission', icon: <Settings className="w-5 h-5" />, allowedRoles: ['super_admin'] },
  { label: 'Audit Log', href: '/portal/audit', icon: <ShieldAlert className="w-5 h-5" />, allowedRoles: ['super_admin', 'city_admin'] },
  { label: 'System Config', href: '/portal/config', icon: <Sliders className="w-5 h-5" />, allowedRoles: ['super_admin'] },
];

interface SidebarProps {
  role: PortalRole;
  profileName: string;
  profileInitial: string;
}

export function Sidebar({ role, profileName, profileInitial }: SidebarProps) {
  const pathname = usePathname();
  const [isOpen, setIsOpen] = useState(false);

  const filteredNav = NAV_ITEMS.filter((item) => item.allowedRoles.includes(role));

  return (
    <>
      {/* Mobile toggle */}
      <div className="md:hidden flex items-center justify-between bg-gray-900 p-4 border-b border-gray-700 w-full shrink-0 z-50">
        <h1 className="text-lg font-bold text-white">KirayLink</h1>
        <button onClick={() => setIsOpen(!isOpen)} className="text-gray-400 hover:text-white">
          {isOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
        </button>
      </div>

      {/* Sidebar overlay for mobile */}
      {isOpen && (
        <div 
          className="fixed inset-0 bg-black bg-opacity-50 z-40 md:hidden" 
          onClick={() => setIsOpen(false)}
        />
      )}

      {/* Sidebar Content */}
      <aside className={`
        fixed md:static inset-y-0 left-0 z-50 w-64 bg-gray-800 border-r border-gray-700 flex flex-col
        transition-transform duration-300 ease-in-out
        ${isOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'}
      `}>
        <div className="h-16 hidden md:flex items-center px-6 border-b border-gray-700 shrink-0">
          <h1 className="text-xl font-bold text-white tracking-wider">KirayLink</h1>
        </div>

        <div className="flex-1 overflow-y-auto py-4">
          <nav className="space-y-1 px-3">
            {filteredNav.map((item) => {
              const isActive = pathname === item.href || pathname.startsWith(`${item.href}/`);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setIsOpen(false)}
                  className={`
                    flex items-center px-3 py-2 text-sm font-medium rounded-md group transition-colors
                    ${isActive 
                      ? 'bg-blue-600 bg-opacity-10 text-blue-500' 
                      : 'text-gray-300 hover:bg-gray-700 hover:text-white'
                    }
                  `}
                >
                  <span className={`mr-3 shrink-0 ${isActive ? 'text-blue-500' : 'text-gray-400 group-hover:text-white'}`}>
                    {item.icon}
                  </span>
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="p-4 border-t border-gray-700 bg-gray-900 shrink-0">
          <div className="flex items-center space-x-3">
            <div className="h-10 w-10 shrink-0 rounded-full bg-blue-600 flex items-center justify-center text-sm font-bold text-white uppercase shadow-sm">
              {profileInitial}
            </div>
            <div className="flex flex-col overflow-hidden">
              <span className="text-sm font-medium text-white truncate">{profileName}</span>
              <span className="text-xs text-gray-400 capitalize truncate">{role.replace('_', ' ')}</span>
            </div>
          </div>
        </div>
      </aside>
    </>
  );
}
