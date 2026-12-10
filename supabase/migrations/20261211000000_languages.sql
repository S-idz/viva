-- Vivas in all 11 supported languages (server/i18n.js LANGUAGES), not only English and Hindi.
alter table public.vivas drop constraint vivas_lang_check;
alter table public.vivas add constraint vivas_lang_check
  check (lang in ('en', 'hi', 'bn', 'mr', 'te', 'ta', 'gu', 'kn', 'ml', 'or', 'pa'));
