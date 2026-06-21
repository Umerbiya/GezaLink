'use client';

import { useState, useEffect } from 'react';
import { MessageSquare, Check, X, ShieldCheck, MessageCircle, Send } from 'lucide-react';
import Link from 'next/link';
import { submitLead, reUnlockContactLinks } from '@kiraylink/api/public/leads';

interface ContactAgentCTAProps {
  isAuthenticated: boolean;
  listingId: string;
  existingLeadId?: string | null;
  userProfile?: { id: string; full_name: string | null; phone_number: string | null } | null;
}

export function ContactAgentCTA({ isAuthenticated, listingId, existingLeadId, userProfile }: ContactAgentCTAProps) {
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [tcAccepted, setTcAccepted] = useState(false);
  const [message, setMessage] = useState("I'm interested in this property and would like to arrange a viewing.");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  
  const [unlockedLinks, setUnlockedLinks] = useState<{
    whatsapp: string;
    telegram: string | null;
  } | null>(null);

  // State C: Returning user who already submitted a lead
  useEffect(() => {
    let isMounted = true;
    if (existingLeadId && !unlockedLinks) {
      const fetchLinks = async () => {
        setIsLoading(true);
        const result = await reUnlockContactLinks(listingId);
        if (isMounted) {
          if (result.data) {
            setUnlockedLinks({
              whatsapp: result.data.subcity_whatsapp,
              telegram: result.data.subcity_telegram,
            });
          }
          setIsLoading(false);
        }
      };
      fetchLinks();
    }
    return () => { isMounted = false; };
  }, [existingLeadId, listingId, unlockedLinks]);

  // State A: Not authenticated
  if (!isAuthenticated) {
    return (
      <Link
        href={`/auth/login?redirect=/listings/${listingId}`}
        className="flex w-full items-center justify-center gap-2 rounded-xl border border-transparent bg-indigo-600 px-4 py-3.5 text-center text-sm font-bold text-white shadow-sm transition-colors hover:bg-indigo-700"
      >
        <MessageSquare size={16} />
        Sign in to contact agent
      </Link>
    );
  }

  // State C (Resolved) or Post-Submission
  if (unlockedLinks) {
    return (
      <div className="space-y-3">
        <div className="flex items-center justify-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-emerald-700 text-sm font-bold mb-4">
          <Check size={18} /> Application submitted
        </div>
        <p className="text-center text-xs font-semibold text-slate-500 mb-2">We'll contact you within 2 hours</p>
        <a 
          href={unlockedLinks.whatsapp} 
          target="_blank" 
          rel="noopener noreferrer"
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-green-600 px-4 py-3.5 text-center text-sm font-bold text-white shadow-sm transition-colors hover:bg-green-700"
        >
          <MessageCircle size={16} /> Chat on WhatsApp
        </a>
        {unlockedLinks.telegram && (
          <a 
            href={unlockedLinks.telegram} 
            target="_blank" 
            rel="noopener noreferrer"
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-500 px-4 py-3.5 text-center text-sm font-bold text-white shadow-sm transition-colors hover:bg-blue-600"
          >
            <Send size={16} /> Chat on Telegram
          </a>
        )}
      </div>
    );
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tcAccepted) return;
    
    setIsLoading(true);
    setError('');

    const res = await submitLead({
      listingId,
      message,
      tcAccepted
    });

    if (res.error) {
      setError(res.error);
      setIsLoading(false);
      return;
    }

    if (res.data) {
      setUnlockedLinks({
        whatsapp: res.data.subcity_whatsapp,
        telegram: res.data.subcity_telegram,
      });
      setIsModalOpen(false);
    }
    
    setIsLoading(false);
  };

  // State B: Authenticated, no prior lead
  return (
    <>
      <button
        onClick={() => setIsModalOpen(true)}
        disabled={isLoading}
        className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-3.5 text-center text-sm font-bold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-50 transition-all"
      >
        <MessageSquare size={16} />
        {isLoading ? 'Loading...' : 'Contact Agent'}
      </button>

      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-sm sm:items-center sm:p-4">
          <div className="relative w-full overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:max-w-lg sm:rounded-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
              <h3 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                <ShieldCheck size={20} className="text-indigo-600" /> Secure Contact
              </h3>
              <button
                onClick={() => setIsModalOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                <X size={20} />
              </button>
            </div>
            
            <form onSubmit={handleSubmit} className="p-6">
              {error && (
                <div className="mb-4 rounded-xl bg-red-50 p-4 text-sm text-red-600 font-medium">
                  {error === 'LEAD_VELOCITY_EXCEEDED' ? 'You have reached the maximum number of leads for today.' :
                   error === 'PROFILE_PHONE_MISSING' ? 'Please complete your profile with a phone number.' :
                   `Error submitting lead: ${error}`}
                </div>
              )}

              <div className="space-y-4">
                <div>
                  <label className="mb-1 block text-sm font-medium text-slate-700">Your Name</label>
                  <input
                    type="text"
                    value={userProfile?.full_name || ''}
                    readOnly
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm text-slate-500 cursor-not-allowed outline-none"
                  />
                  <p className="mt-1 text-xs text-slate-400">Name is synced from your profile.</p>
                </div>
                
                <div>
                  <label className="mb-1 block text-sm font-medium text-slate-700">Your Contact Number</label>
                  <input
                    type="text"
                    value={userProfile?.phone_number || ''}
                    readOnly
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm text-slate-500 cursor-not-allowed outline-none font-mono"
                  />
                  <p className="mt-1 text-xs text-slate-400">Verified number to prevent spam and spoofing.</p>
                </div>
                
                <div>
                  <label className="mb-1 block text-sm font-medium text-slate-700">Message</label>
                  <textarea
                    required
                    minLength={20}
                    maxLength={1000}
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    rows={4}
                    className="w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm text-slate-900 outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600 resize-none"
                    placeholder="I am interested in this property..."
                  />
                  <div className="mt-1 flex justify-between text-xs text-slate-400">
                    <span>Minimum 20 characters</span>
                    <span>{message.length}/1000</span>
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                  <div className="h-24 overflow-y-auto pr-2 text-xs text-slate-500 space-y-2 mb-3 scrollbar-thin scrollbar-thumb-slate-300">
                    <p className="font-bold text-slate-700">Terms & Conditions of Lead Submission</p>
                    <p>By submitting this form, you agree to KirayLink's platform rules.</p>
                    <p>1. You commit to interacting with the designated SubCity Administrator transparently.</p>
                    <p>2. Attempting to bypass the platform by dealing directly with owners without platform knowledge may result in permanent suspension of your account.</p>
                    <p>3. Your contact information will be securely shared with our verified SubCity Admin.</p>
                  </div>
                  <label className="flex items-start gap-3 cursor-pointer">
                    <input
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
              </div>

              <div className="mt-6">
                <button
                  type="submit"
                  disabled={!tcAccepted || message.length < 20 || isLoading}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-3.5 text-center text-sm font-bold text-white shadow-sm hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed transition-all"
                >
                  {isLoading ? 'Submitting secure lead...' : 'Submit Lead & Unlock Contact'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
