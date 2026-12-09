import type { LanguageCode } from '../src/types/domain.ts';

export type MailProviderKind = 'RESEND' | 'BREVO' | 'PREVIEW_OUTBOX';

export function getMailProviderName(): MailProviderKind {
  if (process.env.RESEND_API_KEY && process.env.RESEND_API_KEY !== 'MY_RESEND_API_KEY') {
    return 'RESEND';
  }
  if (process.env.BREVO_API_KEY && process.env.BREVO_API_KEY !== 'MY_BREVO_API_KEY') {
    return 'BREVO';
  }
  return 'PREVIEW_OUTBOX';
}

export function isMailProviderConfigured(): boolean {
  return getMailProviderName() !== 'PREVIEW_OUTBOX';
}

function escapeHtml(raw: string): string {
  return raw
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function getEmailCopy(language: LanguageCode, kind: 'verify' | 'reset') {
  const dict: Record<
    LanguageCode,
    {
      verifySubject: string;
      verifyTitle: string;
      verifyIntro: string;
      verifyCta: string;
      verifyFooter: string;
      resetSubject: string;
      resetTitle: string;
      resetIntro: string;
      resetCta: string;
      resetFooter: string;
    }
  > = {
    fr: {
      verifySubject: 'Vérifiez votre adresse e-mail — USDT Growth Agent',
      verifyTitle: 'Confirmez votre adresse e-mail',
      verifyIntro: 'Voici votre code de vérification à usage unique (valable 15 minutes) :',
      verifyCta: 'Vérifier mon e-mail',
      verifyFooter: 'Si vous n’êtes pas à l’origine de cette inscription, ignorez cet e-mail.',
      resetSubject: 'Réinitialisation de mot de passe — USDT Growth Agent',
      resetTitle: 'Réinitialiser votre mot de passe',
      resetIntro: 'Utilisez ce code sécurisé (valable 15 minutes) pour choisir un nouveau mot de passe :',
      resetCta: 'Réinitialiser mon mot de passe',
      resetFooter: 'Si vous n’avez pas demandé cette réinitialisation, aucune action n’est requise.',
    },
    en: {
      verifySubject: 'Verify your email address — USDT Growth Agent',
      verifyTitle: 'Confirm your email address',
      verifyIntro: 'Here is your one-time verification code (valid for 15 minutes):',
      verifyCta: 'Verify my email',
      verifyFooter: 'If you did not create this account, you can safely ignore this message.',
      resetSubject: 'Password reset — USDT Growth Agent',
      resetTitle: 'Reset your password',
      resetIntro: 'Use this one-time security code (valid for 15 minutes) to set a new password:',
      resetCta: 'Reset password',
      resetFooter: 'If you did not request a password reset, no action is needed.',
    },
    es: {
      verifySubject: 'Verifica tu correo electrónico — USDT Growth Agent',
      verifyTitle: 'Confirma tu correo electrónico',
      verifyIntro: 'Aquí tienes tu código de verificación de un solo uso (válido 15 minutos):',
      verifyCta: 'Verificar mi correo',
      verifyFooter: 'Si no creaste esta cuenta, puedes ignorar este mensaje.',
      resetSubject: 'Restablecer contraseña — USDT Growth Agent',
      resetTitle: 'Restablece tu contraseña',
      resetIntro: 'Usa este código de seguridad (válido 15 minutos) para elegir una nueva contraseña:',
      resetCta: 'Restablecer contraseña',
      resetFooter: 'Si no solicitaste este cambio, ignora este correo.',
    },
    pt: {
      verifySubject: 'Verifique seu e-mail — USDT Growth Agent',
      verifyTitle: 'Confirme seu endereço de e-mail',
      verifyIntro: 'Aqui está seu código de verificação único (válido por 15 minutos):',
      verifyCta: 'Verificar meu e-mail',
      verifyFooter: 'Se você não criou esta conta, ignore esta mensagem.',
      resetSubject: 'Redefinição de senha — USDT Growth Agent',
      resetTitle: 'Redefinir sua senha',
      resetIntro: 'Use este código de segurança (válido por 15 minutos) para definir uma nova senha:',
      resetCta: 'Redefinir senha',
      resetFooter: 'Se você não solicitou esta alteração, ignore este e-mail.',
    },
    ar: {
      verifySubject: 'تأكيد البريد الإلكتروني — USDT Growth Agent',
      verifyTitle: 'تأكيد عنوان بريدك الإلكتروني',
      verifyIntro: 'إليك رمز التحقق لمرة واحدة (صالح لمدة 15 دقيقة):',
      verifyCta: 'تأكيد البريد الإلكتروني',
      verifyFooter: 'إذا لم تقم بإنشاء هذا الحساب، يمكنك تجاهل هذه الرسالة.',
      resetSubject: 'إعادة تعيين كلمة المرور — USDT Growth Agent',
      resetTitle: 'إعادة تعيين كلمة المرور',
      resetIntro: 'استخدم رمز الأمان هذا (صالح لمدة 15 دقيقة) لتعيين كلمة مرور جديدة:',
      resetCta: 'إعادة تعيين كلمة المرور',
      resetFooter: 'إذا لم تطلب إعادة تعيين كلمة المرور، يمكنك تجاهل هذه الرسالة.',
    },
  };

  const c = dict[language] || dict.fr;
  return kind === 'verify'
    ? {
        subject: c.verifySubject,
        title: c.verifyTitle,
        intro: c.verifyIntro,
        cta: c.verifyCta,
        footer: c.verifyFooter,
      }
    : {
        subject: c.resetSubject,
        title: c.resetTitle,
        intro: c.resetIntro,
        cta: c.resetCta,
        footer: c.resetFooter,
      };
}

function buildEmailHtml(params: {
  title: string;
  displayName: string;
  intro: string;
  code: string;
  actionUrl: string;
  cta: string;
  footer: string;
  dir: 'ltr' | 'rtl';
}): string {
  const safeName = escapeHtml(params.displayName);
  const safeCode = escapeHtml(params.code);
  const safeUrl = escapeHtml(params.actionUrl);
  return `<!doctype html>
<html dir="${params.dir}">
<body style="margin:0;padding:24px;background:#F4F7FB;font-family:Inter,Arial,sans-serif;color:#0F172A;">
  <div style="max-width:520px;margin:0 auto;background:#FFFFFF;border:1px solid #E2E8F0;border-radius:16px;padding:28px;">
    <p style="margin:0 0 8px 0;font-size:12px;font-weight:700;letter-spacing:0.06em;color:#5B46F6;text-transform:uppercase;">USDT Growth Agent · Non-Custodial</p>
    <h1 style="margin:0 0 12px 0;font-size:20px;line-height:1.3;color:#0F172A;">${escapeHtml(params.title)}</h1>
    <p style="margin:0 0 16px 0;font-size:14px;line-height:1.5;color:#334155;">Bonjour ${safeName},</p>
    <p style="margin:0 0 16px 0;font-size:14px;line-height:1.5;color:#334155;">${escapeHtml(params.intro)}</p>
    <div style="margin:0 0 20px 0;padding:16px;border-radius:12px;background:#F8FAFC;border:1px solid #CBD5E1;text-align:center;">
      <span style="font-family:monospace;font-size:28px;font-weight:700;letter-spacing:0.25em;color:#0F172A;">${safeCode}</span>
    </div>
    <p style="margin:0 0 24px 0;text-align:center;">
      <a href="${safeUrl}" style="display:inline-block;padding:12px 22px;border-radius:10px;background:#5B46F6;color:#FFFFFF;font-size:14px;font-weight:600;text-decoration:none;">${escapeHtml(params.cta)}</a>
    </p>
    <p style="margin:0;font-size:12px;line-height:1.5;color:#64748B;">${escapeHtml(params.footer)}</p>
  </div>
</body>
</html>`;
}

export interface EmailSendResult {
  provider: MailProviderKind;
  delivered: boolean;
  previewCode?: string;
}

async function dispatchEmail(params: {
  to: string;
  subject: string;
  html: string;
  text: string;
  codeForPreviewOnly: string;
}): Promise<EmailSendResult> {
  const provider = getMailProviderName();
  const from = process.env.EMAIL_FROM || 'USDT Growth Agent <onboarding@resend.dev>';

  if (provider === 'RESEND') {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: [params.to],
        subject: params.subject,
        html: params.html,
        text: params.text,
      }),
    });
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      throw new Error(`Resend HTTP ${res.status}: ${errBody.slice(0, 160)}`);
    }
    return { provider: 'RESEND', delivered: true };
  }

  if (provider === 'BREVO') {
    const senderMatch = from.match(/^(.*)<([^>]+)>$/);
    const senderName = senderMatch ? senderMatch[1].trim() : 'USDT Growth Agent';
    const senderEmail = senderMatch ? senderMatch[2].trim() : from;
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': String(process.env.BREVO_API_KEY),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        sender: { name: senderName, email: senderEmail },
        to: [{ email: params.to }],
        subject: params.subject,
        htmlContent: params.html,
        textContent: params.text,
      }),
    });
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      throw new Error(`Brevo HTTP ${res.status}: ${errBody.slice(0, 160)}`);
    }
    return { provider: 'BREVO', delivered: true };
  }

  // Self-contained preview outbox when no real mail API key is configured
  return {
    provider: 'PREVIEW_OUTBOX',
    delivered: false,
    previewCode: params.codeForPreviewOnly,
  };
}

