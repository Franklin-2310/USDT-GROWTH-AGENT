import type { LanguageCode } from '../types/domain';

export interface LanguageOption {
  code: LanguageCode;
  name: string;
  nativeName: string;
  dir: 'ltr' | 'rtl';
}

export const SUPPORTED_LANGUAGES: LanguageOption[] = [
  { code: 'fr', name: 'French', nativeName: 'Français', dir: 'ltr' },
  { code: 'en', name: 'English', nativeName: 'English', dir: 'ltr' },
  { code: 'es', name: 'Spanish', nativeName: 'Español', dir: 'ltr' },
  { code: 'pt', name: 'Portuguese', nativeName: 'Português', dir: 'ltr' },
  { code: 'ar', name: 'Arabic', nativeName: 'العربية', dir: 'rtl' },
];

export interface Translations {
  brand: string;
  authHeroTitle: string;
  authHeroDesc: string;
  authReadOnlyTitle: string;
  authReadOnlyDesc: string;
  authNoCustodyTitle: string;
  authNoCustodyDesc: string;
  loginTab: string;
  registerTab: string;
  nameLabel: string;
  emailLabel: string;
  passwordLabel: string;
  mfaLabel: string;
  signInBtn: string;
  signUpBtn: string;
  demoBtn: string;
  demoHint: string;
  languageLabel: string;
  themeLight: string;
  themeDark: string;
  forgotPasswordLink: string;
  backToLogin: string;
  verifyEmailTitle: string;
  verifyEmailDesc: string;
  verifyCodeLabel: string;
  verifySubmitBtn: string;
  resendCodeBtn: string;
  forgotTitle: string;
  forgotDesc: string;
  sendResetCodeBtn: string;
  resetTitle: string;
  resetNewPassLabel: string;
  resetSubmitBtn: string;
  resetSuccessMsg: string;
  previewMailNotice: string;
  checkSpamHint: string;
  nav: {
    overview: string;
    opportunities: string;
    missions: string;
    exchanges: string;
    transfers: string;
    portfolio: string;
    capital: string;
    market: string;
    trading: string;
    analytics: string;
    bots: string;
    real: string;
    reports: string;
    settings: string;
    more: string;
    shortOverview: string;
    shortOpps: string;
    shortTransfers: string;
    shortMarket: string;
  };
  topBar: {
    demoMode: string;
    verifiedAccount: string;
    newTransfer: string;
    signOut: string;
    allModules: string;
    installApp: string;
    mobileApp: string;
  };
  overview: {
    title: string;
    refresh: string;
    confirmedCapital: string;
    confirmedBadge: string;
    goalProgress: string;
    pendingOutside: string;
    pendingBadge: string;
    missionsAndScan: string;
    trajectoryTitle: string;
    trajectorySub: string;
    exchangesAndWallets: string;
    quickShortcuts: string;
    exploreOpps: string;
    trackMissions: string;
  };
  settings: {
    title: string;
    subtitle: string;
    saveBtn: string;
    languageField: string;
    themeField: string;
    exportJson: string;
    mfaTitle: string;
    sessionsTitle: string;
    auditTitle: string;
    deleteTitle: string;
  };
  views: {
    exchangesTitle: string;
    exchangesSub: string;
    transfersTitle: string;
    transfersSub: string;
    portfolioTitle: string;
    portfolioSub: string;
    oppsTitle: string;
    oppsSub: string;
    missionsTitle: string;
    missionsSub: string;
    marketTitle: string;
    marketSub: string;
    tradingTitle: string;
    tradingSub: string;
    reportsTitle: string;
    reportsSub: string;
  };
}

