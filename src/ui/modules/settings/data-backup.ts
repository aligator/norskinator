/** Export the learner's data to a file and import it again, replacing what is here. */
import { LitElement, css, html, nothing, type TemplateResult } from 'lit';

import {
  BackupError,
  MAX_BACKUP_BYTES,
  backupFileName,
  parseBackup,
  summarize,
  type BackupData,
  type BackupSummary,
} from '../../../core/backup.ts';
import { sharedStyles } from '../../components/styles/shared.ts';
import { announce } from '../shared/announce.ts';
import { appVersion } from '../shared/app-version.ts';
import { formatFullDate, formatMoney, formatNumber, pluralDays } from '../shared/format.ts';
import { StoreController, store } from '../shared/store.ts';

const ERROR_TEXTS: Readonly<Record<BackupError, string>> = {
  [BackupError.TooLarge]: 'Filen er for stor til å være en sikkerhetskopi fra Norskinator.',
  [BackupError.Unreadable]: 'Filen kan ikke leses. Den er skadet eller ikke en sikkerhetskopi fra Norskinator.',
  [BackupError.NotABackup]: 'Dette er ikke en sikkerhetskopi fra Norskinator.',
  [BackupError.Malformed]: 'Sikkerhetskopien er skadet eller ufullstendig.',
  [BackupError.Newer]: 'Filen kommer fra en nyere versjon av Norskinator. Oppdater appen og prøv igjen.',
  [BackupError.NewerStored]: 'Dataene her kommer fra en nyere versjon av Norskinator. Last inn siden på nytt.',
  [BackupError.WriteFailed]: 'Nettleseren kunne ikke lagre dataene.',
};

const UNCHANGED = 'Ingenting er endret.';

/** How long the download may take to pick up its file before the URL is released. */
const REVOKE_DELAY_MS = 10_000;

/** A checked file that waits for the learner's confirmation. */
interface PendingImport {
  readonly data: BackupData;
  readonly exportedAt: number;
}

interface SummaryRow {
  readonly label: string;
  readonly value: (summary: BackupSummary) => string;
}

const SUMMARY_ROWS: readonly SummaryRow[] = [
  { label: 'Øvelser sådd', value: (summary) => formatNumber(summary.exercises) },
  { label: 'Svar totalt', value: (summary) => formatNumber(summary.answers) },
  { label: 'Penger', value: (summary) => formatMoney(summary.money) },
  { label: 'Rekke', value: (summary) => pluralDays(summary.streakDays) },
  { label: 'Sist øvd', value: (summary) => formatDay(summary.lastActiveDay) },
];

/** The data stored here may be hand-edited; the date formatter throws on what it cannot read. */
function formatDay(day: string | null): string {
  if (day === null) {
    return 'aldri';
  }

  const timestamp = Date.parse(`${day}T00:00:00`);

  return Number.isNaN(timestamp) ? 'ukjent' : formatFullDate(timestamp);
}

function download(fileName: string, content: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
  const link = document.createElement('a');

  link.href = url;
  link.download = fileName;
  link.click();

  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, REVOKE_DELAY_MS);
}

export class DataBackup extends LitElement {
  static override properties = {
    pending: { state: true },
    error: { state: true },
    notice: { state: true },
  };

  static override styles = [
    sharedStyles,
    css`
      :host {
        display: grid;
        gap: var(--sp-6);
      }

      section,
      .confirm {
        display: grid;
        gap: var(--sp-3);
      }

      section > p {
        font-size: var(--fs-sm);
        color: var(--fg-muted);
      }

      .confirm {
        padding: var(--sp-4);
        border: 1.5px solid var(--wrong-border);
        border-radius: var(--r-lg);
        background: var(--wrong-bg);
      }

      h3 {
        font-size: var(--fs-md);
      }

      table {
        width: 100%;
        border-collapse: collapse;
        font-size: var(--fs-sm);
      }

      th,
      td {
        padding: var(--sp-1) 0;
        text-align: right;
        vertical-align: top;
      }

      th[scope='row'] {
        padding-right: var(--sp-2);
        text-align: left;
        font-weight: 400;
      }

      thead th {
        padding-left: var(--sp-2);
      }

      td {
        padding-left: var(--sp-2);
        font-variant-numeric: tabular-nums;
      }

      .actions {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: var(--sp-3);
      }

      .actions .button {
        padding-inline: var(--sp-2);
      }

      .error {
        color: var(--wrong);
        font-weight: 600;
      }
    `,
  ];

  declare pending: PendingImport | null;
  declare error: string | null;
  declare notice: string | null;

  protected readonly storeController = new StoreController(this);

  constructor() {
    super();
    this.pending = null;
    this.error = null;
    this.notice = null;
  }

