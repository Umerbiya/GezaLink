'use client';

import { useState, useEffect, useRef } from 'react';
import { Drawer } from 'vaul';
import {
  MessageSquare, Check, X, ShieldCheck, MessageCircle,
  Send, Phone, PhoneCall, User, Mail, ChevronRight, LogIn,
} from 'lucide-react';
import Link from 'next/link';
import { submitLead, reUnlockContactLinks } from '@kiraylink/api/public/leads';

// ============================================================================
// TYPES
// ============================================================================

interface ContactAgentCTAProps {
  listingId: string;
  /** Whether the visitor has an active Supabase session */
  isAuthenticated: boolean;
  /** Populated only when authenticated */
  userProfile?: { id: string; full_name: string | null; phone_number: string | null } | null;
  /** Populated when this user already submitted a lead for this listing */
  existingLeadId?: string | null;
  /** Listing price as string (ETB) — passed from server to avoid passing Decimal */
  listingPrice: string;
  /** Threshold from SystemConfiguration.anti_leakage_threshold_etb */
  thresholdEtb: string;
  /** Status of the listing (active, rented, sold, etc) */
  listingStatus?: string;
}

// ============================================================================
// LOCAL STORAGE KEY
// ============================================================================
const LS_KEY = 'kiraylink_guest_contact_info';

const GUEST_CACHE_TTL_MS = 90 * 24 * 60 * 60 * 1000; // 90 days (§6.3)

interface GuestCache {
  name: string;
  phone: string;
  email: string;
  cachedAt?: number; // epoch ms — used for TTL eviction
}

function readGuestCache(): GuestCache {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return { name: '', phone: '', email: '' };
    const parsed = JSON.parse(raw) as GuestCache;
    // Evict if older than TTL (§6.3 — 90-day inactivity rule)
    if (parsed.cachedAt && Date.now() - parsed.cachedAt > GUEST_CACHE_TTL_MS) {
      localStorage.removeItem(LS_KEY);
      return { name: '', phone: '', email: '' };
    }
    return parsed;
  } catch {
    return { name: '', phone: '', email: '' };
  }
}

function writeGuestCache(cache: GuestCache) {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify({ ...cache, cachedAt: Date.now() }));
  } catch {
    // localStorage blocked (private mode, storage full) — silently ignore
  }
}

// ============================================================================
// ERROR MESSAGE HELPER
// ============================================================================
function humaniseError(code: string): string {
  const map: Record<string, string> = {
    LEAD_VELOCITY_EXCEEDED: 'You have reached the maximum number of leads for today (3). Please try again tomorrow.',
    PROFILE_PHONE_MISSING: 'Please add a phone number to your profile before submitting.',
    GUEST_NAME_REQUIRED: 'Please enter your full name.',
    GUEST_PHONE_INVALID: 'Please enter a valid Ethiopian phone number (e.g. 09XXXXXXXX or +251XXXXXXXXX).',
    TC_NOT_ACCEPTED: 'Please accept the Terms & Conditions to proceed.',
    BELOW_THRESHOLD: 'Direct contact is available for this listing. Please refresh the page.',
    NO_ACTIVE_ADMIN_FOR_SUBCITY: 'Our team is unavailable for this area right now. Please try again later.',
    ADMIN_PHONE_NOT_CONFIGURED: 'Agent contact not configured. Please call our support line.',
    LEAD_ALREADY_EXISTS: 'You have already submitted a lead for this listing.',
    UNAUTHENTICATED: 'Session expired. Please sign in again.',
  };
  return map[code] ?? `Something went wrong (${code}). Please try again.`;
}

// ============================================================================
// SUB-COMPONENTS
// ============================================================================