const FR: Translations = {
  brand: 'USDT Growth Agent',
  authHeroTitle: 'Intelligence crypto vérifiée et suivi de capital non dépositaire.',
  authHeroDesc:
    'Centralisez vos opportunités vérifiées, analysez les marchés, simulez vos stratégies en paper trading et pilotez vos transferts depuis votre propre wallet sans jamais céder vos clés privées.',
  authReadOnlyTitle: 'Exchanges Read-only strict',
  authReadOnlyDesc:
    'Toute clé API disposant de permissions Withdraw ou Trade est automatiquement rejetée côté serveur.',
  authNoCustodyTitle: 'Zéro custody · Zéro promesse',
  authNoCustodyDesc:
    'Aucune détention de fonds ni prédiction de rendement. Les récompenses en attente restent hors capital confirmé.',
  loginTab: 'Connexion',
  registerTab: 'Créer un compte',
  nameLabel: 'Nom ou libellé du compte',
  emailLabel: 'Adresse e-mail',
  passwordLabel: 'Mot de passe (min. 8 caractères)',
  mfaLabel: 'Code MFA TOTP (6 chiffres)',
  signInBtn: 'Se connecter',
  signUpBtn: 'Créer le compte',
  demoBtn: 'Explorer l’espace DEMO isolé',
  demoHint: 'Toutes les données de démonstration sont explicitement marquées DEMO.',
  languageLabel: 'Langue',
  themeLight: 'Clair',
  themeDark: 'Sombre',
  forgotPasswordLink: 'Mot de passe oublié ?',
  backToLogin: 'Retour à la connexion',
  verifyEmailTitle: 'Vérifiez votre adresse e-mail',
  verifyEmailDesc: 'Saisissez le code à 6 chiffres envoyé à votre adresse e-mail (valable 15 minutes).',
  verifyCodeLabel: 'Code de vérification (6 chiffres)',
  verifySubmitBtn: 'Confirmer mon e-mail',
  resendCodeBtn: 'Renvoyer le code',
  forgotTitle: 'Mot de passe oublié',
  forgotDesc: 'Saisissez votre adresse e-mail pour recevoir un code de réinitialisation.',
  sendResetCodeBtn: 'Envoyer le code',
  resetTitle: 'Réinitialiser le mot de passe',
  resetNewPassLabel: 'Nouveau mot de passe (min. 8 caractères)',
  resetSubmitBtn: 'Mettre à jour le mot de passe',
  resetSuccessMsg: 'Mot de passe mis à jour. Toutes vos anciennes sessions ont été révoquées.',
  previewMailNotice: 'Mode aperçu (RESEND_API_KEY / BREVO_API_KEY non configuré) — Code de test :',
  checkSpamHint: 'Le code peut arriver dans le dossier Spam ou Indésirables. Ajoutez l’expéditeur à vos contacts, puis vérifiez ce dossier.',
  nav: {
    overview: 'Vue d’ensemble',
    opportunities: 'Opportunités',
    missions: 'Mes missions',
    exchanges: 'Exchanges connectés',
    transfers: 'Centre de transferts',
    portfolio: 'Portefeuille & ledger',
    capital: 'Capital & Revenu',
    market: 'Market Scanner',
    trading: 'Trading Lab',
    analytics: 'Analyses',
    bots: 'Robots',
    real: 'Trading réel',
    reports: 'Rapports & IA',
    settings: 'Paramètres & sécurité',
    more: 'Plus',
    shortOverview: 'Vue',
    shortOpps: 'Opport.',
    shortTransfers: 'Transferts',
    shortMarket: 'Marché',
  },
  topBar: {
    demoMode: 'Mode DEMO',
    verifiedAccount: 'Compte vérifié',
    newTransfer: 'Nouveau transfert',
    signOut: 'Déconnexion',
    allModules: 'Tous les modules',
    installApp: "Installer l'app",
    mobileApp: 'App Mobile',
  },
  overview: {
    title: 'Vue d’ensemble',
    refresh: 'Actualiser',
    confirmedCapital: 'Capital net confirmé',
    confirmedBadge: 'Confirmé',
    goalProgress: 'Progression objectif',
    pendingOutside: 'En attente (hors capital)',
    pendingBadge: 'Pending',
    missionsAndScan: 'Missions & dernier scan',
    trajectoryTitle: 'Trajectoire du capital confirmé',
    trajectorySub: 'Calculée uniquement à partir des événements confirmés du ledger (hors pending et paper trading)',
    exchangesAndWallets: 'Exchanges & Wallets',
    quickShortcuts: 'Raccourcis rapides',
    exploreOpps: 'Explorer les opportunités vérifiées',
    trackMissions: 'Suivre mes missions',
  },
  settings: {
    title: 'Paramètres & sécurité',
    subtitle: 'Profil, langue, thème, éligibilité pays, MFA TOTP, sessions actives et journal d’audit sans secrets.',
    saveBtn: 'Sauvegarder les paramètres',
    languageField: 'Langue préférée',
    themeField: 'Apparence',
    exportJson: 'Exporter mes données (JSON)',
    mfaTitle: 'Authentification multi-facteurs (MFA TOTP)',
    sessionsTitle: 'Sessions actives',
    auditTitle: 'Journal d’audit sécurisé (identifiants masqués, zéro secret)',
    deleteTitle: 'Suppression définitive du compte',
  },
  views: {
    exchangesTitle: 'Exchanges connectés',
    exchangesSub: 'Connexions strictement Read-only. Aucun secret conservé dans le navigateur ; toute permission Withdraw ou Trade est refusée.',
    transfersTitle: 'Centre de transferts non dépositaire',
    transfersSub: 'Aucun dépôt custodial ni retrait API exchange : vous signez uniquement depuis votre propre wallet.',
    portfolioTitle: 'Portefeuille & Ledger append-only',
    portfolioSub: 'Comptabilité immuable : toute correction crée un événement compensatoire sans jamais écraser l’historique.',
    oppsTitle: 'Opportunités vérifiées',
    oppsSub: 'Score /100 explicable (non probabiliste) avec vérification d’éligibilité pays, KYC, frais et preuves.',
    missionsTitle: 'Mes missions & échéances',
    missionsSub: 'Suivi pas à pas de vos opportunités suivies, rappels d’échéance et archivage des preuves d’exécution.',
    marketTitle: 'Market Scanner',
    marketSub: 'Watchlist multi-timeframe, indicateurs techniques et signaux explicables (informatifs uniquement).',
    tradingTitle: 'Trading Lab & Paper Trading',
    tradingSub: 'Backtesting chronologique et portefeuille virtuel séparé (aucun endpoint d’ordre réel).',
    reportsTitle: 'Rapports, Alertes & Recherche',
    reportsSub: 'Jobs quotidiens idempotents, centre d’alertes, assistant sourcé et détecteur de risques.',
  },
};

