/// <reference path="../.astro/types.d.ts" />

declare namespace App {
  interface Locals {
    storefrontLanguage?: import('./lib/i18n').LanguageCode;
    storefrontUrl?: string;
    blogAlternates?: { language: string; href: string }[];
    footerCategories?: Promise<{ slug: string; name: string }[]>;
  }
}