/** Shown after successful submission — WhatsApp/Telegram links + auth intercept */
function UnlockedState({
  links,
  isGuest,
  listingId,
  allowDirectCall,
  phone,
  email,
}: {
  links: { whatsapp: string; telegram: string | null };
  isGuest: boolean;
  listingId: string;
  allowDirectCall: boolean;
  phone: string;
  email: string;
}) {
  const isEthiopianPhone = /^(\+251|0)[97]\d{8}$/.test(phone.trim());
  return (
    <div className="space-y-3">
      {/* Success banner */}
      <div className="flex items-center justify-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-emerald-700 text-sm font-bold">
        <Check size={18} /> Application Sent!
      </div>

      {/* Call Now badge for allow_direct_call = true */}
      {allowDirectCall && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm font-bold text-rose-700">
          <PhoneCall size={16} className="flex-shrink-0" />
          <span>Call Now — Agent notified of your direct call preference</span>
        </div>
      )}

      <p className="text-center text-xs font-semibold text-slate-500">
        Our agent will respond within 2 hours
      </p>

      {/* Contact links */}
      <a
        href={links.whatsapp}
        target="_blank"
        rel="noopener noreferrer"
        id="whatsapp-contact-link"
        className="flex w-full items-center justify-center gap-2 rounded-xl bg-green-600 px-4 py-3.5 text-center text-sm font-bold text-white shadow-sm transition-colors hover:bg-green-700"
      >
        <MessageCircle size={16} /> Chat on WhatsApp
      </a>
      {links.telegram && (
        <a
          href={links.telegram}
          target="_blank"
          rel="noopener noreferrer"
          id="telegram-contact-link"
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-500 px-4 py-3.5 text-center text-sm font-bold text-white shadow-sm transition-colors hover:bg-blue-600"
        >
          <Send size={16} /> Chat on Telegram
        </a>
      )}

      {/* §2.6.5 — Post-submission auth intercept: two separate CTAs per spec */}
      {isGuest && (
        <div className="mt-2 rounded-xl border border-zinc-200 bg-zinc-50 p-4 text-sm space-y-3">
          <div>
            <p className="font-semibold text-zinc-900">Want to track this application?</p>
            <p className="mt-1 text-zinc-600 text-xs">
              Sign in to save your info and follow up on this lead from any device.
            </p>
          </div>
          {/* Path A — Phone OTP (local Ethiopian market) */}
          {isEthiopianPhone && (
            <Link
              href={`/auth/login?redirect=/listings/${listingId}`}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-indigo-700 transition-colors"
            >
              <Phone size={13} /> Sign in with Phone (OTP)
              <ChevronRight size={13} />
            </Link>
          )}
          {/* Path B — Email / Magic Link (diaspora or non-Ethiopian numbers) */}
          {(!isEthiopianPhone || !!email) && (
            <Link
              href={`/auth/login?method=email&redirect=/listings/${listingId}`}
              className="flex w-full items-center justify-center gap-2 rounded-lg border border-zinc-300 bg-white px-4 py-2.5 text-xs font-bold text-zinc-800 hover:bg-zinc-50 transition-colors"
            >
              <Mail size={13} /> Sign in with Email
              <ChevronRight size={13} />
            </Link>
          )}
        </div>
      )}
    </div>
  );
}

// ============================================================================
// MAIN COMPONENT
// ============================================================================