const EN: Translations = {
  brand: 'USDT Growth Agent',
  authHeroTitle: 'Verified crypto opportunity intelligence & non-custodial capital tracking.',
  authHeroDesc:
    'Discover verified opportunities, analyze markets, run chronological paper trading simulations, and manage non-custodial wallet transfers without ever sharing private keys.',
  authReadOnlyTitle: 'Strict Read-only Exchanges',
  authReadOnlyDesc:
    'Any API key with Withdraw or Trade permissions is automatically rejected on the server.',
  authNoCustodyTitle: 'Zero Custody · No Yield Promises',
  authNoCustodyDesc:
    'No custody of funds or return guarantees. Pending rewards stay strictly separate from confirmed capital.',
  loginTab: 'Sign In',
  registerTab: 'Create Account',
  nameLabel: 'Display name or account label',
  emailLabel: 'Email address',
  passwordLabel: 'Password (min. 8 characters)',
  mfaLabel: 'MFA TOTP code (6 digits)',
  signInBtn: 'Sign In',
  signUpBtn: 'Create Account',
  demoBtn: 'Explore isolated DEMO workspace',
  demoHint: 'All demonstration records are explicitly badged DEMO.',
  languageLabel: 'Language',
  themeLight: 'Light',
  themeDark: 'Dark',
  forgotPasswordLink: 'Forgot password?',
  backToLogin: 'Back to Sign In',
  verifyEmailTitle: 'Verify your email address',
  verifyEmailDesc: 'Enter the 6-digit verification code sent to your email address (valid for 15 minutes).',
  verifyCodeLabel: 'Verification code (6 digits)',
  verifySubmitBtn: 'Verify my email',
  resendCodeBtn: 'Resend code',
  forgotTitle: 'Forgot password',
  forgotDesc: 'Enter your email address to receive a one-time password reset code.',
  sendResetCodeBtn: 'Send reset code',
  resetTitle: 'Reset password',
  resetNewPassLabel: 'New password (min. 8 characters)',
  resetSubmitBtn: 'Update password',
  resetSuccessMsg: 'Password updated. All previous sessions have been revoked.',
  previewMailNotice: 'Preview mode (no RESEND_API_KEY / BREVO_API_KEY configured) — Test code:',
  checkSpamHint: 'The code may land in Spam or Junk. Add the sender to your contacts, then check that folder.',
  nav: {
    overview: 'Overview',
    opportunities: 'Opportunities',
    missions: 'My Missions',
    exchanges: 'Connected Exchanges',
    transfers: 'Transfer Center',
    portfolio: 'Portfolio & Ledger',
    capital: 'Capital & Income',
    market: 'Market Scanner',
    trading: 'Trading Lab',
    analytics: 'Analytics',
    bots: 'Robots',
    real: 'Real Trading',
    reports: 'Reports & AI',
    settings: 'Settings & Security',
    more: 'More',
    shortOverview: 'Home',
    shortOpps: 'Opps',
    shortTransfers: 'Transfer',
    shortMarket: 'Market',
  },
  topBar: {
    demoMode: 'DEMO Mode',
    verifiedAccount: 'Verified account',
    newTransfer: 'New Transfer',
    signOut: 'Sign Out',
    allModules: 'All Modules',
    installApp: 'Install App',
    mobileApp: 'Mobile App',
  },
  overview: {
    title: 'Overview',
    refresh: 'Refresh',
    confirmedCapital: 'Confirmed Net Capital',
    confirmedBadge: 'Confirmed',
    goalProgress: 'Target Progress',
    pendingOutside: 'Pending (excluded)',
    pendingBadge: 'Pending',
    missionsAndScan: 'Missions & Last Scan',
    trajectoryTitle: 'Confirmed Capital Trajectory',
    trajectorySub: 'Computed strictly from confirmed ledger events (excluding pending and paper trading)',
    exchangesAndWallets: 'Exchanges & Wallets',
    quickShortcuts: 'Quick Shortcuts',
    exploreOpps: 'Explore verified opportunities',
    trackMissions: 'Track my missions',
  },
  settings: {
    title: 'Settings & Security',
    subtitle: 'Profile, language, theme, country eligibility, MFA TOTP, active sessions, and secret-free audit log.',
    saveBtn: 'Save Settings',
    languageField: 'Preferred Language',
    themeField: 'Appearance',
    exportJson: 'Export my data (JSON)',
    mfaTitle: 'Multi-Factor Authentication (MFA TOTP)',
    sessionsTitle: 'Active Sessions',
    auditTitle: 'Security Audit Log (masked actors, zero secrets)',
    deleteTitle: 'Permanent Account Deletion',
  },
  views: {
    exchangesTitle: 'Connected Exchanges',
    exchangesSub: 'Strict Read-only connections. No secrets stored in browser; Withdraw or Trade permissions are rejected.',
    transfersTitle: 'Non-Custodial Transfer Center',
    transfersSub: 'No custodial deposits or exchange API withdrawals: you sign transactions strictly from your own wallet.',
    portfolioTitle: 'Portfolio & Append-Only Ledger',
    portfolioSub: 'Immutable accounting: corrections create compensating events without ever overwriting history.',
    oppsTitle: 'Verified Opportunities',
    oppsSub: 'Explainable /100 score (non-probabilistic) with country eligibility, KYC, fees, and evidence checks.',
    missionsTitle: 'My Missions & Deadlines',
    missionsSub: 'Step-by-step checklists for tracked opportunities, deadline reminders, and execution proofs.',
    marketTitle: 'Market Scanner',
    marketSub: 'Multi-timeframe watchlist, technical indicators, and explainable signals (informational only).',
    tradingTitle: 'Trading Lab & Paper Trading',
    tradingSub: 'Chronological backtesting and isolated virtual portfolio (zero real order endpoints).',
    reportsTitle: 'Reports, Alerts & AI Research',
    reportsSub: 'Idempotent daily jobs, alert center, source-grounded AI assistant, and risk detector.',
  },
};

