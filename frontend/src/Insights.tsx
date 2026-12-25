import { useState, useEffect, type CSSProperties } from "react";
import type { IncidentRecord, ServiceSnapshot, ProbeResult, EventRecord } from "./api";
import { formatDate, historySummary, statusLabel } from "./appFormat";
import { StatusIcon } from "./components/StatusIcon";
import { criticalityText, formatMoment, formatNumber } from "./labels";
import "./insights.css";

type Open = { open: (id: string) => void };

export function ProbeStrip({items}: {items: ProbeResult[]}) {
  const [picked, pick] = useState<string>();
  const point = items.find(i => i.id === picked) ?? items[0];
  const label = (item: ProbeResult) => [formatDate(item.checked_at), statusLabel(item.status),
    item.latency_ms == null ? "" : item.latency_ms + " ms", item.detail].filter(Boolean).join(" · ");
  return <section aria-label={historySummary(items)}>
    <div className="history-strip" role="group" aria-label="Controles van oud naar nieuw">
      {[...items].reverse().map(item => <button key={item.id} type="button"
        className={`history-dot status-${item.status}`} aria-label={label(item)}
        aria-current={point.id === item.id} title={label(item)}
        onFocus={() => pick(item.id)} onPointerEnter={() => pick(item.id)} onClick={() => pick(item.id)} />)}
    </div>
    <small className="probe-reading">{label(point)}</small>
  </section>;
}

/**
 * The affected services in the order the failure travelled: each one directly
 * under the dependency it was reached through, however the API listed them.
 */
export function impactOrder(rootId: string, ids: string[], services: Map<string, ServiceSnapshot>) {
  const affected = new Set(ids);
  const parentsOf = (id: string) => services.get(id)?.service.depends_on.filter(parent => affected.has(parent)) ?? [];
  const rows: {id: string; depth: number; parents: string[]}[] = [];
  const seen = new Set<string>();
  const visit = (id: string, depth: number) => {
    if (seen.has(id)) return;
    seen.add(id);
    rows.push({id, depth, parents: id === rootId ? [] : parentsOf(id)});
    for (const child of ids) if (parentsOf(child).includes(id)) visit(child, depth + 1);
  };
  visit(rootId, 0);
  // A service without a known path still belongs in the list.
  for (const id of ids) visit(id, 1);
  return rows;
}

export function IncidentFacts({record, events, open, services}: Open & {record: IncidentRecord; events: EventRecord[]; services: Map<string, ServiceSnapshot>}) {
  const [now, tick] = useState(Date.now);
  useEffect(() => {
    if (record.resolved_at) return;
    const timer = setInterval(() => tick(Date.now()), 30000);
    return () => clearInterval(timer);
  }, [record.resolved_at]);
  const start = Date.parse(record.started_at);
  const minutes = Math.max(0, Math.floor(((record.resolved_at ? Date.parse(record.resolved_at) : now) - start) / 60000));
  const affected = new Set([record.root_service_id, ...record.affected_service_ids]);
  const changes = events.filter(e => (e.event_type.startsWith("topology.") || e.event_type.startsWith("service.")) &&
    Date.parse(e.created_at) <= start && start - Date.parse(e.created_at) <= 3600000);
  const tree = impactOrder(record.root_service_id, [...affected], services);
  return <section className="facts">
    <dl className="incident-figures">
      <div><dt>Duur</dt><dd>{Math.floor(minutes / 60)} u {minutes % 60} min</dd></div>
      <div><dt>Gestart</dt><dd title={formatDate(record.started_at)}>{formatMoment(record.started_at)}</dd></div>
      <div><dt>Geraakt</dt><dd>{record.affected_service_ids.length} {record.affected_service_ids.length === 1 ? "service" : "services"}</dd></div>
      <div><dt>Ernst</dt><dd>{criticalityText(record.severity)}</dd></div>
    </dl>
    <p className="incident-next">{record.resolved_at ? "Afgesloten op " + formatDate(record.resolved_at) :
      services.get(record.root_service_id)?.effective_status === "recovering" ? "Herstellend · volg de volgende controles." :
      record.acknowledged_at ? "Bevestigd · controleer de oorzaak en volg het herstel." : "Controleer eerst de hoofdoorzaak en bevestig het incident."}</p>
    <h4>Impact</h4>
    <div className="impact-tree">
      {tree.map(({id, depth, parents}, i) => {
        const item = services.get(id);
        return <button key={id} disabled={!item} onClick={() => open(id)} style={{"--depth": Math.min(depth, 5)} as CSSProperties}>
          {item && <StatusIcon status={item.effective_status ?? "unknown"} size={16} />}
          <span className="impact-name">{item?.service.name ?? (i ? record.affected_service_names[record.affected_service_ids.indexOf(id)] : record.root_service_name)}</span>
          <small>{!i ? "Hoofdoorzaak" : parents.includes(record.root_service_id) ? "Direct geraakt" : parents.length ? "Indirect geraakt" : "Geraakt"}</small>
          {parents.length > 1 && <small className="impact-via">via {parents.map(parent => services.get(parent)?.service.name ?? parent).join(", ")}</small>}
        </button>;
      })}
    </div>
    <details><summary>Wijzigingen in het uur voor de storing ({changes.length})</summary>
      <small>Op basis van de laatste 30 gebeurtenissen. De relaties hierboven zijn de huidige relaties.</small>
      {changes.map(e => <p key={e.id}>{formatDate(e.created_at)} · {e.message}</p>)}
    </details>
  </section>;
}

