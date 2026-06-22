'use server';

import { prisma } from '@kiraylink/database';
import { getServerSession, createClient } from '../auth';
import { checkRateLimit, getOtpRequestLimit, getOtpVerifyLimit, getAccountCreateLimit } from './rate-limit';
import { sanitizeText } from '../sanitize';

export type Result = { success: boolean; error?: string };

export async function createTenantProfile(userId: string, fullName: string): Promise<Result> {
  const session = await getServerSession();
  
  if (!session.data.user || session.data.user.id !== userId) {
    return { success: false, error: 'Unauthorized' };
  }

  // Rate limit account creation: 2 per hour per IP
  try {
    await checkRateLimit(getAccountCreateLimit());
  } catch {
    return { success: false, error: 'Too many requests. Please try again later.' };
  }

  // Sanitize full name
  const sanitizedName = sanitizeText(fullName, { maxLength: 100 });
  if (!sanitizedName) return { success: false, error: 'Invalid name provided.' };

  try {
    const existing = await prisma.profile.findUnique({
      where: { id: userId },
    });

    if (existing) {
      return { success: false, error: 'Profile already exists' };
    }

    await prisma.profile.create({
      data: {
        id: userId,
        full_name: sanitizedName,
        phone_number: session.data.user.phone || '', // phone should be present since they authenticated via SMS OTP
        role: 'tenant',
      },
    });

    return { success: true };
  } catch (err: any) {
    console.error('Failed to create tenant profile:', err);
    return { success: false, error: 'Internal server error' };
  }
}

export async function requestOtpAction(phone: string): Promise<Result> {
  try {
    await checkRateLimit(getOtpRequestLimit());
    
    const supabase = await createClient();
    const { error } = await supabase.auth.signInWithOtp({
      phone,
    });
    
    if (error) {
      console.error('Auth error:', error);
      return { success: false, error: 'Authentication failed. Please try again.' }; // Generic message
    }
    return { success: true };
  } catch (err: any) {
    console.error('OTP request error:', err);
    return { success: false, error: 'Too many requests. Please try again later.' };
  }
}

export async function verifyOtpAction(phone: string, token: string): Promise<Result & { user?: any }> {
  try {
    await checkRateLimit(getOtpVerifyLimit(), phone);
    
    const supabase = await createClient();
    const { data, error } = await supabase.auth.verifyOtp({
      phone,
      token,
      type: 'sms',
    });
    
    if (error || !data.user) {
      console.error('Auth verification error:', error);
      return { success: false, error: 'Invalid verification code.' }; // Generic message
    }
    
    return { success: true, user: data.user };
  } catch (err: any) {
    console.error('OTP verify error:', err);
    return { success: false, error: 'Too many attempts. Please try again later.' };
  }
}
