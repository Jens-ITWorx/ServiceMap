import { useState } from "react";
import { Download } from "lucide-react";
import { api } from "../api";
import { PageHead } from "../shell/PageHead";

type Format = "yaml" | "json";
type Mode = "merge" | "replace";

type Props = {
  importing: boolean;
  demoActive: boolean;
  format: Format;
  onFormatChange: (format: Format) => void;
  mode: Mode;
  onModeChange: (mode: Mode) => void;
  text: string;
  onTextChange: (text: string) => void;
  onImport: () => void;
  onExport: (format: Format) => void;
  /** Puts the live configuration in the editor, to edit instead of starting blank. */
  onLoadCurrent: () => void;
};

export function ConfigPanel({ importing, demoActive, format, onFormatChange, mode, onModeChange, text, onTextChange, onImport, onExport, onLoadCurrent }: Props) {
  const [preview, setPreview] = useState<Awaited<ReturnType<typeof api.previewConfig>>>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function check() {
    setBusy(true);
    setError("");
    try { setPreview(await api.previewConfig(text, format, mode)); }
    catch (e) { setError(e instanceof Error ? e.message : "Controle mislukt"); }
    finally { setBusy(false); }
  }
  return (
    <>
    <PageHead
      title="Configuratie"
      summary="Een import controleert eerst de volledige grafiek voor hij iets opslaat. Bestaande v1-documenten blijven importeerbaar."
    />
    <section className="panel-section config-panel">
      {demoActive && (
        <p className="notice-inline demo-scope-note">
          Demo actief. Sluit de demo af voordat je een configuratie importeert of exporteert.
        </p>
      )}
      <div className="field-row">
        <label>
          Formaat
          <select disabled={busy || importing} value={format} onChange={(event) => { setPreview(undefined); onFormatChange(event.target.value as Format); }}>
            <option value="yaml">YAML</option>
            <option value="json">JSON</option>
          </select>
        </label>
        <label>
          Modus
          <select disabled={busy || importing} value={mode} onChange={(event) => { setPreview(undefined); onModeChange(event.target.value as Mode); }}>
            <option value="merge">Samenvoegen</option>
            <option value="replace">Vervangen</option>
          </select>
        </label>
      </div>
      <label className="config-label">
        Configuratie
        <textarea value={text} onChange={(event) => { setPreview(undefined); onTextChange(event.target.value); }} disabled={busy || importing} spellCheck={false} />
      </label>
      {error && <p role="alert">{error}</p>}
      {preview && <section className="preview" aria-label="Importvoorbeeld">
        {([["Nieuw",preview.created],["Bijgewerkt",preview.updated],["Verwijderd",preview.deleted]] as const).map(([label,names]) =>
          <p key={label}><strong>{label} ({names.length})</strong> {names.join(", ")}</p>)}
        <details><summary>Afhankelijkheden na import</summary>
          {Object.entries(preview.graph).map(([name,deps]) => <p key={name}>{name} → {deps.join(", ") || "geen afhankelijkheden"}</p>)}
        </details>
      </section>}
      <fieldset disabled={busy || demoActive || importing} className="button-row wrap">
        <button className={preview ? "" : "primary"} onClick={() => void check()}>{busy ? "Controleren…" : "Import controleren"}</button>
        <button className={preview ? "primary" : ""} disabled={!preview} onClick={() => {setPreview(undefined); onImport();}}>Configuratie toepassen</button>
        <span className="config-export">
          <button className="ghost" onClick={() => {setPreview(undefined); onLoadCurrent();}}>Huidige configuratie laden</button>
          <button className="ghost" aria-label="YAML exporteren" onClick={() => onExport("yaml")}><Download size={15} aria-hidden="true" /> YAML</button>
          <button className="ghost" aria-label="JSON exporteren" onClick={() => onExport("json")}><Download size={15} aria-hidden="true" /> JSON</button>
        </span>
      </fieldset>
    </section>
    </>
  );
}