export function Operations({services, records, events, open}: Open & {events: EventRecord[]; services: ServiceSnapshot[]; records: IncidentRecord[]}) {
  const measured = services.flatMap(item => item.availability_24h?.uptime_percent == null ? [] : [{service: item.service, uptime: item.availability_24h.uptime_percent}]);
  const lowest = measured.filter(item => item.uptime < 100).sort((a,b) => a.uptime - b.uptime).slice(0, 3);
  const counts = new Map<string,number>();
  for (const r of records) counts.set(r.root_service_id, (counts.get(r.root_service_id) ?? 0)+1);
  const ranked = services.filter(x => counts.has(x.service.id)).sort((a,b) => counts.get(b.service.id)! - counts.get(a.service.id)!);
  const restored = records.filter(r=>r.resolved_at).sort((a,b)=>Date.parse(b.resolved_at!) - Date.parse(a.resolved_at!))[0];
  return <section className="panel-section operations">
    <h3>Beschikbaarheid in 24 uur</h3>
    {measured.length
      ? <p className="figure"><strong>{formatNumber(measured.reduce((sum,item)=>sum+item.uptime,0)/measured.length, 2)}%</strong> gemiddeld over {measured.length} services</p>
      : <p className="muted compact">Nog geen metingen. Beschikbaarheid verschijnt na de eerste actieve controles.</p>}
    {!!lowest.length && <>
      <h4>Laagste beschikbaarheid</h4>
      <ul className="ranking">{lowest.map(({service, uptime}) => <li key={service.id}>
        <button onClick={()=>open(service.id)}><span>{service.name}</span><strong>{formatNumber(uptime, 1)}%</strong></button>
      </li>)}</ul>
    </>}
    {events.some(e=>e.to_status) && <>
      <h4>Recente statuswijzigingen</h4>
      <div className="trend">{events.filter(e=>e.to_status).reverse().map(e=>
        <span key={e.id} className={`status-${e.to_status}`} title={formatDate(e.created_at)+" · "+e.message} aria-label={e.message} role="img" />
      )}</div>
    </>}
    {!!ranked.length && <>
      <h4>Meeste incidenten</h4>
      <ul className="ranking">{ranked.slice(0,3).map(({service})=><li key={service.id}>
        <button onClick={()=>open(service.id)}><span>{service.name}</span><strong>{counts.get(service.id)}</strong></button>
      </li>)}</ul>
    </>}
    {restored && <p className="muted compact">Laatst opgelost: {restored.root_service_name}, {formatMoment(restored.resolved_at!)}</p>}
  </section>;
}