const ES: Translations = {
  ...EN,
  authHeroTitle: 'Inteligencia cripto verificada y seguimiento de capital no custodial.',
  authHeroDesc:
    'Centraliza oportunidades verificadas, analiza mercados, simula estrategias en paper trading y gestiona transferencias desde tu propia wallet sin entregar claves privadas.',
  authReadOnlyTitle: 'Exchanges Solo Lectura',
  authReadOnlyDesc: 'Cualquier clave API con permisos Withdraw o Trade es rechazada en el servidor.',
  authNoCustodyTitle: 'Cero Custodia · Sin Promesas',
  authNoCustodyDesc: 'Sin custodia de fondos ni garantías. Las recompensas pendientes quedan fuera del capital confirmado.',
  loginTab: 'Iniciar sesión',
  registerTab: 'Crear cuenta',
  nameLabel: 'Nombre o etiqueta de cuenta',
  emailLabel: 'Correo electrónico',
  passwordLabel: 'Contraseña (mín. 8 caracteres)',
  signInBtn: 'Entrar',
  signUpBtn: 'Crear cuenta',
  demoBtn: 'Explorar espacio DEMO aislado',
  demoHint: 'Todos los datos de demostración están marcados como DEMO.',
  languageLabel: 'Idioma',
  themeLight: 'Claro',
  themeDark: 'Oscuro',
  forgotPasswordLink: '¿Olvidaste tu contraseña?',
  backToLogin: 'Volver al inicio de sesión',
  verifyEmailTitle: 'Verifica tu correo electrónico',
  verifyEmailDesc: 'Introduce el código de 6 dígitos enviado a tu correo (válido 15 minutos).',
  verifyCodeLabel: 'Código de verificación (6 dígitos)',
  verifySubmitBtn: 'Confirmar mi correo',
  resendCodeBtn: 'Reenviar código',
  forgotTitle: 'Recuperar contraseña',
  forgotDesc: 'Introduce tu correo para recibir un código de restablecimiento.',
  sendResetCodeBtn: 'Enviar código',
  resetTitle: 'Restablecer contraseña',
  resetNewPassLabel: 'Nueva contraseña (mín. 8 caracteres)',
  resetSubmitBtn: 'Actualizar contraseña',
  resetSuccessMsg: 'Contraseña actualizada. Todas las sesiones anteriores fueron revocadas.',
  previewMailNotice: 'Modo vista previa (sin RESEND_API_KEY / BREVO_API_KEY) — Código de prueba:',
  checkSpamHint: 'El código puede llegar a Spam o Correo no deseado. Añade el remitente a tus contactos y revisa esa carpeta.',
  nav: {
    overview: 'Resumen',
    opportunities: 'Oportunidades',
    missions: 'Mis misiones',
    exchanges: 'Exchanges conectados',
    transfers: 'Centro de transferencias',
    portfolio: 'Cartera y ledger',
    capital: 'Capital e ingresos',
    market: 'Escáner de mercado',
    trading: 'Laboratorio Trading',
    analytics: 'Analíticas',
    bots: 'Robots',
    real: 'Trading real',
    reports: 'Informes e IA',
    settings: 'Ajustes y seguridad',
    more: 'Más',
    shortOverview: 'Inicio',
    shortOpps: 'Oport.',
    shortTransfers: 'Envíos',
    shortMarket: 'Mercado',
  },
  topBar: {
    demoMode: 'Modo DEMO',
    verifiedAccount: 'Cuenta verificada',
    newTransfer: 'Nueva transferencia',
    signOut: 'Cerrar sesión',
    allModules: 'Todos los módulos',
    installApp: 'Instalar app',
    mobileApp: 'App Móvil',
  },
  overview: {
    title: 'Resumen',
    refresh: 'Actualizar',
    confirmedCapital: 'Capital neto confirmado',
    confirmedBadge: 'Confirmado',
    goalProgress: 'Progreso objetivo',
    pendingOutside: 'Pendiente (excluido)',
    pendingBadge: 'Pendiente',
    missionsAndScan: 'Misiones y último escaneo',
    trajectoryTitle: 'Trayectoria del capital confirmado',
    trajectorySub: 'Calculada solo con eventos confirmados del ledger (sin pendientes ni paper trading)',
    exchangesAndWallets: 'Exchanges y Wallets',
    quickShortcuts: 'Accesos rápidos',
    exploreOpps: 'Explorar oportunidades verificadas',
    trackMissions: 'Seguir mis misiones',
  },
  settings: {
    title: 'Ajustes y seguridad',
    subtitle: 'Perfil, idioma, tema, país de elegibilidad, MFA TOTP, sesiones activas y registro de auditoría.',
    saveBtn: 'Guardar ajustes',
    languageField: 'Idioma preferido',
    themeField: 'Apariencia',
    exportJson: 'Exportar mis datos (JSON)',
    mfaTitle: 'Autenticación multifactor (MFA TOTP)',
    sessionsTitle: 'Sesiones activas',
    auditTitle: 'Registro de auditoría seguro (sin secretos)',
    deleteTitle: 'Eliminación definitiva de la cuenta',
  },
  views: {
    exchangesTitle: 'Exchanges conectados',
    exchangesSub: 'Conexiones estrictamente de solo lectura. Sin secretos en el navegador; se rechazan permisos Withdraw o Trade.',
    transfersTitle: 'Centro de transferencias no custodial',
    transfersSub: 'Sin depósitos custodiales ni retiros por API: firmas únicamente desde tu propia wallet.',
    portfolioTitle: 'Cartera y Ledger append-only',
    portfolioSub: 'Contabilidad inmutable: cada corrección crea un evento compensatorio sin borrar el historial.',
    oppsTitle: 'Oportunidades verificadas',
    oppsSub: 'Puntuación /100 explicable (no probabilística) con verificación de país, KYC, comisiones y pruebas.',
    missionsTitle: 'Mis misiones y plazos',
    missionsSub: 'Seguimiento paso a paso de oportunidades, recordatorios de vencimiento y archivo de pruebas.',
    marketTitle: 'Escáner de mercado',
    marketSub: 'Watchlist multi-timeframe, indicadores técnicos y señales explicables (solo informativo).',
    tradingTitle: 'Laboratorio Trading & Paper Trading',
    tradingSub: 'Backtesting cronológico y cartera virtual separada (sin órdenes reales).',
    reportsTitle: 'Informes, Alertas e Investigación IA',
    reportsSub: 'Trabajos diarios idempotentes, centro de alertas, asistente con fuentes y detector de riesgos.',
  },
};

