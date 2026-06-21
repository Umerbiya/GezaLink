'use server';

import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';

export type LoginState = {
  error?: string;
} | null;

export async function loginAction(
  _prevState: LoginState,
  formData: FormData
): Promise<LoginState> {
  const email = formData.get('email') as string;
  const password = formData.get('password') as string;

  console.log(`[ACTION] loginAction called: email=${email}, hasPassword=${!!password}`);

  if (!email || !password) {
    return { error: 'Email and password are required.' };
  }

  const cookieStore = await cookies();

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          console.log(`[ACTION] setAll called with ${cookiesToSet.length} cookies: ${cookiesToSet.map(c => c.name).join(', ')}`);
          try {
            cookiesToSet.forEach(({ name, value, options }) => {
              cookieStore.set(name, value, options);
            });
          } catch (e) {
            console.error('[ACTION] setAll error:', e);
          }
        },
      },
    }
  );

  const { data, error } = await supabase.auth.signInWithPassword({ email, password });

  if (error) {
    console.log(`[ACTION] signInWithPassword error: ${error.message}`);
    return { error: error.message };
  }

  console.log(`[ACTION] signInWithPassword success: userId=${data.user?.id}`);

  // Required by Supabase SSR to ensure the session is available on the next request
  revalidatePath('/', 'layout');
  redirect('/');
}
