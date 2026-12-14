import { useRouter } from 'expo-router';
import { ArrowLeft, Phone, Trash2 } from 'lucide-react-native';
import { useReducer, useState } from 'react';
import { View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { GoogleButton } from '@/components/auth/google-button';
import { OtpInput } from '@/components/auth/otp-input';
import { PasswordField } from '@/components/auth/password-field';
import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { FormScrollView } from '@/components/ui/keyboard-aware-scroll-view';
import { Body, Caption, Heading } from '@/components/ui/typography';
import {
  INITIAL_DELETE_STATE,
  activeMethod,
  canGoBack,
  deleteReducer,
  errorKey,
  reauthMethodsFor,
  type DeleteErrorCode,
  type ReauthMethod,
} from '@/lib/account-delete';
import { formatEthiopianPhone } from '@/lib/phone';
import { getPhone } from '@/lib/user';
import { useAuth } from '@/providers/auth-provider';
import { useTranslation } from '@/providers/locale-provider';
import {
  deleteMyAccount,
  forgetAccountLocally,
  reauthWithCode,
  reauthWithGoogle,
  reauthWithPassword,
  sendReauthCode,
} from '@/services/api/account-delete-repo';
import { useThemeColors } from '@/theme/use-theme-colors';

const CODE_LENGTH = 6;
const WHAT = ['accountDelete.what1', 'accountDelete.what2', 'accountDelete.what3', 'accountDelete.what4'] as const;

/**
 * Account > Delete account (dec-13 R3.2, AUD-005; the app stores require in-app deletion). Every rule is in `@/lib/account-delete`
 * (the state machine, the error lines) and is tested there; this file only draws the state and makes the calls.
 *
 * Explain -> confirm it is you again (a fresh sign-in: the server accepts the deletion only from a session minted in the last five
 * minutes) -> one confirm -> `identity.deleteMyAccount` -> sign out and clear this phone's copy of the person's data.
 */
export default function AccountDeleteScreen() {
  const router = useRouter();
  const colors = useThemeColors();
  const { t } = useTranslation();
  const { user, signOut } = useAuth();

  const [state, dispatch] = useReducer(deleteReducer, INITIAL_DELETE_STATE);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const phone = getPhone(user);
  const methods = reauthMethodsFor(phone.length > 0);
  const method = activeMethod(state, methods);

  const leave = () => {
    if (canGoBack(state.step)) router.back();
  };

  const back = () => {
    if (state.step === 'explain') return leave();
    if (!busy && canGoBack(state.step)) {
      setPassword('');
      setCode('');
      dispatch({ type: 'back' });
    }
  };

  const proved = () => {
    setPassword('');
    setCode('');
    dispatch({ type: 'reauthOk', at: Date.now() });
  };

  const run = async (work: () => Promise<{ error?: DeleteErrorCode }>, onOk: () => void) => {
    if (busy) return;
    setBusy(true);
    const res = await work();
    setBusy(false);
    if (res.error) dispatch({ type: 'reauthFailed', code: res.error });
    else onOk();
  };

  const submitPassword = () => run(() => reauthWithPassword(phone, password), proved);
  const sendCode = () => run(() => sendReauthCode(phone), () => dispatch({ type: 'codeSent' }));
  const submitCode = () => run(() => reauthWithCode(phone, code), proved);
  const submitGoogle = () => run(() => reauthWithGoogle(), proved);

  const confirm = async () => {
    if (state.step !== 'confirm' || busy) return;
    // Read now: `signOut` drops `user` from the context before the clean-up below needs the id.
    const userId = user?.id ?? '';
    // The reducer moves to `deleting` only while the re-authentication is still good; otherwise it sends the person back a step.
    const now = Date.now();
    dispatch({ type: 'confirm', now });
    if (deleteReducer(state, { type: 'confirm', now }).step !== 'deleting') return;
    setBusy(true);
    const res = await deleteMyAccount();
    if (res.error) {
      dispatch({ type: 'deleteFailed', code: res.error });
      // Only "already deleted" and "the login is gone" end the flow as a success; anything else (no network above all) means nothing
      // was deleted, so show why and sign nobody out.
      if (res.error !== 'unauthenticated' && res.error !== 'account_deleted') {
        setBusy(false);
        return;
      }
    } else {
      dispatch({ type: 'deleteOk' });
    }
    await forgetAccountLocally(userId, signOut);
    // The root layout sends a signed-out person to sign-in; nothing to navigate here.
  };

  const pick = (m: ReauthMethod) => {
    setPassword('');
    setCode('');
    dispatch({ type: 'chooseMethod', method: m });
  };

  const error = state.error ? t(errorKey(state.error)) : undefined;

  return (
    <SafeAreaView edges={['top', 'bottom']} className="flex-1 bg-neutral-bg">
      <View className="flex-row items-center gap-2 px-4 pb-1 pt-2">
        {canGoBack(state.step) ? (
          <IconButton accessibilityLabel={t('common.goBack')} onPress={back} icon={<ArrowLeft size={22} color={colors.ink.DEFAULT} strokeWidth={2} />} />
        ) : null}
        <Heading level="h3">{t('accountDelete.title')}</Heading>
      </View>

      <FormScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 20, gap: 20 }}>
        {state.step === 'explain' ? (
          <>
            <View className="items-center gap-3 pt-2">
              <View className="h-14 w-14 items-center justify-center rounded-full bg-danger-bg">
                <Trash2 size={26} color={colors.danger} strokeWidth={2} />
              </View>
              <Body className="text-center font-semibold">{t('accountDelete.intro')}</Body>
            </View>
            <View className="gap-3 rounded-card border border-card-border bg-card-bg p-4">
              {WHAT.map((key) => (
                <View key={key} className="flex-row gap-2">
                  <Body className="text-ink-muted">•</Body>
                  <Body className="flex-1">{t(key)}</Body>
                </View>
              ))}
            </View>
            <Button label={t('accountDelete.continue')} variant="danger" size="lg" fullWidth onPress={() => dispatch({ type: 'continue' })} />
            <Button label={t('accountDelete.keep')} variant="ghost" size="lg" fullWidth onPress={leave} />
          </>
        ) : null}

        {state.step === 'reauth' ? (
          <>
            <View className="gap-2">
              <Heading level="h2">{t('accountDelete.reauth.title')}</Heading>
              <Body muted>{t('accountDelete.reauth.body')}</Body>
            </View>

            {method === null ? (
              <View className="gap-3">
                <Caption>{t('accountDelete.reauth.choose')}</Caption>
                <Button label={t('accountDelete.method.password')} variant="secondary" size="lg" fullWidth onPress={() => pick('password')} />
                <Button label={t('accountDelete.method.otp')} variant="secondary" size="lg" fullWidth onPress={() => pick('otp')} />
              </View>
            ) : null}

            {method === 'password' ? (
              <View className="gap-4">
                <PasswordField
                  label={t('common.password')}
                  value={password}
                  onChangeText={setPassword}
                  autoComplete="current-password"
                  autoFocus
                  error={error}
                />
                <Button
                  label={busy ? t('accountDelete.reauth.checking') : t('accountDelete.password.submit')}
                  size="lg"
                  fullWidth
                  loading={busy}
                  disabled={busy || password.length === 0}
                  onPress={() => void submitPassword()}
                />
                {methods.includes('otp') ? <Button label={t('accountDelete.method.otp')} variant="ghost" onPress={() => pick('otp')} /> : null}
              </View>
            ) : null}

            {method === 'otp' ? (
              <View className="gap-4">
                <View className="flex-row items-center gap-2">
                  <Phone size={16} color={colors.ink.muted} strokeWidth={2} />
                  <Body muted>{formatEthiopianPhone(phone)}</Body>
                </View>
                {state.codeSent ? (
                  <>
                    <Caption>{t('accountDelete.otp.sent', { phone: formatEthiopianPhone(phone) })}</Caption>
                    <OtpInput value={code} onChangeText={setCode} length={CODE_LENGTH} error={Boolean(error)} />
                    {error ? <Caption className="text-danger">{error}</Caption> : null}
                    <Button
                      label={busy ? t('accountDelete.reauth.checking') : t('accountDelete.otp.submit')}
                      size="lg"
                      fullWidth
                      loading={busy}
                      disabled={busy || code.length !== CODE_LENGTH}
                      onPress={() => void submitCode()}
                    />
                    <Button label={t('accountDelete.otp.resend')} variant="ghost" disabled={busy} onPress={() => void sendCode()} />
                  </>
                ) : (
                  <>
                    {error ? <Caption className="text-danger">{error}</Caption> : null}
                    <Button
                      label={busy ? t('accountDelete.otp.sending') : t('accountDelete.otp.send')}
                      size="lg"
                      fullWidth
                      loading={busy}
                      disabled={busy}
                      onPress={() => void sendCode()}
                    />
                  </>
                )}
                {methods.includes('password') ? <Button label={t('accountDelete.method.password')} variant="ghost" onPress={() => pick('password')} /> : null}
              </View>
            ) : null}

            {method === 'google' ? (
              <View className="gap-4">
                {error ? <Caption className="text-danger">{error}</Caption> : null}
                <GoogleButton onPress={() => void submitGoogle()} loading={busy} disabled={busy} />
              </View>
            ) : null}
          </>
        ) : null}

        {state.step === 'confirm' || state.step === 'deleting' ? (
          <>
            <View className="items-center gap-3 pt-2">
              <View className="h-14 w-14 items-center justify-center rounded-full bg-danger-bg">
                <Trash2 size={26} color={colors.danger} strokeWidth={2} />
              </View>
              <Heading level="h2" className="text-center">{t('accountDelete.confirm.title')}</Heading>
              <Body muted className="text-center">{t('accountDelete.confirm.body')}</Body>
            </View>
            {error ? <Caption className="text-center text-danger">{error}</Caption> : null}
            <Button
              label={state.step === 'deleting' ? t('accountDelete.deleting') : t('accountDelete.confirm.button')}
              variant="danger"
              size="lg"
              fullWidth
              loading={state.step === 'deleting'}
              disabled={state.step === 'deleting'}
              onPress={() => void confirm()}
            />
            <Button label={t('accountDelete.keep')} variant="ghost" size="lg" fullWidth disabled={state.step === 'deleting'} onPress={leave} />
          </>
        ) : null}

        {state.step === 'done' ? (
          <View className="items-center gap-3 pt-12">
            <Body className="text-center font-semibold">{t('accountDelete.done')}</Body>
          </View>
        ) : null}
      </FormScrollView>
    </SafeAreaView>
  );
}
