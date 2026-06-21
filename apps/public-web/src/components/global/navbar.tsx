'use client';

import Link from 'next/link';
import { useState, useRef, useEffect } from 'react';
import {
  Heart,
  Search,
  LogIn,
  Menu,
  X,
  ChevronDown,
  Home,
  Key,
  BarChart2,
  Briefcase,
  Users,
  Smartphone,
  Building2,
  BookOpen,
  MapPin,
  User,
  LogOut,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { createBrowserClient } from '@supabase/ssr';
import { LanguageSwitcher } from './language-switcher';
import { NavbarSearchBar } from './navbar-search-bar';
import { NotificationBell } from './notification-bell';

/* ── Types ─────────────────────────────────────────────────────────────────── */

interface DropdownItem {
  label: string;
  href: string;
  icon: React.ReactNode;
  description: string;
}

interface NavItem {
  label: string;
  href: string;
  dropdown?: DropdownItem[];
}

/* ── Nav data ───────────────────────────────────────────────────────────────── */

const NAV_ITEMS: NavItem[] = [
  {
    label: 'Buy',
    href: '/listings?purpose=sale',
    dropdown: [
      {
        label: 'Houses for Sale',
        href: '/listings?purpose=sale&property_type=house',
        icon: <Home size={16} />,
        description: 'Browse verified houses across Addis',
      },
      {
        label: 'Apartments for Sale',
        href: '/listings?purpose=sale&property_type=apartment',
        icon: <Building2 size={16} />,
        description: 'Studio to 4BR, all sub-cities',
      },
      {
        label: 'Commercial Spaces',
        href: '/listings?purpose=sale&property_type=commercial',
        icon: <Briefcase size={16} />,
        description: 'Offices, shops & warehouses',
      },
    ],
  },
  {
    label: 'Rent',
    href: '/listings?purpose=rent',
    dropdown: [
      {
        label: 'Rent an Apartment',
        href: '/listings?purpose=rent&property_type=apartment',
        icon: <Key size={16} />,
        description: 'Monthly & short-term leases',
      },
      {
        label: 'Rent a House',
        href: '/listings?purpose=rent&property_type=house',
        icon: <Home size={16} />,
        description: 'Family homes in all sub-cities',
      },
      {
        label: 'Commercial Lease',
        href: '/listings?purpose=rent&property_type=commercial',
        icon: <Briefcase size={16} />,
        description: 'Prime office & retail space',
      },
    ],
  },
  {
    label: 'Map View',
    href: '/map',
  },
  {
    label: 'List a Property',
    href: '/submit',
    dropdown: [
      {
        label: 'Submit Your Property',
        href: '/submit',
        icon: <Building2 size={16} />,
        description: 'Reach thousands of verified buyers',
      },
    ],
  },
];

/* ── Dropdown Menu ──────────────────────────────────────────────────────────── */

interface DropdownMenuProps {
  items: DropdownItem[];
  isOpen: boolean;
}

function DropdownMenu({ items, isOpen }: DropdownMenuProps) {
  return (
    <div
      className={`
        absolute left-1/2 top-full z-50 mt-2 w-72 -translate-x-1/2
        rounded-xl border border-slate-200 bg-white shadow-xl shadow-slate-200/60
        transition-all duration-200
        ${isOpen ? 'pointer-events-auto translate-y-0 opacity-100' : 'pointer-events-none -translate-y-2 opacity-0'}
      `}
    >
      <div className="p-2">
        {items.map((item) => (
          <Link
            key={item.href}
            href={item.href}
            className="flex items-start gap-3 rounded-lg px-3 py-2.5 transition-colors hover:bg-slate-50"
          >
            <span className="mt-0.5 flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-md bg-indigo-50 text-indigo-600">
              {item.icon}
            </span>
            <div>
              <p className="text-sm font-semibold text-slate-900">{item.label}</p>
              <p className="text-xs text-slate-500">{item.description}</p>
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}

/* ── Main NavBar ────────────────────────────────────────────────────────────── */

export function Navbar({ user }: { user?: { id: string; full_name: string | null; role: string } | null }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [openDropdown, setOpenDropdown] = useState<string | null>(null);
  const [mobileExpanded, setMobileExpanded] = useState<string | null>(null);
  const [userDropdownOpen, setUserDropdownOpen] = useState(false);
  const navRef = useRef<HTMLElement>(null);
  const router = useRouter();

  // Close dropdown when clicking outside
  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (navRef.current && !navRef.current.contains(e.target as Node)) {
        setOpenDropdown(null);
        setUserDropdownOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, []);

  // Lock scroll when mobile menu is open
  useEffect(() => {
    document.body.style.overflow = mobileOpen ? 'hidden' : '';
    return () => { document.body.style.overflow = ''; };
  }, [mobileOpen]);

  function toggleDropdown(label: string) {
    setOpenDropdown((prev) => (prev === label ? null : label));
  }

  const handleSignOut = async () => {
    const supabase = createBrowserClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
    );
    await supabase.auth.signOut();
    setUserDropdownOpen(false);
    setMobileOpen(false);
    router.refresh(); // Refresh Server Components to reflect sign out
  };

  return (
    <header ref={navRef} className="sticky top-0 z-50 w-full">
      {/* ── Utility Bar ──────────────────────────────────────────────────── */}
      <div className="hidden h-8 items-center justify-end border-b border-slate-100 bg-slate-50 px-6 md:flex">
        <div className="mx-auto flex w-full max-w-screen-xl items-center justify-end gap-6">
          <Link
            href="https://portal.kiraylink.com"
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-1.5 text-xs font-medium text-slate-500 transition-colors hover:text-indigo-600"
          >
            <LogIn size={12} />
            Agent Portal Login
          </Link>
          <Link
            href="#download"
            className="flex items-center gap-1.5 text-xs font-medium text-slate-500 transition-colors hover:text-indigo-600"
          >
            <Smartphone size={12} />
            Download App
          </Link>
          <LanguageSwitcher />
        </div>
      </div>

      {/* ── Main Nav ─────────────────────────────────────────────────────── */}
      <div className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex h-16 w-full max-w-screen-xl items-center justify-between px-4 md:px-6">

          {/* Brand Logo */}
          <Link
            href="/"
            className="flex items-center gap-2 text-2xl font-extrabold tracking-tight text-slate-900"
            aria-label="KirayLink Home"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-sm font-black text-white">
              K
            </span>
            kiraylink
            <span className="text-indigo-600">.</span>
          </Link>

          <NavbarSearchBar />

          {/* Desktop Nav Links */}
          <nav className="hidden items-center gap-1 md:flex" aria-label="Main navigation">
            {NAV_ITEMS.map((item) => (
              <div key={item.label} className="relative">
                {item.dropdown ? (
                  <button
                    type="button"
                    id={`nav-${item.label.toLowerCase().replace(/\s/g, '-')}`}
                    onClick={() => toggleDropdown(item.label)}
                    onMouseEnter={() => setOpenDropdown(item.label)}
                    onMouseLeave={() => setOpenDropdown(null)}
                    aria-expanded={openDropdown === item.label}
                    aria-haspopup="true"
                    className={`flex items-center gap-1 rounded-lg px-3.5 py-2 text-sm font-semibold transition-colors ${openDropdown === item.label
                      ? 'bg-indigo-50 text-indigo-600'
                      : 'text-slate-700 hover:bg-slate-50 hover:text-slate-900'
                      }`}
                  >
                    {item.label}
                    <ChevronDown
                      size={14}
                      className={`transition-transform duration-200 ${openDropdown === item.label ? 'rotate-180' : ''}`}
                    />
                  </button>
                ) : (
                  <Link
                    href={item.href}
                    className="rounded-lg px-3.5 py-2 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50 hover:text-slate-900"
                  >
                    {item.label}
                  </Link>
                )}

                {item.dropdown && (
                  <div
                    onMouseEnter={() => setOpenDropdown(item.label)}
                    onMouseLeave={() => setOpenDropdown(null)}
                  >
                    <DropdownMenu
                      items={item.dropdown}
                      isOpen={openDropdown === item.label}
                    />
                  </div>
                )}
              </div>
            ))}
          </nav>

          {/* Desktop Right Actions */}
          <div className="hidden items-center gap-2 md:flex">
            {/* <Link
              href="/saved"
              id="nav-saved-homes"
              className="flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900"
            >
              <Heart size={17} />
              <span className="hidden lg:inline">Saved Homes</span>
            </Link>
            <Link
              href="/saved/searches"
              id="nav-saved-searches"
              className="flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900"
            >
              <Search size={17} />
              <span className="hidden lg:inline">Saved Searches</span>
            </Link> */}

            {user ? (
              <>
                <NotificationBell userId={user.id} />
                <div className="relative ml-2">
                  <button
                    onClick={() => setUserDropdownOpen(!userDropdownOpen)}
                    className="flex items-center gap-2 rounded-full border border-slate-200 bg-white p-1 pl-1 pr-3 transition-colors hover:bg-slate-50"
                  >
                    <div className="flex h-8 w-8 items-center justify-center rounded-full bg-indigo-100 font-bold text-indigo-700">
                      {user.full_name?.charAt(0).toUpperCase() || 'U'}
                    </div>
                    <span className="max-w-[100px] truncate text-sm font-bold text-slate-700">
                      {user.full_name?.split(' ')[0] || 'User'}
                    </span>
                    <ChevronDown size={14} className="text-slate-400" />
                  </button>

                  {userDropdownOpen && (
                    <div className="absolute right-0 top-full mt-2 w-48 overflow-hidden rounded-xl border border-slate-100 bg-white shadow-lg">
                      <div className="border-b border-slate-100 px-4 py-3">
                        <p className="truncate text-sm font-bold text-slate-900">{user.full_name}</p>
                        <p className="truncate text-xs text-slate-500 capitalize">{user.role}</p>
                      </div>
                      <div className="p-1">
                        <Link
                          href="/account"
                          onClick={() => setUserDropdownOpen(false)}
                          className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 hover:text-indigo-600"
                        >
                          <User size={16} /> My Account
                        </Link>
                        <button
                          onClick={handleSignOut}
                          className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium text-red-600 hover:bg-red-50"
                        >
                          <LogOut size={16} /> Sign out
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </>
            ) : (
              <Link
                href="/auth/login"
                id="nav-cta-login"
                className="ml-1 inline-flex items-center gap-2 rounded-full bg-indigo-600 px-5 py-2 text-sm font-bold text-white shadow-sm transition-all hover:bg-indigo-700 hover:shadow-md active:scale-95"
              >
                <LogIn size={15} />
                Sign Up / Log In
              </Link>
            )}
          </div>

          {/* Mobile Hamburger */}
          <button
            type="button"
            id="nav-mobile-toggle"
            className="flex h-10 w-10 items-center justify-center rounded-lg text-slate-700 transition-colors hover:bg-slate-100 md:hidden"
            onClick={() => setMobileOpen((prev) => !prev)}
            aria-expanded={mobileOpen}
            aria-label="Toggle navigation menu"
          >
            {mobileOpen ? <X size={22} /> : <Menu size={22} />}
          </button>
        </div>
      </div>

      {/* ── Mobile Drawer ────────────────────────────────────────────────── */}
      <div
        className={`fixed inset-0 top-[calc(2rem+4rem)] z-40 flex flex-col bg-white transition-transform duration-300 md:hidden ${mobileOpen ? 'translate-x-0' : '-translate-x-full'
          }`}
        aria-hidden={!mobileOpen}
      >
        <div className="flex-1 overflow-y-auto px-4 pb-8 pt-4">
          {/* Mobile utility links */}
          <div className="mb-4 flex items-center gap-4 border-b border-slate-100 pb-4">
            <Link
              href="https://portal.kiraylink.com"
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1.5 text-xs font-medium text-slate-500"
              onClick={() => setMobileOpen(false)}
            >
              <LogIn size={12} /> Agent Portal
            </Link>
            <Link
              href="#download"
              className="flex items-center gap-1.5 text-xs font-medium text-slate-500"
              onClick={() => setMobileOpen(false)}
            >
              <Smartphone size={12} /> Download App
            </Link>
          </div>

          {/* Mobile nav items */}
          <nav aria-label="Mobile navigation">
            {NAV_ITEMS.map((item) => (
              <div key={item.label} className="border-b border-slate-100">
                {item.dropdown ? (
                  <>
                    <button
                      type="button"
                      className="flex w-full items-center justify-between px-2 py-3.5 text-base font-semibold text-slate-900"
                      onClick={() =>
                        setMobileExpanded((prev) => (prev === item.label ? null : item.label))
                      }
                      aria-expanded={mobileExpanded === item.label}
                    >
                      {item.label}
                      <ChevronDown
                        size={18}
                        className={`transition-transform duration-200 ${mobileExpanded === item.label ? 'rotate-180 text-indigo-600' : 'text-slate-400'
                          }`}
                      />
                    </button>
                    {mobileExpanded === item.label && (
                      <div className="mb-2 space-y-1 pl-2">
                        {item.dropdown.map((sub) => (
                          <Link
                            key={sub.href}
                            href={sub.href}
                            className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm text-slate-700 transition-colors hover:bg-indigo-50 hover:text-indigo-600"
                            onClick={() => setMobileOpen(false)}
                          >
                            <span className="text-indigo-500">{sub.icon}</span>
                            {sub.label}
                          </Link>
                        ))}
                      </div>
                    )}
                  </>
                ) : (
                  <Link
                    href={item.href}
                    className="block px-2 py-3.5 text-base font-semibold text-slate-900"
                    onClick={() => setMobileOpen(false)}
                  >
                    {item.label}
                  </Link>
                )}
              </div>
            ))}
          </nav>

          {/* Mobile CTA */}
          <div className="mt-6 space-y-3">
            <Link
              href="/saved"
              className="flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-3 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50"
              onClick={() => setMobileOpen(false)}
            >
              <Heart size={17} className="text-indigo-500" /> Saved Homes
            </Link>

            {user ? (
              <div className="space-y-3">
                <Link
                  href="/account"
                  className="flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-3 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50"
                  onClick={() => setMobileOpen(false)}
                >
                  <User size={17} className="text-indigo-500" /> My Account
                </Link>
                <button
                  onClick={handleSignOut}
                  className="flex w-full items-center justify-center gap-2 rounded-full border border-red-200 bg-red-50 px-5 py-3 text-sm font-bold text-red-600 hover:bg-red-100"
                >
                  <LogOut size={15} /> Sign Out
                </button>
              </div>
            ) : (
              <Link
                href="/auth/login"
                className="flex items-center justify-center gap-2 rounded-full bg-indigo-600 px-5 py-3 text-sm font-bold text-white hover:bg-indigo-700"
                onClick={() => setMobileOpen(false)}
              >
                <LogIn size={15} /> Sign Up / Log In
              </Link>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
