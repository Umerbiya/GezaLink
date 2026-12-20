'use client';

import { useEffect, useState } from 'react';

/**
 * OAuth hand-off bridge for the mobile apps (marketplace-app / partner-app).
 *
 * Supabase's redirect-URL allow list only reliably matches stable https:// entries —
 * Expo Go's `exp://<lan-ip>:<port>/--/...` redirect changes per device/network and
 * was observed being silently rejected server-side (falls back to Site URL) even when
 * present verbatim in the allow list. Routing through this fixed https page sidesteps
 * that: Supabase only ever needs to know about *this* URL, and the final hand-off to
 * `exp://` or `gezalink://` happens client-side, inside the same in-app browser session
 * that `WebBrowser.openAuthSessionAsync` is already watching for its redirect scheme.
 */
export default function MobileAuthCallbackPage() {
  const [manualUrl, setManualUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const to = new URLSearchParams(window.location.search).get('to');
    if (!to) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- the destination is read from the address on the client, after mount
      setError('Missing return destination. Please retry sign-in from the app.');
      return;
    }

    let target: string;
    try {
      target = decodeURIComponent(to) + window.location.hash;
    } catch {
      setError('Malformed return destination. Please retry sign-in from the app.');
      return;
    }

    setManualUrl(target);
    window.location.replace(target);
  }, []);

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#0a0a0f] text-white px-6">
      <div className="text-center max-w-sm">
        {error ? (
          <p className="text-red-400">{error}</p>
        ) : (
          <>
            <p className="text-white/80">Returning you to the app…</p>
            {manualUrl && (
              <a href={manualUrl} className="mt-4 inline-block text-sm text-[#1aa57a] underline">
                Tap here if you&rsquo;re not redirected automatically
              </a>
            )}
          </>
        )}
      </div>
    </div>
  );
}