export async function sendVerificationEmail(params: {
  to: string;
  displayName: string;
  code: string;
  verifyUrl: string;
  language: LanguageCode;
}): Promise<EmailSendResult> {
  const copy = getEmailCopy(params.language, 'verify');
  const dir = params.language === 'ar' ? 'rtl' : 'ltr';
  const html = buildEmailHtml({
    title: copy.title,
    displayName: params.displayName,
    intro: copy.intro,
    code: params.code,
    actionUrl: params.verifyUrl,
    cta: copy.cta,
    footer: copy.footer,
    dir,
  });
  const text = `${copy.title}\n\n${copy.intro} ${params.code}\n\n${copy.cta}: ${params.verifyUrl}\n\n${copy.footer}`;
  return dispatchEmail({
    to: params.to,
    subject: copy.subject,
    html,
    text,
    codeForPreviewOnly: params.code,
  });
}

export async function sendPasswordResetEmail(params: {
  to: string;
  displayName: string;
  code: string;
  resetUrl: string;
  language: LanguageCode;
}): Promise<EmailSendResult> {
  const copy = getEmailCopy(params.language, 'reset');
  const dir = params.language === 'ar' ? 'rtl' : 'ltr';
  const html = buildEmailHtml({
    title: copy.title,
    displayName: params.displayName,
    intro: copy.intro,
    code: params.code,
    actionUrl: params.resetUrl,
    cta: copy.cta,
    footer: copy.footer,
    dir,
  });
  const text = `${copy.title}\n\n${copy.intro} ${params.code}\n\n${copy.cta}: ${params.resetUrl}\n\n${copy.footer}`;
  return dispatchEmail({
    to: params.to,
    subject: copy.subject,
    html,
    text,
    codeForPreviewOnly: params.code,
  });
}
