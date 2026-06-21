import Link from 'next/link';
import {
  MapPin,
  Phone,
  Mail,
  Facebook,
  Twitter,
  Instagram,
  Linkedin,
  Youtube,
  Smartphone,
} from 'lucide-react';
import { LanguageSwitcher } from './language-switcher';

/* ── Types ─────────────────────────────────────────────────────────────────── */

interface FooterLink {
  label: string;
  href: string;
}

interface FooterSection {
  title: string;
  links: FooterLink[];
}

/* ── Data ───────────────────────────────────────────────────────────────────── */

const REAL_ESTATE_LINKS: FooterSection = {
  title: 'Real Estate in Addis Ababa',
  links: [
    { label: 'Apartments in Bole', href: '/listings?subcity=bole&property_type=apartment' },
    { label: 'Houses in Kazanchis', href: '/listings?subcity=kazanchis&property_type=house' },
    { label: 'Properties in CMC', href: '/listings?subcity=cmc' },
    { label: 'Real Estate in Gerji', href: '/listings?subcity=gerji' },
    { label: 'Listings in Sarbet', href: '/listings?subcity=sarbet' },
    { label: 'Properties in Lebu', href: '/listings?subcity=lebu' },
    { label: 'Condos in Ayat', href: '/listings?subcity=ayat&property_type=condo' },
    { label: 'Commercial in Piassa', href: '/listings?subcity=piassa&property_type=commercial' },
    { label: 'Offices in Meskel Square', href: '/listings?subcity=meskel_square&property_type=commercial' },
    { label: 'All Sub-Cities', href: '/listings' },
  ],
};



const CORPORATE_LINKS: FooterSection = {
  title: 'Corporate',
  links: [
    { label: 'About KirayLink', href: '/about' },
    { label: 'Careers', href: '/careers' },
    { label: 'Press & Media', href: '/press' },
    { label: 'Contact Us', href: '/contact' },
    { label: 'Advertise with Us', href: '/advertise' },
    { label: 'Broker Partners', href: '/brokers/apply' },
    { label: 'List Your Property', href: '/submit' },
    { label: 'News & Insights', href: '/blog' },
    { label: 'Help Center', href: '/help' },
  ],
};

const SOCIAL_LINKS = [
  { label: 'Facebook', href: 'https://facebook.com/kiraylink', icon: <Facebook size={18} /> },
  { label: 'Twitter / X', href: 'https://twitter.com/kiraylink', icon: <Twitter size={18} /> },
  { label: 'Instagram', href: 'https://instagram.com/kiraylink', icon: <Instagram size={18} /> },
  { label: 'LinkedIn', href: 'https://linkedin.com/company/kiraylink', icon: <Linkedin size={18} /> },
  { label: 'YouTube', href: 'https://youtube.com/@kiraylink', icon: <Youtube size={18} /> },
] as const;

const LEGAL_LINKS: FooterLink[] = [
  { label: 'Privacy Policy', href: '/legal/privacy' },
  { label: 'Terms of Service', href: '/legal/terms' },
  { label: 'Cookie Policy', href: '/legal/cookies' },
  { label: 'Do Not Sell My Info', href: '/legal/do-not-sell' },
];

/* ── App Store Badge ─────────────────────────────────────────────────────────── */

function AppStoreBadge({
  store,
  href,
}: {
  store: 'apple' | 'google';
  href: string;
}) {
  const isApple = store === 'apple';
  return (
    <Link
      href={href}
      id={`footer-badge-${store}`}
      target="_blank"
      rel="noopener noreferrer"
      className="flex h-11 items-center gap-3 rounded-xl border border-slate-700 bg-slate-800 px-4 transition-colors hover:border-indigo-500 hover:bg-slate-750"
      aria-label={isApple ? 'Download on the App Store' : 'Get it on Google Play'}
    >
      <Smartphone size={20} className="text-slate-300" />
      <div className="text-left">
        <p className="text-[10px] font-medium text-slate-400">
          {isApple ? 'Download on the' : 'Get it on'}
        </p>
        <p className="text-[13px] font-bold leading-tight text-white">
          {isApple ? 'App Store' : 'Google Play'}
        </p>
      </div>
    </Link>
  );
}

/* ── Link Column ────────────────────────────────────────────────────────────── */

