/**
 * Politique de mot de passe, appliquée aux trois points d'entrée :
 * inscription, changement de mot de passe, réinitialisation.
 *
 * Choix : 10 caractères minimum plutôt qu'un mélange de classes de caractères.
 * Les règles de composition poussent aux motifs prévisibles (« Motdepasse1! ») ;
 * la longueur et le refus des mots de passe courants protègent mieux.
 */

export const MIN_PASSWORD_LENGTH = 10;
export const MAX_PASSWORD_LENGTH = 200;

/** Liste courte des mots de passe les plus utilisés — pas un dictionnaire complet. */
const COMMON_PASSWORDS = new Set([
  '123456789',
  '1234567890',
  '12345678',
  'password',
  'password1',
  'password123',
  'motdepasse',
  'motdepasse1',
  'azerty123',
  'azertyuiop',
  'qwerty123',
  'qwertyuiop',
  'iloveyou',
  'admin123',
  'administrateur',
  'bienvenue',
  'bienvenue1',
  'bonjour123',
  'soleil123',
  'crypto123',
  'bitcoin123',
  'usdtgrowth',
  'letmein123',
  'welcome123',
  'changeme123',
  'mot2passe',
  'supersecret',
]);

export const PASSWORD_POLICY_TEXT = `Au moins ${MIN_PASSWORD_LENGTH} caractères, sans mot de passe courant ni votre adresse e-mail.`;

/**
 * Retourne un message d'erreur, ou null si le mot de passe est acceptable.
 * `email` permet de refuser un mot de passe construit sur l'adresse.
 */
export function validatePassword(password: unknown, email?: string): string | null {
  if (typeof password !== 'string' || password.length === 0) {
    return 'Mot de passe requis.';
  }
  if (password.length < MIN_PASSWORD_LENGTH) {
    return `Le mot de passe doit contenir au moins ${MIN_PASSWORD_LENGTH} caractères.`;
  }
  if (password.length > MAX_PASSWORD_LENGTH) {
    return `Le mot de passe ne peut pas dépasser ${MAX_PASSWORD_LENGTH} caractères.`;
  }
  const normalized = password.toLowerCase();
  if (COMMON_PASSWORDS.has(normalized)) {
    return 'Ce mot de passe est trop courant. Choisissez-en un autre.';
  }
  if (/^(.)\1+$/u.test(password)) {
    return 'Le mot de passe ne peut pas être un même caractère répété.';
  }
  if (email) {
    const localPart = email.split('@')[0]?.toLowerCase() ?? '';
    if (localPart.length >= 3 && normalized.includes(localPart)) {
      return 'Le mot de passe ne doit pas contenir votre adresse e-mail.';
    }
  }
  return null;
}
