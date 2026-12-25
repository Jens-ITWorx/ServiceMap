import type { FormEvent } from "react";
import { LockOpen } from "lucide-react";

import type { AlertSettings, BackupInfo, Criticality } from "../api";
import { PageHead } from "../shell/PageHead";
import { formatDate } from "../appFormat";
import { formatNumber } from "../labels";

type Props = {
  /** Writes need the admin token and it has not been entered yet. */
  locked: boolean;
  onUnlock: () => void;
  alertSettings: AlertSettings | null;
  updateAlert: <K extends keyof AlertSettings>(key: K, value: AlertSettings[K]) => void;
  alertToken: string;
  onAlertTokenChange: (token: string) => void;
  onSaveAlerts: (event: FormEvent) => void;
  onTestAlert: () => void;
  alertMessage: string | null;
  alertBusy: boolean;
  backups: BackupInfo[] | null;
  backupBusy: boolean;
  backupMessage: string | null;
  onBackupNow: () => void;
  onDownloadBackup: (name: string) => void;
  onRestore: (backup: BackupInfo) => void;
};

/** Incident notifications (ntfy) and backups. */
export function SettingsPanel({
  locked,
  onUnlock,
  alertSettings,
  updateAlert,
  alertToken,
  onAlertTokenChange,
  onSaveAlerts,
  onTestAlert,
  alertMessage,
  alertBusy,
  backups,
  backupBusy,
  backupMessage,
  onBackupNow,
  onDownloadBackup,
  onRestore,
}: Props) {
  return (
    <>
    <PageHead title="Instellingen" summary="Meldingen bij incidenten en back-ups van je gegevens." />
    <div className="settings-grid">
    <section className="panel-section settings-panel">
      <h3>Incidentmeldingen (ntfy)</h3>
      {locked ? (
        <div className="locked-note">
          <p className="muted">Meldingsinstellingen en back-ups vragen het beheerderstoken.</p>
          <button className="primary" onClick={() => onUnlock()}>
            <LockOpen size={16} aria-hidden="true" />
            Bewerken ontgrendelen
          </button>
        </div>
      ) : !alertSettings ? (
        <p className="muted">Instellingen laden…</p>
      ) : (
        <form className="settings-form" onSubmit={(event) => onSaveAlerts(event)}>
          <label className="checkbox-field">
            <input
              type="checkbox"
              checked={alertSettings.enabled}
              onChange={(event) => updateAlert("enabled", event.target.checked)}
            />
            Incidentmeldingen versturen
          </label>
          <label>
            ntfy-server
            <input
              type="url"
              value={alertSettings.ntfy_server}
              onChange={(event) => updateAlert("ntfy_server", event.target.value)}
            />
          </label>
          <label>
            Topic
            <input
              value={alertSettings.ntfy_topic}
              pattern="[A-Za-z0-9_-]+"
              placeholder="servicemap-alerts"
              onChange={(event) => updateAlert("ntfy_topic", event.target.value)}
            />
            <small>Op een publieke server is de topicnaam het geheim: kies iets dat moeilijk te raden is.</small>
          </label>
          <label>
            Toegangstoken (optioneel)
            <input
              type="password"
              autoComplete="off"
              value={alertToken}
              placeholder={alertSettings.ntfy_token_set ? "Opgeslagen — laat leeg om te behouden" : "Geen"}
              onChange={(event) => onAlertTokenChange(event.target.value)}
            />
          </label>
          <label>
            Melden vanaf ernst
            <select
              value={alertSettings.min_severity}
              onChange={(event) => updateAlert("min_severity", event.target.value as Criticality)}
            >
              <option value="low">Laag en hoger</option>
              <option value="medium">Gemiddeld en hoger</option>
              <option value="high">Hoog en hoger</option>
              <option value="critical">Alleen kritiek</option>
            </select>
          </label>
          <label>
            Wachten voor melden (seconden)
            <input
              type="number"
              min={0}
              max={3600}
              value={alertSettings.delay_seconds}
              onChange={(event) => updateAlert("delay_seconds", Number(event.target.value))}
            />
            <small>Incidenten die binnen deze tijd herstellen, blijven stil.</small>
          </label>
          <label>
            Herinneren om de (minuten, 0 = nooit)
            <input
              type="number"
              min={0}
              max={1440}
              value={alertSettings.reminder_minutes}
              onChange={(event) => updateAlert("reminder_minutes", Number(event.target.value))}
            />
          </label>
          <label className="checkbox-field">
            <input
              type="checkbox"
              checked={alertSettings.notify_resolved}
              onChange={(event) => updateAlert("notify_resolved", event.target.checked)}
            />
            Ook melden als een incident is opgelost
          </label>
          <label>
            ServiceMap-adres voor links (optioneel)
            <input
              type="url"
              value={alertSettings.public_url}
              placeholder="http://127.0.0.1:1253"
              onChange={(event) => updateAlert("public_url", event.target.value)}
            />
          </label>
          {alertSettings.delivery_error && (
            <p className="notice-inline" role="alert">De laatste melding kwam niet aan: {alertSettings.delivery_error}</p>
          )}
          {alertMessage && <p className="muted" role="status">{alertMessage}</p>}
          <div className="button-row">
            <button className="primary" type="submit" disabled={alertBusy}>Opslaan</button>
            <button type="button" className="ghost" disabled={alertBusy} onClick={() => onTestAlert()}>
              Testmelding versturen
            </button>
          </div>
        </form>
      )}
    </section>
    <section className="panel-section settings-panel">
      <h3>Back-ups</h3>
      {backups === null ? (
        <p className="muted">
          {locked ? "Ontgrendel bewerken om back-ups te beheren." : "Back-ups laden…"}
        </p>
      ) : (
        <>
          <p className="muted compact">
            Gecontroleerde kopieën in /data/backups, dagelijks geschreven en geroteerd. Bij terugzetten wordt eerst een veiligheidskopie van de huidige gegevens bewaard.
          </p>
          <div className="button-row">
            <button disabled={backupBusy} onClick={() => onBackupNow()}>
              {backupBusy ? "Bezig…" : "Nu back-uppen"}
            </button>
          </div>
          {backupMessage && <p className="muted" role="status">{backupMessage}</p>}
          <ul className="backup-list">
            {backups.map((item) => (
              <li key={item.name}>
                <span>
                  <strong>{formatDate(item.created_at)}</strong>
                  <small>
                    {item.kind === "pre-restore" ? "Voor een terugzetting" : "Back-up"} ·{" "}
                    {formatNumber(item.size_bytes / 1024 / 1024, 1)} MB
                  </small>
                </span>
                <button className="ghost compact-button" onClick={() => onDownloadBackup(item.name)}>
                  Downloaden
                </button>
                <button
                  className="danger compact-button"
                  disabled={backupBusy}
                  onClick={() => onRestore(item)}
                >
                  Terugzetten
                </button>
              </li>
            ))}
            {!backups.length && <li className="muted">Nog geen back-ups.</li>}
          </ul>
        </>
      )}
    </section>
    </div>
    </>
  );
}