function FooterColumn({ section }: { section: FooterSection }) {
  return (
    <div>
      <h3 className="mb-4 text-sm font-bold uppercase tracking-widest text-slate-100">
        {section.title}
      </h3>
      <ul className="space-y-2.5">
        {section.links.map((link) => (
          <li key={link.href}>
            <Link
              href={link.href}
              className="text-sm text-slate-400 transition-colors hover:text-white"
            >
              {link.label}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ── Main Footer ─────────────────────────────────────────────────────────────── */

export function Footer() {
  const currentYear = new Date().getFullYear();

  return (
    <footer className="bg-slate-900 text-slate-300">
      {/* ── Top Tier: 4-Column Grid ──────────────────────────────────────── */}
      <div className="mx-auto max-w-screen-xl px-4 pb-12 pt-16 md:px-6">
        <div className="grid grid-cols-1 gap-10 md:grid-cols-2 lg:grid-cols-3">

          {/* Column 1: Brand + Contact + App Badges */}
          <div>
            {/* Brand */}
            <Link
              href="/"
              className="flex items-center gap-2 text-2xl font-extrabold tracking-tight text-white"
              aria-label="KirayLink Home"
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-sm font-black text-white">
                K
              </span>
              kiraylink<span className="text-indigo-400">.</span>
              <span className="text-sm text-slate-400 font-normal ml-2 tracking-normal font-ethiopic">ኪራይ ሊንክ</span>
            </Link>

            <p className="mt-4 text-sm leading-relaxed text-slate-400">
              Ethiopia&apos;s most trusted marketplace for verified properties in Addis Ababa and beyond.
            </p>

            {/* Contact */}
            <address className="mt-5 space-y-2 not-italic">
              <div className="flex items-start gap-2.5 text-sm text-slate-400">
                <MapPin size={15} className="mt-0.5 flex-shrink-0 text-indigo-400" />
                <span>Bole Road, Addis Ababa, Ethiopia</span>
              </div>
              <div className="flex items-center gap-2.5 text-sm text-slate-400">
                <Phone size={15} className="flex-shrink-0 text-indigo-400" />
                <a href="tel:+251900000000" className="hover:text-white transition-colors">+251 900 000 000</a>
              </div>
              <div className="flex items-center gap-2.5 text-sm text-slate-400">
                <Mail size={15} className="flex-shrink-0 text-indigo-400" />
                <a href="mailto:support@kiraylink.com" className="hover:text-white transition-colors">support@kiraylink.com</a>
              </div>
            </address>

            {/* App Badges */}
            <div className="mt-6 flex flex-col gap-3 sm:flex-row lg:flex-col">
              <AppStoreBadge store="apple" href="https://apps.apple.com" />
              <AppStoreBadge store="google" href="https://play.google.com" />
            </div>

            {/* Social Links */}
            <div className="mt-6 flex items-center gap-3">
              {SOCIAL_LINKS.map((s) => (
                <a
                  key={s.label}
                  href={s.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={s.label}
                  className="flex h-9 w-9 items-center justify-center rounded-full border border-slate-700 text-slate-400 transition-all hover:border-indigo-500 hover:text-white"
                >
                  {s.icon}
                </a>
              ))}
            </div>
          </div>

          {/* Column 2: Real Estate */}
          <FooterColumn section={REAL_ESTATE_LINKS} />



          {/* Column 4: Corporate */}
          <FooterColumn section={CORPORATE_LINKS} />
        </div>
      </div>

      {/* ── Bottom Tier: Legal Ribbon ─────────────────────────────────────── */}
      <div className="border-t border-slate-800">
        <div className="mx-auto flex max-w-screen-xl flex-col items-center justify-between gap-4 px-4 py-5 md:flex-row md:px-6">
          <p className="text-xs text-slate-500">
            © {currentYear} KirayLink Technologies PLC. All rights reserved. Made in Ethiopia 🇪🇹
          </p>
          <nav className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2" aria-label="Legal navigation">
            {LEGAL_LINKS.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                className="text-xs text-slate-500 transition-colors hover:text-slate-300"
              >
                {link.label}
              </Link>
            ))}
            <div className="ml-4 border-l border-slate-700 pl-4">
              <LanguageSwitcher />
            </div>
          </nav>
        </div>
      </div>
    </footer>
  );
}
