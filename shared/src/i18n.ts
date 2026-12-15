/** Languages offered across the app. Kinyarwanda is the default. */
export const LANGUAGES = ['rw', 'en', 'fr', 'sw'] as const;
export type Language = (typeof LANGUAGES)[number];
export const DEFAULT_LANGUAGE: Language = 'rw';

export const LANGUAGE_NAMES: Record<Language, string> = {
  rw: 'Ikinyarwanda',
  en: 'English',
  fr: 'Français',
  sw: 'Kiswahili',
};

export const isLanguage = (v: unknown): v is Language => typeof v === 'string' && (LANGUAGES as readonly string[]).includes(v);
