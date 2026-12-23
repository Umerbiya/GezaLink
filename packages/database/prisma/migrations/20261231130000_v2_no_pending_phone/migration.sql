-- An email-only member has no phone number. The sign-up hook stored `pending:<id>` there, which the account page showed as their phone.
UPDATE public.profiles SET phone_number = NULL WHERE phone_number LIKE 'pending:%';
