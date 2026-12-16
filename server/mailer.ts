import type { LanguageCode } from '../src/types/domain.ts';
import { outboundFetch } from './outbound.ts';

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

/**
 * URL publique utilisée dans les liens des e-mails.
 *
 * `APP_URL` est le nom documenté (voir .env.example, README, vite.config).
 * `APP_BASE_URL` reste accepté pour les anciennes configurations. Sans l'un des
 * deux, le lien tombe sur `https://localhost`, visiblement faux à l'usage.
 */
export function publicAppUrl(): string {
  const raw = process.env.APP_URL?.trim() || process.env.APP_BASE_URL?.trim() || '';
  return raw ? raw.replace(/\/+$/, '') : 'https://localhost';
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
    // File sortante : un envoi à la fois, plafond quotidien et réessai sur 429.
    const res = await outboundFetch('resend', 'https://api.resend.com/emails', () => ({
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
      signal: AbortSignal.timeout(10_000),
    }));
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
    const res = await outboundFetch('brevo', 'https://api.brevo.com/v3/smtp/email', () => ({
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
      signal: AbortSignal.timeout(10_000),
    }));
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

/**
 * Code de confirmation pour un changement d'adresse e-mail. Deux e-mails sont
 * envoyés (adresse actuelle et nouvelle) : l'opération n'aboutit que si les
 * deux codes sont fournis, ce qui empêche un changement déclenché par un tiers
 * disposant d'un seul canal.
 */
export async function sendEmailChangeCodeEmail(params: {
  to: string;
  displayName: string;
  code: string;
  kind: 'CURRENT_ADDRESS' | 'NEW_ADDRESS';
  newEmail: string;
  language: LanguageCode;
}): Promise<EmailSendResult> {
  const copy: Record<LanguageCode, { subject: string; title: string; intro: (email: string) => string; footer: string }> = {
    fr: {
      subject: 'Confirmation de changement d’adresse e-mail — USDT Growth Agent',
      title: 'Confirmez le changement d’adresse e-mail',
      intro: (email) =>
        params.kind === 'CURRENT_ADDRESS'
          ? `Une demande de changement vers ${email} a été faite. Voici votre code de confirmation (valable 30 minutes) :`
          : `Voici votre code de confirmation pour devenir l’adresse de connexion du compte (valable 30 minutes) :`,
      footer:
        params.kind === 'CURRENT_ADDRESS'
          ? 'Si vous n’êtes pas à l’origine de cette demande, changez immédiatement votre mot de passe.'
          : 'Si vous n’êtes pas concerné par cette demande, ignorez cet e-mail — sans vos deux codes, rien ne change.',
    },
    en: {
      subject: 'Email address change confirmation — USDT Growth Agent',
      title: 'Confirm the email address change',
      intro: (email) =>
        params.kind === 'CURRENT_ADDRESS'
          ? `A change to ${email} was requested. Here is your confirmation code (valid 30 minutes):`
          : 'Here is your confirmation code to become the account login address (valid 30 minutes):',
      footer:
        params.kind === 'CURRENT_ADDRESS'
          ? 'If you did not request this, change your password immediately.'
          : 'If this request is not yours, ignore this email — nothing changes without both codes.',
    },
    es: {
      subject: 'Confirmación de cambio de correo — USDT Growth Agent',
      title: 'Confirma el cambio de correo electrónico',
      intro: (email) =>
        params.kind === 'CURRENT_ADDRESS'
          ? `Se solicitó un cambio a ${email}. Aquí está su código de confirmación (válido 30 minutos):`
          : 'Aquí está su código para convertirse en la dirección de acceso (válido 30 minutos):',
      footer: params.kind === 'CURRENT_ADDRESS' ? 'Si no lo solicitó, cambie su contraseña de inmediato.' : 'Si no es su solicitud, ignore este correo.',
    },
    pt: {
      subject: 'Confirmação de alteração de e-mail — USDT Growth Agent',
      title: 'Confirme a alteração de e-mail',
      intro: (email) =>
        params.kind === 'CURRENT_ADDRESS'
          ? `Foi solicitada uma alteração para ${email}. Aqui está seu código de confirmação (válido 30 minutos):`
          : 'Aqui está seu código para se tornar o endereço de acesso (válido 30 minutos):',
      footer: params.kind === 'CURRENT_ADDRESS' ? 'Se não solicitou, altere sua senha imediatamente.' : 'Se não for seu pedido, ignore este e-mail.',
    },
    ar: {
      subject: 'تأكيد تغيير البريد الإلكتروني — USDT Growth Agent',
      title: 'تأكيد تغيير عنوان البريد الإلكتروني',
      intro: () => 'إليك رمز التأكيد (صالح لمدة 30 دقيقة):',
      footer: 'إذا لم تكن أنت من طلب ذلك، تجاهل هذه الرسالة.',
    },
  };

  const c = copy[params.language] || copy.fr;
  const dir = params.language === 'ar' ? 'rtl' : 'ltr';
  const appUrl = publicAppUrl();
  const html = buildEmailHtml({
    title: c.title,
    displayName: params.displayName,
    intro: c.intro(params.newEmail),
    code: params.code,
    actionUrl: appUrl,
    cta: params.kind === 'CURRENT_ADDRESS' ? 'Ouvrir le compte' : 'Ouvrir le compte',
    footer: c.footer,
    dir,
  });
  const text = `${c.title}\n\n${c.intro(params.newEmail)} ${params.code}\n\n${c.footer}`;
  return dispatchEmail({
    to: params.to,
    subject: c.subject,
    html,
    text,
    codeForPreviewOnly: params.code,
  });
}

export type SecurityAlertKind = 'PASSWORD_CHANGED' | 'EMAIL_CHANGED';

/**
 * E-mail d'alerte de sécurité (phase 5) : envoyé après un changement sensible.
 * Une panne d'envoi ne doit jamais bloquer l'action déjà enregistrée, l'appelant
 * décide de la tolérance.
 */
export async function sendSecurityAlertEmail(params: {
  to: string;
  displayName: string;
  language: LanguageCode;
  kind: SecurityAlertKind;
  detail: string;
  occurredAtUtc: string;
}): Promise<EmailSendResult> {
  const copy: Record<
    LanguageCode,
    { subject: string; title: string; intro: string; labels: Record<SecurityAlertKind, string>; footer: string }
  > = {
    fr: {
      subject: 'Alerte de sécurité — USDT Growth Agent',
      title: 'Votre compte a été modifié',
      intro: 'Voici le changement enregistré à l’instant :',
      labels: { PASSWORD_CHANGED: 'Mot de passe', EMAIL_CHANGED: 'Adresse e-mail' },
      footer: 'Si vous n’êtes pas à l’origine de ce changement, réinitialisez votre mot de passe immédiatement.',
    },
    en: {
      subject: 'Security alert — USDT Growth Agent',
      title: 'Your account was changed',
      intro: 'Here is the change that was just recorded:',
      labels: { PASSWORD_CHANGED: 'Password', EMAIL_CHANGED: 'Email address' },
      footer: 'If you did not make this change, reset your password immediately.',
    },
    es: {
      subject: 'Alerta de seguridad — USDT Growth Agent',
      title: 'Tu cuenta ha sido modificada',
      intro: 'Este es el cambio registrado hace un instante:',
      labels: { PASSWORD_CHANGED: 'Contraseña', EMAIL_CHANGED: 'Correo electrónico' },
      footer: 'Si no realizaste este cambio, restablece tu contraseña de inmediato.',
    },
    pt: {
      subject: 'Alerta de segurança — USDT Growth Agent',
      title: 'Sua conta foi alterada',
      intro: 'Esta é a alteração registrada agora:',
      labels: { PASSWORD_CHANGED: 'Senha', EMAIL_CHANGED: 'Endereço de e-mail' },
      footer: 'Se você não fez essa alteração, redefina sua senha imediatamente.',
    },
    ar: {
      subject: 'تنبيه أمني — USDT Growth Agent',
      title: 'تم تغيير حسابك',
      intro: 'هذا هو التغيير الذي تم تسجيله للتو:',
      labels: { PASSWORD_CHANGED: 'كلمة المرور', EMAIL_CHANGED: 'البريد الإلكتروني' },
      footer: 'إذا لم تقم بهذا التغيير، فأعد تعيين كلمة المرور فوراً.',
    },
  };

  const c = copy[params.language] || copy.fr;
  const dir = params.language === 'ar' ? 'rtl' : 'ltr';
  const appUrl = publicAppUrl();
  const safeDetail = escapeHtml(params.detail);
  const safeWhen = escapeHtml(params.occurredAtUtc);
  const html = `<!doctype html>
<html dir="${dir}">
<body style="margin:0;padding:24px;background:#F4F7FB;font-family:Inter,Arial,sans-serif;color:#0F172A;">
  <div style="max-width:520px;margin:0 auto;background:#FFFFFF;border:1px solid #E2E8F0;border-radius:16px;padding:28px;">
    <p style="margin:0 0 8px 0;font-size:12px;font-weight:700;letter-spacing:0.06em;color:#B91C1C;text-transform:uppercase;">⚠ ${escapeHtml(c.title)}</p>
    <h1 style="margin:0 0 12px 0;font-size:20px;line-height:1.3;color:#0F172A;">${escapeHtml(c.labels[params.kind])}</h1>
    <p style="margin:0 0 16px 0;font-size:14px;line-height:1.5;color:#334155;">Bonjour ${escapeHtml(params.displayName)},</p>
    <p style="margin:0 0 16px 0;font-size:14px;line-height:1.5;color:#334155;">${escapeHtml(c.intro)}</p>
    <div style="margin:0 0 20px 0;padding:16px;border-radius:12px;background:#FEF2F2;border:1px solid #FCA5A5;">
      <p style="margin:0 0 6px 0;font-size:13px;color:#7F1D1D;"><strong>${escapeHtml(c.labels[params.kind])}</strong> : ${safeDetail}</p>
      <p style="margin:0;font-size:13px;color:#7F1D1D;">UTC : ${safeWhen}</p>
    </div>
    <p style="margin:0 0 20px 0;text-align:center;">
      <a href="${escapeHtml(appUrl)}" style="display:inline-block;padding:12px 22px;border-radius:10px;background:#5B46F6;color:#FFFFFF;font-size:14px;font-weight:600;text-decoration:none;">Ouvrir le compte</a>
    </p>
    <p style="margin:0;font-size:12px;line-height:1.5;color:#64748B;">${escapeHtml(c.footer)}</p>
  </div>
</body>
</html>`;
  const text = `${c.title}\n${c.labels[params.kind]} : ${params.detail}\nUTC : ${params.occurredAtUtc}\n\n${c.footer}\n${appUrl}`;
  return dispatchEmail({
    to: params.to,
    subject: c.subject,
    html,
    text,
    // Un e-mail d'alerte ne doit jamais révéler le code de vérification :
    // hors fournisseur réel, rien n'est renvoyé au client.
    codeForPreviewOnly: '',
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
