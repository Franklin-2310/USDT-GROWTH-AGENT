/**
 * Contrôles i18n et accessibilité de base (phase 7).
 *
 * Vérifie, sans navigateur :
 *   - les cinq langues (fr, en, es, pt, ar) sont déclarées, avec le bon sens
 *     d'écriture (arabe = droite à gauche) ;
 *   - chaque langue a exactement les mêmes clés que le français, sans clé
 *     manquante ni clé en trop ;
 *   - aucun libellé vide ;
 *   - l'arabe contient bien des caractères arabes (pas de copier-coller du
 *     français) ;
 *   - les libellés longs ne sont pas tronqués à la main (« … » en fin de texte).
 *
 * Usage : npx tsx tests/phase7_i18n_check.ts
 */

import { getTranslations, SUPPORTED_LANGUAGES } from '../src/lib/i18n.ts';

let passed = 0;
let failed = 0;

function check(label: string, condition: boolean, detail = ''): void {
  if (condition) {
    passed += 1;
    console.log(`OK   ${label}${detail ? ` — ${detail}` : ''}`);
  } else {
    failed += 1;
    console.log(`ÉCHEC ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

/** Aplatit un dictionnaire imbriqué en chemins `a.b.c` → valeur. */
function flatten(value: unknown, prefix = '', out = new Map<string, unknown>()): Map<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
      flatten(inner, prefix ? `${prefix}.${key}` : key, out);
    }
    return out;
  }
  out.set(prefix, value);
  return out;
}

const ARABIC_RE = /[\u0600-\u06FF]/;

function main(): void {
  console.log('== Langues déclarées ==');
  const codes = SUPPORTED_LANGUAGES.map((l) => l.code);
  check('cinq langues', codes.length === 5, codes.join(', '));
  check(
    'jeu attendu fr/en/es/pt/ar',
    ['fr', 'en', 'es', 'pt', 'ar'].every((code) => codes.includes(code as never)),
    codes.join(', ')
  );
  check(
    'seul l’arabe est de droite à gauche',
    SUPPORTED_LANGUAGES.every((l) => (l.code === 'ar' ? l.dir === 'rtl' : l.dir === 'ltr'))
  );

  const reference = flatten(getTranslations('fr'));
  console.log(`\n== Parité des clés (${reference.size} clés en référence) ==`);

  for (const { code } of SUPPORTED_LANGUAGES) {
    const flat = flatten(getTranslations(code));
    const missing = [...reference.keys()].filter((key) => !flat.has(key));
    const extra = [...flat.keys()].filter((key) => !reference.has(key));
    check(`parité ${code}`, missing.length === 0 && extra.length === 0, [
      missing.length ? `${missing.length} manquante(s) : ${missing.slice(0, 3).join(', ')}` : '',
      extra.length ? `${extra.length} en trop : ${extra.slice(0, 3).join(', ')}` : '',
    ]
      .filter(Boolean)
      .join(' · '));

    const empty = [...flat.entries()].filter(([, value]) => typeof value === 'string' && !value.trim());
    check(`aucun libellé vide ${code}`, empty.length === 0, empty.slice(0, 3).map(([key]) => key).join(', '));

    if (code === 'ar') {
      const values = [...flat.values()].filter((v): v is string => typeof v === 'string');
      const arabic = values.filter((v) => ARABIC_RE.test(v)).length;
      check('arabe réellement traduit', arabic >= Math.floor(values.length * 0.9), `${arabic}/${values.length} textes en arabe`);
    }
  }

  console.log('\n== Qualité des libellés ==');
  const truncated = [...flatten(getTranslations('fr')).entries()]
    .filter(([, value]) => typeof value === 'string' && /(\.\.\.|…)$/.test(value))
    .map(([key]) => key);
  check('aucun libellé tronqué par « … »', truncated.length === 0, truncated.slice(0, 5).join(', '));

  // Les sous-titres, aides et messages peuvent être longs : on ne borne que
  // les libellés d'action et de navigation.
  const LONG_TEXT_KEY_RE = /(Desc|Sub|Hint|Msg|Notice|Text|Help)$/;
  const tooLong = [...flatten(getTranslations('fr')).entries()].filter(
    ([key, value]) =>
      typeof value === 'string' && !LONG_TEXT_KEY_RE.test(key) && value.length > 120
  );
  check('libellés courts dans la limite', tooLong.length === 0, `${tooLong.length} libellé(s) > 120 caractères`);

  const dictionaries = SUPPORTED_LANGUAGES.map(({ code }) => getTranslations(code));
  check('traductions distinctes par langue', new Set(dictionaries.map((d) => JSON.stringify(d))).size === 5);
  check('repli sûr sur le français', JSON.stringify(getTranslations('xx' as never)) === JSON.stringify(getTranslations('fr')));

  console.log(`\n${passed} réussite(s), ${failed} échec(s).`);
  if (failed === 0) console.log('TOUT OK');
  else process.exitCode = 1;
}

main();
