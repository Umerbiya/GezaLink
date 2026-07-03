import 'react-native-url-polyfill/auto';

import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';
import { AppState } from 'react-native';

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error(
    'Missing Supabase env vars. Set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY in .env',
  );
}

// Expo Web prerenders in Node, which before v22 has no global WebSocket. Supabase Realtime's
// client throws on construction in that case — even though this app never opens a channel.
// Supplying any transport skips that check; it's never instantiated (no Realtime is used).
// React Native and browsers both expose a global WebSocket, so they keep the default transport.
const hasWebSocket = typeof WebSocket !== 'undefined';
class NoopWebSocket {}

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    storage: AsyncStorage,
    autoRefreshToken: true,
    persistSession: true,
    // Deep-link based session detection is handled by expo-router, not the URL bar.
    detectSessionInUrl: false,
  },
  ...(hasWebSocket
    ? {}
    : { realtime: { transport: NoopWebSocket as unknown as typeof WebSocket } }),
});

// Refresh the session only while the app is foregrounded (Supabase RN guidance).
AppState.addEventListener('change', (state) => {
  if (state === 'active') {
    void supabase.auth.startAutoRefresh();
  } else {
    void supabase.auth.stopAutoRefresh();
  }
});
