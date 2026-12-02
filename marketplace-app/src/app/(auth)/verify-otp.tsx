import { useLocalSearchParams } from 'expo-router';

import { VerifyOtpView } from '@/components/auth/verify-otp-view';

export default function VerifyOtpScreen() {
  const params = useLocalSearchParams<{ mode?: string; contact: string; name?: string }>();
  return (
    <VerifyOtpView
      mode={params.mode === 'recovery' ? 'recovery' : 'signup'}
      contact={typeof params.contact === 'string' ? params.contact : ''}
      name={typeof params.name === 'string' ? params.name : ''}
    />
  );
}