  protected override render(): TemplateResult {
    return html`
      <section aria-labelledby="export-title">
        <h2 class="eyebrow" id="export-title">Eksporter</h2>
        <p>
          Last ned fremgang, hage og innstillinger som en fil. Ta vare på den som sikkerhetskopi, eller importer den i en
          annen nettleser eller på en annen enhet.
        </p>
        <button class="button secondary block" @click=${this.#export}>Eksporter data</button>
      </section>

      <section aria-labelledby="import-title">
        <h2 class="eyebrow" id="import-title">Importer</h2>
        <p>Hent inn en sikkerhetskopi. Den erstatter alt som er lagret her.</p>
        ${this.pending === null
          ? html`<button class="button secondary block choose" @click=${this.#choose}>Importer data</button>`
          : this.#renderConfirm(this.pending)}
        <input type="file" accept=".json,application/json" hidden @change=${this.#onFile} />
        ${this.error === null ? nothing : html`<p class="error">${this.error}</p>`}
        ${this.notice === null ? nothing : html`<p>${this.notice}</p>`}
      </section>
    `;
  }

  #renderConfirm(pending: PendingImport): TemplateResult {
    const now = Date.now();
    const current = summarize(store.state, now);
    const imported = summarize(pending.data.state, now);

    return html`
      <div
        class="confirm"
        role="alertdialog"
        aria-labelledby="import-confirm-title"
        aria-describedby="import-confirm-text"
        @keydown=${this.#onConfirmKey}
      >
        <h3 id="import-confirm-title">Erstatte dataene dine?</h3>
        <p id="import-confirm-text">
          Filen ble eksportert ${formatFullDate(pending.exportedAt)}. All fremgang, hagen og innstillingene her erstattes,
          og en påbegynt økt avsluttes. Kan ikke angres.
        </p>
        <table>
          <thead>
            <tr>
              <td></td>
              <th scope="col">Nå</th>
              <th scope="col">I filen</th>
            </tr>
          </thead>
          <tbody>
            ${SUMMARY_ROWS.map(
              (row) => html`
                <tr>
                  <th scope="row">${row.label}</th>
                  <td>${row.value(current)}</td>
                  <td>${row.value(imported)}</td>
                </tr>
              `,
            )}
          </tbody>
        </table>
        <div class="actions">
          <button class="button secondary cancel" @click=${this.#cancel}>Avbryt</button>
          <button class="button danger-filled" @click=${this.#import}>Erstatt alt</button>
        </div>
      </div>
    `;
  }

  #export = (): void => {
    const backup = store.exportBackup(appVersion());

    if (backup === null) {
      this.#fail(ERROR_TEXTS[BackupError.NewerStored]);

      return;
    }

    const fileName = backupFileName(Date.now());

    download(fileName, JSON.stringify(backup));

    this.error = null;
    this.notice = null;
    announce(this, `Eksporterte ${fileName}.`);
  };

  #choose = (): void => {
    this.renderRoot.querySelector('input')?.click();
  };

  #onFile = async (event: Event): Promise<void> => {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];

    // Cleared so that choosing the same file again fires another change.
    input.value = '';

    if (file === undefined) {
      return;
    }

    this.pending = null;
    this.error = null;
    this.notice = null;

    if (file.size > MAX_BACKUP_BYTES) {
      this.#reject(BackupError.TooLarge);

      return;
    }

    let text: string;

    try {
      text = await file.text();
    } catch {
      this.#reject(BackupError.Unreadable);

      return;
    }

    const parsed = parseBackup(text);

    if (!parsed.ok) {
      this.#reject(parsed.error);

      return;
    }

    this.pending = { data: parsed.data, exportedAt: parsed.exportedAt };
    this.#focusAfterRender('.cancel');
  };

  #cancel = (): void => {
    this.pending = null;
    this.#focusAfterRender('.choose');
  };

  #onConfirmKey = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      this.#cancel();
    }
  };

  #import = (): void => {
    if (this.pending === null) {
      return;
    }

    const error = store.importBackup(this.pending.data);

    this.pending = null;
    this.#focusAfterRender('.choose');

    if (error !== null) {
      this.#reject(error);

      return;
    }

    this.notice = 'Dataene er importert.';
    announce(this, this.notice);
  };

  #reject(error: BackupError): void {
    this.#fail(`${ERROR_TEXTS[error]} ${UNCHANGED}`);
  }

  #fail(message: string): void {
    this.error = message;
    this.notice = null;
    announce(this, message);
  }

  /** The clicked button disappears on re-render; without this, focus falls to <body>. */
  #focusAfterRender(selector: string): void {
    void this.updateComplete.then(() => {
      const target = this.renderRoot.querySelector<HTMLElement>(selector);

      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
  }
}

customElements.define('data-backup', DataBackup);

declare global {
  interface HTMLElementTagNameMap {
    'data-backup': DataBackup;
  }
}