export function ContactAgentCTA({
  listingId,
  isAuthenticated,
  userProfile,
  existingLeadId,
  listingStatus,
}: ContactAgentCTAProps) {
  const [isModalOpen, setIsModalOpen] = useState(false);

  // Form state
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState("I'm interested in this property and would like to arrange a viewing.");
  const [allowDirectCall, setAllowDirectCall] = useState(false);
  const [tcAccepted, setTcAccepted] = useState(false);

  // Submission state
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const [unlockedLinks, setUnlockedLinks] = useState<{
    whatsapp: string;
    telegram: string | null;
  } | null>(null);
  const [submittedAsGuest, setSubmittedAsGuest] = useState(false);
  const [submittedAllowDirectCall, setSubmittedAllowDirectCall] = useState(false);

  // §2.6.3 — Auto-fill from localStorage on modal open (guests only)
  const didAutoFill = useRef(false);
  useEffect(() => {
    if (isModalOpen && !isAuthenticated && !didAutoFill.current) {
      const cache = readGuestCache();
      if (cache.name) setName(cache.name);
      if (cache.phone) setPhone(cache.phone);
      if (cache.email) setEmail(cache.email);
      didAutoFill.current = true;
    }
  }, [isModalOpen, isAuthenticated]);

  // Pre-fill authenticated user's data when modal opens
  useEffect(() => {
    if (isAuthenticated && userProfile) {
      setName(userProfile.full_name ?? '');
      setPhone(userProfile.phone_number ?? '');
    }
  }, [isAuthenticated, userProfile]);

  // State C — returning authenticated user who already submitted a lead
  useEffect(() => {
    let alive = true;
    if (existingLeadId && !unlockedLinks && isAuthenticated) {
      setIsLoading(true);
      reUnlockContactLinks(listingId).then((result) => {
        if (!alive) return;
        if (result.data) {
          setUnlockedLinks({ whatsapp: result.data.subcity_whatsapp, telegram: result.data.subcity_telegram });
        }
        setIsLoading(false);
      });
    }
    return () => { alive = false; };
  }, [existingLeadId, listingId, unlockedLinks, isAuthenticated]);

  // ── Submit handler ─────────────────────────────────────────────────────────
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tcAccepted) return;

    setIsLoading(true);
    setError('');

    const res = await submitLead({
      listingId,
      message,
      tcAccepted,
      prospectName: isAuthenticated ? undefined : name,
      prospectContact: isAuthenticated ? undefined : phone,
      prospectEmail: email || undefined,
      allowDirectCall,
    });

    if (res.error) {
      setError(humaniseError(res.error));
      setIsLoading(false);
      return;
    }

    if (res.data) {
      // §2.6.3 — Persist guest info to localStorage for future auto-fill
      if (!isAuthenticated) {
        writeGuestCache({ name, phone, email });
      }

      setUnlockedLinks({ whatsapp: res.data.subcity_whatsapp, telegram: res.data.subcity_telegram });
      setSubmittedAsGuest(res.data.isGuest);
      setSubmittedAllowDirectCall(allowDirectCall);
      setIsModalOpen(false);
    }

    setIsLoading(false);
  };

  // ── Render: Disabled (rented or sold) ──────────────────────────────────────
  if (listingStatus === 'rented' || listingStatus === 'sold') {
    const badgeText = listingStatus === 'rented' ? 'RENTED' : 'SOLD';
    return (
      <div className="flex flex-col items-center gap-3">
        <div className="inline-flex items-center rounded-full bg-slate-100 px-3 py-1 text-xs font-bold text-slate-500 uppercase tracking-widest border border-slate-200">
          {badgeText}
        </div>
        <button
          disabled
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-slate-200 px-4 py-3.5 text-center text-sm font-bold text-slate-400 cursor-not-allowed transition-all"
        >
          <MessageSquare size={16} />
          Contact Agent
        </button>
      </div>
    );
  }

  // ── Render: resolved (links already unlocked) ──────────────────────────────
  if (unlockedLinks) {
    return (
      <UnlockedState
        links={unlockedLinks}
        isGuest={submittedAsGuest}
        listingId={listingId}
        allowDirectCall={submittedAllowDirectCall}
        phone={phone}
        email={email}
      />
    );
  }

  // ── Render: loading (re-fetching links for returning user) ─────────────────
  if (isLoading && existingLeadId) {
    return (
      <div className="flex h-12 items-center justify-center text-sm text-slate-400">
        Loading contact links…
      </div>
    );
  }

  // ── Render: CTA button + modal ─────────────────────────────────────────────
  return (
    <Drawer.Root open={isModalOpen} onOpenChange={setIsModalOpen} direction="top">
      <Drawer.Trigger asChild>
        <button
          id="contact-agent-btn"
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-3.5 text-center text-sm font-bold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-50 transition-all"
        >
          <MessageSquare size={16} />
          Contact Agent
        </button>
      </Drawer.Trigger>

      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm" />
        <Drawer.Content
          aria-describedby={undefined}
          className="fixed inset-x-0 top-0 z-50 max-h-[90vh] overflow-y-auto rounded-b-2xl bg-white shadow-2xl outline-none sm:mx-auto sm:mt-4 sm:max-w-lg sm:rounded-2xl"
        >
            {/* Header */}
            <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-100 bg-white px-6 py-4">
              <Drawer.Title className="text-lg font-bold text-slate-900 flex items-center gap-2">
                <ShieldCheck size={20} className="text-zinc-700" /> Secure Contact Request
              </Drawer.Title>
              <Drawer.Close asChild>
                <button
                  aria-label="Close"
                  className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                >
                  <X size={20} />
                </button>
              </Drawer.Close>
            </div>

            <form onSubmit={handleSubmit} className="p-6 space-y-4">
              {/* Error banner */}
              {error && (
                <div className="rounded-xl bg-red-50 p-4 text-sm text-red-700 font-medium border border-red-200">
                  {error}
                </div>
              )}

              {/* ── Full Name ──────────────────────────────────────────────── */}
              <div>
                <label htmlFor="lead-name" className="mb-1 block text-sm font-medium text-slate-700">
                  Full Name <span className="text-red-500">*</span>
                </label>
                {isAuthenticated ? (
                  <>
                    <input
                      id="lead-name"
                      type="text"
                      value={name}
                      readOnly
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm text-slate-500 cursor-not-allowed outline-none"
                    />
                    <p className="mt-1 text-xs text-slate-400">Synced from your verified profile.</p>
                  </>
                ) : (
                  <div className="relative">
                    <User size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      id="lead-name"
                      type="text"
                      required
                      minLength={2}
                      maxLength={100}
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="e.g. Abebe Bikila"
                      className="w-full rounded-xl border border-slate-300 bg-white pl-9 pr-4 py-2.5 text-sm text-slate-900 outline-none focus:border-zinc-500 focus:ring-1 focus:ring-zinc-500"
                    />
                  </div>
                )}
              </div>

              {/* ── Phone Number ───────────────────────────────────────────── */}
              <div>
                <label htmlFor="lead-phone" className="mb-1 block text-sm font-medium text-slate-700">
                  Phone Number <span className="text-red-500">*</span>
                </label>
                {isAuthenticated ? (
                  <>
                    <input
                      id="lead-phone"
                      type="text"
                      value={phone}
                      readOnly
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm text-slate-500 cursor-not-allowed outline-none font-mono"
                    />
                    <p className="mt-1 text-xs text-slate-400">Verified number — prevents spam and spoofing.</p>
                  </>
                ) : (
                  <div className="relative">
                    <Phone size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      id="lead-phone"
                      type="tel"
                      required
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+251 9XX XXX XXX or 09XXXXXXXX"
                      className="w-full rounded-xl border border-slate-300 bg-white pl-9 pr-4 py-2.5 text-sm text-slate-900 outline-none font-mono focus:border-zinc-500 focus:ring-1 focus:ring-zinc-500"
                    />
                  </div>
                )}
              </div>

              {/* ── Email (optional) ───────────────────────────────────────── */}
              <div>
                <label htmlFor="lead-email" className="mb-1 block text-sm font-medium text-slate-700">
                  Email Address <span className="text-xs font-normal text-slate-400">(optional)</span>
                </label>
                <div className="relative">
                  <Mail size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    id="lead-email"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="your@email.com"
                    className="w-full rounded-xl border border-slate-300 bg-white pl-9 pr-4 py-2.5 text-sm text-slate-900 outline-none focus:border-zinc-500 focus:ring-1 focus:ring-zinc-500"
                  />
                </div>
              </div>

              {/* ── Message ────────────────────────────────────────────────── */}
              <div>
                <label htmlFor="lead-message" className="mb-1 block text-sm font-medium text-slate-700">
                  Notes / Questions <span className="text-red-500">*</span>
                </label>
                <textarea
                  id="lead-message"
                  required
                  minLength={20}
                  maxLength={1000}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  rows={4}
                  className="w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm text-slate-900 outline-none focus:border-zinc-500 focus:ring-1 focus:ring-zinc-500 resize-none"
                  placeholder="I am interested in this property..."
                />
                <div className="mt-1 flex justify-between text-xs text-slate-400">
                  <span>Minimum 20 characters</span>
                  <span>{message.length}/1000</span>
                </div>
              </div>

              {/* ── Allow Direct Call toggle ────────────────────────────────── */}
              <div className="flex items-start gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
                <div className="flex-1">
                  <p className="text-sm font-semibold text-slate-800 flex items-center gap-1.5">
                    <PhoneCall size={15} className="text-zinc-500" />
                    Allow Direct Call
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Our agent will call you directly. Adds a "Call Now" priority flag to your lead.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={allowDirectCall}
                  id="allow-direct-call-toggle"
                  onClick={() => setAllowDirectCall((v) => !v)}
                  className={`relative mt-0.5 h-6 w-11 flex-shrink-0 rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-1 ${
                    allowDirectCall ? 'bg-indigo-600' : 'bg-slate-300'
                  }`}
                >
                  <span
                    className={`block h-4 w-4 rounded-full bg-white shadow-sm transition-transform ${
                      allowDirectCall ? 'translate-x-6' : 'translate-x-1'
                    } mt-1`}
                  />
                </button>
              </div>

              {/* ── T&C ────────────────────────────────────────────────────── */}
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                <div className="h-24 overflow-y-auto pr-2 text-xs text-slate-500 space-y-2 mb-3 scrollbar-thin scrollbar-thumb-slate-300">
                  <p className="font-bold text-slate-700">Terms &amp; Conditions of Lead Submission</p>
                  <p>By submitting this form, you agree to KirayLink's platform rules.</p>
                  <p>1. You commit to interacting with the designated SubCity Administrator transparently and to completing any agreed deal exclusively through the KirayLink platform.</p>
                  <p>2. <strong>Attempting to bypass the platform</strong> by dealing directly with owners or brokers without platform knowledge constitutes a serious breach. Enforcement is not merely a warning: any funds related to a bypassed deal may be <strong>frozen in escrow</strong> pending a formal Dispute review under the platform's fund-freeze mechanism. Resolution outcomes include full refund to tenant, release to platform, or a negotiated split — all subject to Ethiopian commercial law.</p>
                  <p>3. Your contact information will be securely shared with our verified SubCity Admin only, and solely for the purpose of progressing this application.</p>
                  <p>4. The 2-hour SLA response window begins immediately upon submission. Unanswered leads are automatically escalated to the City Admin.</p>
                </div>
                <label htmlFor="tc-checkbox" className="flex items-start gap-3 cursor-pointer">
                  <input
                    id="tc-checkbox"
                    type="checkbox"
                    checked={tcAccepted}
                    onChange={(e) => setTcAccepted(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-600"
                  />
                  <span className="text-sm font-medium text-slate-700">
                    I have read and accept the Terms & Conditions
                  </span>
                </label>
              </div>

              {/* ── Submit ─────────────────────────────────────────────────── */}
              <button
                type="submit"
                id="lead-submit-btn"
                disabled={!tcAccepted || message.length < 20 || isLoading}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-3.5 text-center text-sm font-bold text-white shadow-sm hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed transition-all"
              >
                {isLoading ? 'Submitting…' : 'Submit & Unlock Contact'}
              </button>

              {/* Guest sign-in nudge below form */}
              {!isAuthenticated && (
                <p className="text-center text-xs text-slate-400">
                  Have an account?{' '}
                  <Link
                    href={`/auth/login?redirect=/listings/${listingId}`}
                    className="text-zinc-900 font-medium hover:underline"
                  >
                    Sign in
                  </Link>
                  {' '}to auto-fill your details.
                </p>
              )}
            </form>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
