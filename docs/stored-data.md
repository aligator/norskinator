# Updates and stored data

Read this before changing anything that is saved in localStorage (state, cards, settings, session) or any exercise id.


The app is a PWA (`registerType: 'prompt'`). A new image is downloaded in the
background; `src/ui/modules/update/` shows "Oppdater" outside practice and
checks for updates hourly. Users' progress lives only in their browser's
localStorage, so every deploy must keep it readable:

- **Exercise ids are permanent.** SRS history is keyed by them
  (`p-curated-<id>`, `p-tpl-<template>-<filler>`, `p-t<tatoeba id>`,
  `a-t<tatoeba id>`, `w-t<tatoeba id>`). Never reuse or renumber an id; removed exercises are
  simply ignored.
  Authored past-tense items use `pt-<verb>-<tense>`; these explicit ids are
  permanent even if the sentence or its tags are revised.
- **Additive changes** (new optional field): give it a default in the
  `parse*` function in `src/core/storage.ts`. No version bump.
  Example: `speechRate` (read-aloud speed, a factor of the voice's normal pace,
  clamped to `SPEECH_RATE_BOUNDS`; default `0.95`) reads as the default from
  data saved before it existed. Every setting that is a number has its range
  enforced in `clampSettings`, on read and on every update.
- **Enum values are stored strings** (card phase, grade, plant stage, task
  type, session mode, species, theme, translation language). A member may be
  renamed freely; changing its value is a breaking change. Migrations work on
  raw data and keep the literal strings of their versions.
- **Breaking changes** (rename, restructure, changed meaning): bump
  `STATE_VERSION` and add a step to `MIGRATIONS` that upgrades raw data from
  the previous version. Add a test with old data. Version 2 replaced the SM-2
  card fields (`ease`, `intervalDays`) by FSRS ones (`stability`,
  `difficulty`, `learningStep`).
- A build that finds data from a *newer* version stops saving
  (`newerVersionStored`) and asks for a reload, so an old tab never overwrites
  newer data.
- localStorage keys (`norskinator.state`, `.session`, `.seenBadges`,
  `.tourDone`, `.shopTourDone`) are permanent once released: renaming one wipes every
  learner's progress unless a migration copies the old key first.
- The running session is stored separately (`norskinator.session`) and resumed
  after a reload.

## Backup files (export and import)

Innstillinger → Sikkerhetskopi writes and reads
`norskinator-backup-YYYY-MM-DD.json` (`src/core/backup.ts`):

```json
{
  "format": "norskinator-backup",
  "formatVersion": 1,
  "stateVersion": 2,
  "appVersion": "1.0.0",
  "exportedAt": "2026-01-15T10:00:00.000Z",
  "data": { "state": {}, "seenBadges": [], "tourDone": true, "shopTourDone": false }
}
```

`data.state` is the content of `norskinator.state`; the other three fields are
the keys of the same name. The running session (`norskinator.session`) is left
out: it is disposable and unversioned, and an import removes it.

Import replaces everything, or nothing if the file is rejected or a write
fails. It reads `data.state` through `parseState`, so it migrates like stored
data does. It rejects what `parseState` would silently lose: a card that does
not parse or has an unknown phase, or an unknown species (added by a newer
build). It also rejects a day in `progress` that is not `YYYY-MM-DD`.

- **Bumping `STATE_VERSION`** needs nothing extra here: the `MIGRATIONS` step
  also upgrades old files, and older builds reject the new ones. Keep every
  step, since a file can be arbitrarily old.
- **Bump `BACKUP_VERSION`** only when the envelope changes, and keep reading
  the earlier one.
- **A new localStorage key** with learner data goes into `BackupData`,
  `createBackup`, `parseBackup` (with a default for files without it) and
  `writeBackup`.
- An **additive** field has no version bump, so an older build drops it on
  import.