const PT: Translations = {
  ...EN,
  authHeroTitle: 'Inteligência cripto verificada e acompanhamento de capital não custodial.',
  authHeroDesc:
    'Descubra oportunidades verificadas, analise mercados, simule estratégias em paper trading e gerencie transferências pela sua própria wallet sem expor chaves privadas.',
  authReadOnlyTitle: 'Exchanges Somente Leitura',
  authReadOnlyDesc: 'Qualquer chave API com permissões Withdraw ou Trade é recusada pelo servidor.',
  authNoCustodyTitle: 'Zero Custódia · Sem Promessas',
  authNoCustodyDesc: 'Sem custódia de fundos nem promessas de retorno. Recompensas pendentes ficam fora do capital confirmado.',
  loginTab: 'Entrar',
  registerTab: 'Criar conta',
  nameLabel: 'Nome ou identificação da conta',
  emailLabel: 'E-mail',
  passwordLabel: 'Senha (mín. 8 caracteres)',
  signInBtn: 'Entrar',
  signUpBtn: 'Criar conta',
  demoBtn: 'Explorar espaço DEMO isolado',
  demoHint: 'Todos os dados de demonstração são marcados como DEMO.',
  languageLabel: 'Idioma',
  themeLight: 'Claro',
  themeDark: 'Escuro',
  forgotPasswordLink: 'Esqueceu a senha?',
  backToLogin: 'Voltar ao login',
  verifyEmailTitle: 'Verifique seu endereço de e-mail',
  verifyEmailDesc: 'Digite o código de 6 dígitos enviado para seu e-mail (válido por 15 minutos).',
  verifyCodeLabel: 'Código de verificação (6 dígitos)',
  verifySubmitBtn: 'Confirmar meu e-mail',
  resendCodeBtn: 'Reenviar código',
  forgotTitle: 'Esqueceu a senha',
  forgotDesc: 'Informe seu e-mail para receber um código de redefinição.',
  sendResetCodeBtn: 'Enviar código',
  resetTitle: 'Redefinir senha',
  resetNewPassLabel: 'Nova senha (mín. 8 caracteres)',
  resetSubmitBtn: 'Atualizar senha',
  resetSuccessMsg: 'Senha atualizada. Todas as sessões anteriores foram revogadas.',
  previewMailNotice: 'Modo de visualização (sem RESEND_API_KEY / BREVO_API_KEY) — Código de teste:',
  checkSpamHint: 'O código pode ir para Spam ou Lixo eletrônico. Adicione o remetente aos contatos e verifique essa pasta.',
  nav: {
    overview: 'Visão geral',
    opportunities: 'Oportunidades',
    missions: 'Minhas missões',
    exchanges: 'Exchanges conectadas',
    transfers: 'Centro de transferências',
    portfolio: 'Portfólio e ledger',
    capital: 'Capital e renda',
    market: 'Scanner de mercado',
    trading: 'Trading Lab',
    analytics: 'Análises',
    bots: 'Robôs',
    real: 'Trading real',
    reports: 'Relatórios e IA',
    settings: 'Configurações e segurança',
    more: 'Mais',
    shortOverview: 'Início',
    shortOpps: 'Oport.',
    shortTransfers: 'Transf.',
    shortMarket: 'Mercado',
  },
  topBar: {
    demoMode: 'Modo DEMO',
    verifiedAccount: 'Conta verificada',
    newTransfer: 'Nova transferência',
    signOut: 'Sair',
    allModules: 'Todos os módulos',
    installApp: 'Instalar app',
    mobileApp: 'App Móvel',
  },
  overview: {
    title: 'Visão geral',
    refresh: 'Atualizar',
    confirmedCapital: 'Capital líquido confirmado',
    confirmedBadge: 'Confirmado',
    goalProgress: 'Progresso da meta',
    pendingOutside: 'Pendente (excluído)',
    pendingBadge: 'Pendente',
    missionsAndScan: 'Missões e último scan',
    trajectoryTitle: 'Trajetória do capital confirmado',
    trajectorySub: 'Calculada apenas com eventos confirmados do ledger',
    exchangesAndWallets: 'Exchanges e Wallets',
    quickShortcuts: 'Atalhos rápidos',
    exploreOpps: 'Explorar oportunidades verificadas',
    trackMissions: 'Acompanhar missões',
  },
  settings: {
    title: 'Configurações e segurança',
    subtitle: 'Perfil, idioma, tema, país de elegibilidade, MFA TOTP, sessões ativas e auditoria.',
    saveBtn: 'Salvar configurações',
    languageField: 'Idioma preferido',
    themeField: 'Aparência',
    exportJson: 'Exportar meus dados (JSON)',
    mfaTitle: 'Autenticação multifator (MFA TOTP)',
    sessionsTitle: 'Sessões ativas',
    auditTitle: 'Registro de auditoria seguro (sem segredos)',
    deleteTitle: 'Exclusão permanente da conta',
  },
  views: {
    exchangesTitle: 'Exchanges conectadas',
    exchangesSub: 'Conexões estritamente somente leitura. Nenhum segredo no navegador; permissões Withdraw ou Trade são recusadas.',
    transfersTitle: 'Centro de transferências não custodial',
    transfersSub: 'Sem depósitos custodiais nem saques por API: você assina apenas na sua própria wallet.',
    portfolioTitle: 'Portfólio e Ledger append-only',
    portfolioSub: 'Contabilidade imutável: correções criam eventos compensatórios sem apagar o histórico.',
    oppsTitle: 'Oportunidades verificadas',
    oppsSub: 'Pontuação /100 explicável com verificação de país, KYC, taxas e provas oficiais.',
    missionsTitle: 'Minhas missões e prazos',
    missionsSub: 'Checklists passo a passo, lembretes de prazo e registro de provas de execução.',
    marketTitle: 'Scanner de mercado',
    marketSub: 'Watchlist multi-timeframe, indicadores técnicos e sinais explicáveis (apenas informativo).',
    tradingTitle: 'Trading Lab & Paper Trading',
    tradingSub: 'Backtesting cronológico e carteira virtual isolada (sem ordens reais).',
    reportsTitle: 'Relatórios, Alertas e Pesquisa IA',
    reportsSub: 'Jobs diários idempotentes, central de alertas, assistente com fontes e detector de riscos.',
  },
};

