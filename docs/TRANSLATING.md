# Translating iBox

iBox is written in French in the code, and shown in English by default. Every other
language is one file in `src/i18n/`, next to `en.ts`. Thank you for helping!

## How it works

- `src/i18n/en.ts` maps each French text of the interface to its English text.
- A language file has the same shape: same French keys, your text as values.
- Any key missing from your file (or left `""`) shows in English. A partial translation is
  fine: you can send it and finish it later.
- Files named like `src/i18n/<code>.ts` (`pt-BR.ts`, `ja.ts`, `de.ts`…) are found on their
  own: there is no list to edit, and the language appears in Settings › Appearance › Language.

## Add or complete a language

1. Fork `atzski/ibox`, then open `src/i18n/<code>.ts`. If it does not exist, copy
   `src/i18n/pt-BR.ts` and rename it with a BCP 47 code (`de`, `es`, `zh-CN`…).
2. Set `NAME` to the name of the language, written in that language (`"Deutsch"`).
3. Copy entries from `en.ts` into `STRINGS` and translate the values:

   ```ts
   export const STRINGS: Record<string, string> = {
     "Accueil": "Início",
     "{0} jeux": "{0} jogos",
     "Associer {0} jeu{1}…": "Associar {0} jogo{1?s}…",
   };
   ```

4. Open one pull request per language.

To get the full list of texts still in English for your language, as a ready-to-fill JSON
file (`i18n-missing-<code>.json` at the root, not committed):

```sh
I18N_MISSING=pt-BR npx vitest run src/i18n/languages.test.ts          # macOS, Linux, Git Bash
$env:I18N_MISSING="pt-BR"; npx vitest run src/i18n/languages.test.ts  # PowerShell
```

## Do not change

- **Keys** (the French text on the left). They must match the code exactly, accents,
  apostrophes (`’` or `'`), spaces and ellipsis (`…`) included. A changed key is never used.
- **Placeholders**: `{0}`, `{1}`… are replaced by numbers, names or game titles. Keep each one
  of the key in your text; you may move them (`"{1} de {0}"` → `"{0}の{1}"`).
- A placeholder stuck to a word in the key (`jeu{1}`) is a plural mark. In your text,
  `{1?s}` writes `s` only when there is more than one; write `{1?}` or leave it out if your
  language has no plural ending.
- Brand and product names: iBox, Steam, RetroArch, iClips, Music in the Box, SmartConfig.
- No emoji.

## What is translated

- Everything in the interface, the system notifications and the tray menu.
- "What's new" (release highlights, at the end of `en.ts`): optional, English otherwise.
- Update notes shown in Settings › System are in French and English only: other languages
  get the English notes.
- Game titles, descriptions and your own data are never translated.

## Test

```sh
npm install
npm test                                        # includes the checks of every language
npx vitest run src/i18n/languages.test.ts       # only the language checks
npm run dev                                     # web preview on http://localhost:1420
```

To list the texts of `en.ts` that a language still lacks (all of them, or only those added since a
commit):

```sh
node scripts/i18n-missing.mjs           # every missing text, per language
node scripts/i18n-missing.mjs ef625b9   # only texts added since that commit
```

Rule for the iBox team: every visible text added or changed goes into every language file in
the same commit (`en.ts`, `ja.ts`, `pt-BR.ts`…), so this command prints 0 for each language.

The tests fail only on a mistake that would break a text (a placeholder that is not in its
key, a value that is not a string). Missing keys are reported, never blocking.

In the web preview, pick your language in Settings › Appearance › Language (the page reloads).
During development every language is listed; in released builds a language is offered once at
least half of the texts are translated. A new install picks the Windows language when iBox
offers it, English otherwise.
