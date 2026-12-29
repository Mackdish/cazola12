# Supabase Auth email templates

Branded versions of the emails Supabase Auth sends itself (they don't go through
the app's email queue). Paste each into **Supabase → Authentication → Emails →
Templates**, with these subjects:

| Template | File | Subject |
|---|---|---|
| confirm signup | `confirm-signup.html` | Confirm your TradeMall account |
| reset password | `reset-password.html` | Reset your TradeMall password |
| magic link | `magic-link.html` | Your TradeMall sign-in link |
| change email | `change-email.html` | Confirm your new email address |
| invite | `invite.html` | You've been invited to TradeMall |

They use Supabase's own placeholders (`{{ .ConfirmationURL }}`, `{{ .Email }}`, `{{ .NewEmail }}`).
Generated from `src/lib/email-layout.ts`; regenerate if the layout changes.

For them to come from the TradeMall address instead of Supabase's, set up custom SMTP
(Authentication → Emails → SMTP Settings) with Resend: host `smtp.resend.com`, port 465,
user `resend`, password = the Resend API key, sender = no-reply@trademall.co.ke.