const AR: Translations = {
  ...EN,
  authHeroTitle: 'تحليل الفرص المشفرة الموثقة وتتبع رأس المال غير الحاضن.',
  authHeroDesc:
    'اكتشف الفرص الموثقة، وحلل الأسواق، وجرب استراتيجيات التداول الورقي، وأدر التحويلات من محفظتك الخاصة دون مشاركة المفاتيح الخاصة.',
  authReadOnlyTitle: 'منصات تداول للقراءة فقط',
  authReadOnlyDesc: 'يتم رفض أي مفتاح API يحتوي على صلاحيات السحب أو التداول تلقائياً.',
  authNoCustodyTitle: 'بدون حفظ للأموال · بدون وعود عائد',
  authNoCustodyDesc: 'لا يتم حفظ الأموال ولا تقديم وعود ربح. المكافآت المعلقة تبقى منفصلة عن رأس المال المؤكد.',
  loginTab: 'تسجيل الدخول',
  registerTab: 'إنشاء حساب',
  nameLabel: 'الاسم أو وصف الحساب',
  emailLabel: 'البريد الإلكتروني',
  passwordLabel: 'كلمة المرور (8 أحرف على الأقل)',
  mfaLabel: 'رمز التحقق MFA TOTP',
  signInBtn: 'دخول',
  signUpBtn: 'إنشاء حساب',
  demoBtn: 'استكشاف مساحة DEMO المعزولة',
  demoHint: 'جميع البيانات التجريبية مميزة بوضوح بعلامة DEMO.',
  languageLabel: 'اللغة',
  themeLight: 'فاتح',
  themeDark: 'داكن',
  forgotPasswordLink: 'هل نسيت كلمة المرور؟',
  backToLogin: 'العودة لتسجيل الدخول',
  verifyEmailTitle: 'تأكيد البريد الإلكتروني',
  verifyEmailDesc: 'أدخل رمز التحقق المكون من 6 أرقام المرسل إلى بريدك (صالح لمدة 15 دقيقة).',
  verifyCodeLabel: 'رمز التحقق (6 أرقام)',
  verifySubmitBtn: 'تأكيد البريد الإلكتروني',
  resendCodeBtn: 'إعادة إرسال الرمز',
  forgotTitle: 'نسيت كلمة المرور',
  forgotDesc: 'أدخل بريدك الإلكتروني لاستلام رمز إعادة التعيين.',
  sendResetCodeBtn: 'إرسال الرمز',
  resetTitle: 'إعادة تعيين كلمة المرور',
  resetNewPassLabel: 'كلمة المرور الجديدة (8 أحرف على الأقل)',
  resetSubmitBtn: 'تحديث كلمة المرور',
  resetSuccessMsg: 'تم تحديث كلمة المرور وإلغاء جميع الجلسات السابقة.',
  previewMailNotice: 'وضع المعاينة (بدون RESEND_API_KEY / BREVO_API_KEY) — رمز الاختبار:',
  checkSpamHint: 'قد يصل الرمز إلى مجلد البريد غير المرغوب فيه (Spam). أضف المُرسِل إلى جهات اتصالك ثم افحص المجلد.',
  nav: {
    overview: 'نظرة عامة',
    opportunities: 'الفرص',
    missions: 'مهامي',
    exchanges: 'المنصات المتصلة',
    transfers: 'مركز التحويلات',
    portfolio: 'المحفظة والسجل',
    capital: 'رأس المال والدخل',
    market: 'ماسح السوق',
    trading: 'مختبر التداول',
    analytics: 'التحليلات',
    bots: 'الروبوتات',
    real: 'التداول الحقيقي',
    reports: 'التقارير والذكاء',
    settings: 'الإعدادات والأمان',
    more: 'المزيد',
    shortOverview: 'الرئيسية',
    shortOpps: 'الفرص',
    shortTransfers: 'تحويل',
    shortMarket: 'السوق',
  },
  topBar: {
    demoMode: 'وضع DEMO',
    verifiedAccount: 'حساب موثق',
    newTransfer: 'تحويل جديد',
    signOut: 'تسجيل الخروج',
    allModules: 'جميع الأقسام',
    installApp: 'تثبيت التطبيق',
    mobileApp: 'تطبيق الجوال',
  },
  overview: {
    title: 'نظرة عامة',
    refresh: 'تحديث',
    confirmedCapital: 'صافي رأس المال المؤكد',
    confirmedBadge: 'مؤكد',
    goalProgress: 'تقدم الهدف',
    pendingOutside: 'قيد الانتظار (مستبعد)',
    pendingBadge: 'معلق',
    missionsAndScan: 'المهام وآخر فحص',
    trajectoryTitle: 'مسار رأس المال المؤكد',
    trajectorySub: 'محسوب فقط من أحداث السجل المؤكدة',
    exchangesAndWallets: 'المنصات والمحافظ',
    quickShortcuts: 'اختصارات سريعة',
    exploreOpps: 'استكشاف الفرص الموثقة',
    trackMissions: 'متابعة مهامي',
  },
  settings: {
    title: 'الإعدادات والأمان',
    subtitle: 'الملف الشخصي، اللغة، المظهر، بلد الأهلية، المصادقة الثنائية، والجلسات.',
    saveBtn: 'حفظ الإعدادات',
    languageField: 'اللغة المفضلة',
    themeField: 'المظهر',
    exportJson: 'تصدير بياناتي (JSON)',
    mfaTitle: 'المصادقة متعددة العوامل (MFA TOTP)',
    sessionsTitle: 'الجلسات النشطة',
    auditTitle: 'سجل التدقيق الآمن (بدون أسرار)',
    deleteTitle: 'حذف الحساب نهائياً',
  },
  views: {
    exchangesTitle: 'المنصات المتصلة',
    exchangesSub: 'اتصال للقراءة فقط. لا يتم حفظ الأسرار في المتصفح ويتم رفض صلاحيات السحب والتداول.',
    transfersTitle: 'مركز التحويلات غير الحاضن',
    transfersSub: 'لا إيداع حاضن ولا سحب عبر API: تقوم بالتوقيع حصرياً من محفظتك الخاصة.',
    portfolioTitle: 'المحفظة والسجل الدائم',
    portfolioSub: 'محاسبة غير قابلة للتعديل: كل تصحيح ينشئ قيداً تعويضياً دون حذف التاريخ.',
    oppsTitle: 'الفرص الموثقة',
    oppsSub: 'تقييم من 100 قابل للتفسير مع فحص الأهلية والبلد والرسوم والأدلة الرسمية.',
    missionsTitle: 'مهامي والمواعيد النهائية',
    missionsSub: 'قوائم تحقق خطوة بخطوة، وتنبيهات المواعيد، وحفظ إثباتات التنفيذ.',
    marketTitle: 'ماسح السوق',
    marketSub: 'قائمة مراقبة متعددة الأطر الزمنية ومؤشرات فنية وإشارات مشروحة (للمعلومات فقط).',
    tradingTitle: 'مختبر التداول والتداول الورقي',
    tradingSub: 'اختبار رجعي زمني ومحفظة افتراضية معزولة دون أي أوامر حقيقية.',
    reportsTitle: 'التقارير والتنبيهات والبحث الذكي',
    reportsSub: 'مهام يومية متسقة، مركز تنبيهات، مساعد بحث موثق بالمصادر، وكاشف مخاطر.',
  },
};

const DICTIONARY: Record<LanguageCode, Translations> = {
  fr: FR,
  en: EN,
  es: ES,
  pt: PT,
  ar: AR,
};

export function getTranslations(lang: LanguageCode = 'fr'): Translations {
  return DICTIONARY[lang] || FR;
}

export function applyDocumentLocale(lang: LanguageCode): void {
  const opt = SUPPORTED_LANGUAGES.find((l) => l.code === lang) ?? SUPPORTED_LANGUAGES[0];
  document.documentElement.lang = opt.code;
  document.documentElement.dir = opt.dir;

  const canonical = document.querySelector('link[rel="canonical"]');
  if (canonical && typeof window !== 'undefined') {
    canonical.setAttribute('href', `${window.location.origin}${window.location.pathname}`);
  }
}

export type ThemeMode = 'light' | 'dark';

export function applyThemeMode(theme: ThemeMode): void {
  if (theme === 'dark') {
    document.documentElement.classList.add('dark');
  } else {
    document.documentElement.classList.remove('dark');
  }
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', theme === 'dark' ? '#080D19' : '#F4F7FB');
  }
}
