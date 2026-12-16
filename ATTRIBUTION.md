# Attribution

## Project license

The source code of this project is licensed under the
[GNU Affero General Public License v3.0 or later](./LICENSE) (`AGPL-3.0-or-later`).
The AGPL does **not** cover the third-party material below; each part
keeps its own license:

| Part | License | Where |
| --- | --- | --- |
| Tatoeba sentences and generated exercises | CC BY 2.0 FR (a few sentences CC0 1.0) | `src/decks/prepositions/tatoeba.json`, `src/decks/adjectives/tatoeba.json`, `src/decks/word-order/tatoeba.json` |
| Fonts (Literata, Atkinson Hyperlegible) | SIL OFL 1.1 | bundled via Fontsource |
| Lit | BSD-3-Clause | bundled into the app's JavaScript |
| ts-fsrs | MIT | bundled into the app's JavaScript |
| workbox-window | MIT | bundled into the app's JavaScript |

All of these are compatible with distributing the app under the AGPL: Lit
(BSD-3-Clause), ts-fsrs and workbox-window (MIT) are GPL-compatible, the fonts
ship as separate files (an aggregate under the OFL),
and the sentence data stays a separately licensed work. The notices on this
page must be kept.

## Sentences — Tatoeba

The generated exercises use Norwegian (bokmål) sentences and their German and
English translations from [Tatoeba](https://tatoeba.org), a collaborative
collection of sentences and translations. They are licensed under
[Creative Commons Attribution 2.0 France (CC BY 2.0 FR)](https://creativecommons.org/licenses/by/2.0/fr/).

Tatoeba licenses every sentence on its own, so each one is credited to its
contributor. Every generated exercise stores the Tatoeba id, the contributor's
username and, where it differs from CC BY 2.0 FR, the licence (a few sentences
are CC0 1.0) of its Norwegian sentence and of each translation shown. The ©
button on an exercise lists them and links each sentence back to
`https://tatoeba.org/sentences/show/<id>`. Sentences whose contributor account
no longer exists on Tatoeba are listed without a name.

Sentences are used as published, apart from blanking out the word an exercise
asks for; the © panel says so. Where Tatoeba has no German or English
translation, the app shows one written by AI (`overrides.json`), marked as
an AI translation in the © panel; the Norwegian sentence keeps its credit.

The authored exercises (`src/decks/prepositions/authored.json`) and their
translations were written with AI for this project and are part of it.

## Fonts

All fonts are bundled through [Fontsource](https://fontsource.org) and are
licensed under the [SIL Open Font License 1.1](https://openfontlicense.org).

- **Literata** — Copyright 2017 The Literata Project Authors
  (<https://github.com/googlefonts/literata>).
- **Atkinson Hyperlegible Next** — Copyright 2020–2024 The Atkinson
  Hyperlegible Next Project Authors
  (<https://github.com/googlefonts/atkinson-hyperlegible-next>).
- **Atkinson Hyperlegible Mono** — Copyright 2020–2024 The Atkinson
  Hyperlegible Mono Project Authors
  (<https://github.com/googlefonts/atkinson-hyperlegible-next-mono>).

Atkinson Hyperlegible was designed for the Braille Institute of America.

## Libraries

- **Lit** (`lit`, `lit-html`, `lit-element`, `@lit/reactive-element`) —
  Copyright (c) 2017 Google LLC. Licensed under the
  [BSD 3-Clause License](https://github.com/lit/lit/blob/main/LICENSE).
  Its license comments are preserved in the built JavaScript.
- **ts-fsrs** (`ts-fsrs`) — Copyright (c) 2026 Open Spaced Repetition.
  Licensed under the MIT License, reproduced below.
- **workbox-window** (`workbox-window`) — Copyright 2018 Google LLC.
  Licensed under the MIT License, reproduced below.

### MIT License (ts-fsrs, workbox-window)

Copyright (c) 2026 Open Spaced Repetition (ts-fsrs)  
Copyright 2018 Google LLC (workbox-window)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

Build tools (Vite, TypeScript, Vitest, …) are development dependencies only and
are not shipped with the app.
