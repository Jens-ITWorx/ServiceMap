import type { Dispatch, SetStateAction } from "react";

import type { TopologyChange, TopologyDiff, TopologySnapshot } from "../api";
import { formatDate } from "../appFormat";
import { PageHead } from "../shell/PageHead";
import { changedFields } from "../auditViewModel";

const CHANGE_WORDS: Record<TopologyChange["change_type"], string> = {
  added: "toegevoegd",
  removed: "verwijderd",
  changed: "gewijzigd",
};
const ENTITY_WORDS: Record<TopologyChange["entity_type"], string> = {
  service: "Service",
  relationship: "Relatie",
};

type Props = {
  demoActive: boolean;
  snapshots: TopologySnapshot[];
  selectedSnapshotId: string | null;
  onSelectSnapshot: (snapshotId: string) => void;
  diff: TopologyDiff | null;
  limit: number;
  setLimit: Dispatch<SetStateAction<number>>;
  /** When the snapshot list was last loaded, to flag snapshots older than a day. */
  checkedAt: number;
  /** Opens a changed service (or a relationship's source) on the map. */
  onInspect: (entityId: string, after: Record<string, unknown> | null) => void;
  onOpenDiscovery: () => void;
};

export function ChangesPanel({ demoActive, snapshots, selectedSnapshotId, onSelectSnapshot, diff, limit, setLimit, checkedAt, onInspect, onOpenDiscovery }: Props) {
  const snapshotIndex = snapshots.findIndex((item) => item.id === selectedSnapshotId);
  const selectedSnapshot = snapshots[snapshotIndex] ?? snapshots[0];
  const previousSnapshot = snapshots[snapshotIndex + 1];
  const changes = diff ? [...diff.added, ...diff.changed, ...diff.removed] : [];
  return (
    <>
    <PageHead
      title="Wijzigingen"
      summary="Vergelijk twee snapshots om te zien welke services, eigenschappen en afhankelijkheden zijn gewijzigd."
    />
    <section className="panel-section change-intelligence">
      {demoActive && (
        <p className="notice-inline demo-scope-note">
          De demo toont alleen synthetische gezondheid op de kaart. Dit overzicht gaat over je echte inventaris, niet over Northstar.
        </p>
      )}
      {selectedSnapshot && (
        <label className="snapshot-picker">
          Snapshot vergelijken
          <select value={selectedSnapshot.id} onChange={(event) => onSelectSnapshot(event.target.value)}>
            {snapshots.map((item) => (
              <option key={item.id} value={item.id}>
                {formatDate(item.created_at)} · {item.service_count} services
              </option>
            ))}
          </select>
        </label>
      )}
      {selectedSnapshot && checkedAt - new Date(selectedSnapshot.created_at).getTime() > 24 * 60 * 60 * 1000 && (
        <p className="notice-inline">
          Deze snapshot is meer dan 24 uur oud. Na verwerking van een detectierun verschijnt een nieuwe snapshot. In Overzicht en Services zie je de actuele gezondheid.{" "}
          <button className="text-button" onClick={onOpenDiscovery}>Detectie openen</button>
        </p>
      )}
      {selectedSnapshot ? (
        <>
          <p className="muted compact">
            {previousSnapshot ? `Vergeleken met ${formatDate(previousSnapshot.created_at)}.` : "Er is nog geen eerdere snapshot om mee te vergelijken."}
          </p>
          <dl className="change-figures">
            <div><dt>Toegevoegd</dt><dd>{diff?.summary.added ?? 0}</dd></div>
            <div><dt>Gewijzigd</dt><dd>{diff?.summary.changed ?? 0}</dd></div>
            <div><dt>Verwijderd</dt><dd>{diff?.summary.removed ?? 0}</dd></div>
            <div><dt>Services in deze snapshot</dt><dd>{selectedSnapshot.service_count}</dd></div>
            <div><dt>Relaties in deze snapshot</dt><dd>{selectedSnapshot.relationship_count}</dd></div>
          </dl>
        </>
      ) : (
        <p className="muted compact">Na de volgende verwerking wordt een topologiesnapshot gemaakt.</p>
      )}
      {changes.length ? (
        <>
          <p className="muted compact">
            Toont {Math.min(limit, changes.length)} van {changes.length} wijzigingen. Klap een item open om de gewijzigde velden te bekijken.
          </p>
          <div className="change-list">
            {changes.slice(0, limit).map((change) => {
              const fields = changedFields(change.before, change.after);
              return (
                <details key={`${change.change_type}-${change.entity_type}-${change.entity_id}`} className="change-card">
                  <summary>
                    <strong>{change.name}</strong>
                    <small>
                      {ENTITY_WORDS[change.entity_type] ?? change.entity_type} {CHANGE_WORDS[change.change_type] ?? change.change_type} ·{" "}
                      {fields.length ? `${fields.length} ${fields.length === 1 ? "veld" : "velden"} gewijzigd` : "item toegevoegd of verwijderd"}
                    </small>
                  </summary>
                  {fields.length > 0 && (
                    <div className="change-fields">
                      {fields.map((item) => (
                        <div key={item.field}>
                          <strong>{item.field.replaceAll("_", " ")}</strong>
                          <small>{item.before} → {item.after}</small>
                        </div>
                      ))}
                    </div>
                  )}
                  {change.after && (
                    <button className="ghost" onClick={() => onInspect(change.entity_id, change.after)}>Bekijken in topologie</button>
                  )}
                </details>
              );
            })}
          </div>
          {changes.length > limit && (
            <button className="ghost show-more" onClick={() => setLimit((current) => current + 30)}>30 wijzigingen meer tonen</button>
          )}
        </>
      ) : (
        <p className="muted compact">Er is geen topologieverschil geregistreerd tussen de twee laatste snapshots.</p>
      )}
    </section>
    </>
  );
}
