import { useMemo, useState } from 'react';
import { Check as CheckIcon, Sparkles, Wand2 } from 'lucide-react';
import type { BuildingProject, SelectableElementKind, SiteConditions } from '../../model/types';
import { checkProject, fixDoors, fixFurniture, fixRain, fixSolar, summariseChecks, type Check } from '../../engine/compliance';
import { regenerateStructure, structuralDesign } from '../../engine/structure';
import { handNewDoors } from '../../engine/compliance';
import { projectBrief } from '../workspace/projectBrief';
import { applyEdits, libraryForAI, type EditOp } from '../workspace/editOps';
import { Button, cx } from '../ui';
import { Card, fmt, Kpis, SheetPage } from './kit';

interface Note {
  title: string;
  why: string;
  severity: 'important' | 'advice';
  edits: EditOp[];
  state?: 'applied' | 'refused';
  detail?: string;
}

const STATUS = {
  pass: { label: 'Met', cls: 'bg-ok/10 text-ok' },
  review: { label: 'Review', cls: 'bg-warn/10 text-warn' },
  fail: { label: 'Not met', cls: 'bg-danger/10 text-danger' },
} as const;
const ORDER = { fail: 0, review: 1, pass: 2 };

/**
 * Standards and checks: what the design is checked against, what the engine can put right, and
 * Claude's second look. Claude's suggestions are applied only if no standard gets worse.
 */
export function StandardsSheet({ model, onCommit, onShow }: { model: BuildingProject; onCommit: (m: BuildingProject) => void; onShow?: (id: string, kind: SelectableElementKind, level: number) => void }) {
  const checks = useMemo(() => checkProject(model), [model]);
  const st = useMemo(() => structuralDesign(model), [model]);
  const s = summariseChecks(checks);
  const [show, setShow] = useState<'open' | 'all'>('open');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [review, setReview] = useState<{ summary: string; notes: Note[] } | null>(null);

  const fixable = new Set(checks.filter((c) => c.status !== 'pass' && c.fix).map((c) => c.fix!));
  const fixAll = () => {
    let next = model;
    if (fixable.has('structure')) next = regenerateStructure(structuredClone(next));
    if (fixable.has('doors') || fixable.has('structure')) next = fixDoors(next);
    if (fixable.has('furniture')) next = fixFurniture(next);
    if (fixable.has('solar')) next = fixSolar(next);
    if (fixable.has('rain')) next = fixRain(next);
    onCommit(next);
  };

  const ask = async () => {
    setBusy(true);
    setError('');
    try {
      const r = await fetch('/api/ai/review', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ brief: projectBrief(model), checks: checks.filter((c) => c.status !== 'pass'), library: libraryForAI() }),
      });
      const j = await r.json().catch(() => ({ ok: false }));
      if (!j.ok) setError(j.error === 'NO_CLAUDE_KEY' ? 'AI is not set up on this server.' : typeof j.error === 'string' && j.error.length < 160 ? j.error : 'The review could not be done. Try again.');
      else setReview({ summary: j.summary, notes: j.notes });
    } catch {
      setError('Could not reach the reviewer.');
    } finally {
      setBusy(false);
    }
  };

  /** Apply a suggestion, then let the engine judge it. */
  const apply = (i: number) => {
    const n = review!.notes[i];
    const r = applyEdits(model, n.edits);
    const next = handNewDoors(model, r.next);
    const key = (c: Check) => `${c.group}|${c.item}|${c.requirement}`;
    const was = new Set(checks.filter((c) => c.status === 'fail').map(key));
    const worse = checkProject(next).filter((c) => c.status === 'fail' && !was.has(key(c)));
    const mark = (state: Note['state'], detail: string) => setReview((v) => v && { ...v, notes: v.notes.map((x, k) => (k === i ? { ...x, state, detail } : x)) });
    if (!r.applied.length) return mark('refused', r.failed.join('; ') || 'Nothing to change');
    if (worse.length) return mark('refused', `Would break: ${worse.slice(0, 2).map((c) => `${c.item}, ${c.actual} (${c.ref})`).join('; ')}`);
    onCommit(next);
    mark('applied', r.applied.join('. '));
  };

  const rows = [...checks].filter((c) => show === 'all' || c.status !== 'pass').sort((a, b) => ORDER[a.status] - ORDER[b.status] || a.group.localeCompare(b.group));
  const kindOf = (c: Check): SelectableElementKind | null => (c.group === 'Doors' ? 'opening' : c.group === 'Rooms' || c.group === 'Light & air' ? 'room' : c.id && /^op/.test(c.id) ? 'opening' : null);

  return (
    <SheetPage
      code="G-101"
      title="Standards and checks"
      lede="Doors, stairs, rooms, wind, rain and structure are worked out and checked by rule to British Standards. Claude reviews the result."
      actions={
        <>
          <Button variant="secondary" onClick={ask} loading={busy}>
            <Sparkles className="h-4 w-4" /> Ask Claude to recheck
          </Button>
          <Button variant="primary" onClick={fixAll} disabled={!fixable.size}>
            <Wand2 className="h-4 w-4" /> {fixable.size ? 'Fix what the engine can' : 'Nothing to fix'}
          </Button>
        </>
      }
    >
      <Kpis
        items={[
          { label: 'Not met', value: String(s.fail), hint: s.fail ? 'See below' : 'All requirements met' },
          { label: 'To review', value: String(s.review) },
          { label: 'Design wind', value: `${st.climate.vb} m/s`, hint: `Zone ${st.climate.zone}, qs ${st.wind.q.toFixed(2)} kN/m²` },
          { label: 'Design rain', value: `${fmt(st.climate.rainEaves)} mm/h`, hint: `${st.bearing} kN/m² bearing` },
        ]}
      />

      {error && <p className="rounded-[10px] bg-danger/10 px-4 py-2.5 text-[13px] text-danger">{error}</p>}
      {review && (
        <Card title="Claude's review">
          <p className="text-[14px] leading-relaxed">{review.summary}</p>
          <ul className="mt-4 divide-y divide-line">
            {review.notes.map((n, i) => (
              <li key={i} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start sm:gap-4">
                <div className="min-w-0 flex-1">
                  <p className="text-[14px] font-medium">
                    {n.title}
                    {n.severity === 'important' && <span className="ml-2 rounded-full bg-warn/10 px-2 py-0.5 text-2xs font-semibold text-warn">Important</span>}
                  </p>
                  <p className="mt-1 text-[13px] leading-relaxed text-ink-2">{n.why}</p>
                  {n.detail && <p className={cx('mt-1 text-2xs', n.state === 'refused' ? 'text-danger' : 'text-ok')}>{n.state === 'refused' ? `Not applied. ${n.detail}` : n.detail}</p>}
                </div>
                {n.edits.length > 0 && n.state !== 'applied' && (
                  <Button size="sm" variant="secondary" onClick={() => apply(i)}>
                    Check and apply
                  </Button>
                )}
                {n.state === 'applied' && (
                  <span className="inline-flex items-center gap-1 text-2xs font-medium text-ok">
                    <CheckIcon className="h-3.5 w-3.5" /> Applied
                  </span>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card
        title="Checks"
        flush
        aside={
          <div className="flex gap-1">
            {(['open', 'all'] as const).map((k) => (
              <button key={k} onClick={() => setShow(k)} className={cx('h-7 rounded-full px-3 text-2xs font-medium', show === k ? 'bg-ink text-page' : 'text-ink-2 hover:text-ink')}>
                {k === 'open' ? `Open (${s.fail + s.review})` : `All (${checks.length})`}
              </button>
            ))}
          </div>
        }
      >
        {rows.length === 0 ? (
          <p className="px-5 py-6 text-[13px] text-ink-2">Every check is met.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] border-collapse text-[13px]">
              <thead>
                <tr className="border-b border-line bg-raised text-left text-ink-3">
                  {['Status', 'Item', 'Requirement', 'This design', 'Standard'].map((h) => (
                    <th key={h} className="px-4 py-2.5 font-medium">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((c, i) => {
                  const kind = c.id ? kindOf(c) : null;
                  return (
                    <tr key={i} className="border-b border-line align-top last:border-0">
                      <td className="px-4 py-2.5">
                        <span className={cx('inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-2xs font-semibold', STATUS[c.status].cls)}>{STATUS[c.status].label}</span>
                      </td>
                      <td className="px-4 py-2.5 font-medium">
                        {kind && onShow ? (
                          <button className="text-left underline decoration-line-strong underline-offset-2 hover:text-accent" onClick={() => onShow(c.id!, kind, c.level ?? 0)}>
                            {c.item}
                          </button>
                        ) : (
                          c.item
                        )}
                        <div className="text-2xs font-normal text-ink-3">{c.group}</div>
                      </td>
                      <td className="px-4 py-2.5 text-ink-2">{c.requirement}</td>
                      <td className="px-4 py-2.5">{c.actual}</td>
                      <td className="px-4 py-2.5 text-2xs text-ink-3">{c.ref}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <SiteCard model={model} onCommit={onCommit} />
    </SheetPage>
  );
}

type NumKey = Exclude<keyof SiteConditions, 'foundation'>;
const FIELDS: { key: NumKey; label: string; unit: string; min: number; max: number; step: number }[] = [
  { key: 'basicWindSpeed', label: 'Basic wind speed Vb', unit: 'm/s', min: 18, max: 60, step: 0.5 },
  { key: 'rainfallMmh', label: 'Design rainfall', unit: 'mm/h', min: 75, max: 500, step: 5 },
  { key: 'bearingKPa', label: 'Allowable bearing', unit: 'kN/m²', min: 40, max: 400, step: 5 },
  { key: 'foundationDepth', label: 'Formation depth', unit: 'm', min: 0.5, max: 3, step: 0.05 },
  { key: 'waterTable', label: 'Groundwater depth', unit: 'm', min: 0.2, max: 5, step: 0.05 },
];

/** Values from a survey or site investigation replace the ones worked out from the location. */
function SiteCard({ model, onCommit }: { model: BuildingProject; onCommit: (m: BuildingProject) => void }) {
  const d = structuralDesign(model);
  const auto: Record<string, number> = { basicWindSpeed: d.climate.vb, rainfallMmh: d.climate.rainEaves, bearingKPa: d.bearing, foundationDepth: d.depth, waterTable: d.groundwater };
  const set = (k: NumKey, v: string) => {
    const f = FIELDS.find((x) => x.key === k)!;
    const n = Number(v);
    const next: SiteConditions = { ...(model.siteConditions ?? {}) };
    if (!v.trim() || !Number.isFinite(n)) delete next[k];
    else next[k] = Math.min(f.max, Math.max(f.min, n));
    if (JSON.stringify(next) !== JSON.stringify(model.siteConditions ?? {})) onCommit({ ...model, siteConditions: next });
  };
  return (
    <Card title="Site conditions">
      <p className="text-[13px] text-ink-2">
        {d.climate.place}. {d.climate.vbSource}. Enter measured values to replace these; clear a box to go back.
      </p>
      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {FIELDS.map((f) => (
          <label key={f.key} className="block">
            <span className="text-2xs font-medium text-ink-3">{f.label}</span>
            <span className="mt-1 flex h-10 items-center rounded-[10px] border border-line bg-surface px-3 focus-within:border-accent">
              <input key={`${f.key}${model.siteConditions?.[f.key] ?? ''}`} defaultValue={model.siteConditions?.[f.key] ?? ''} placeholder={String(auto[f.key])} inputMode="decimal" onBlur={(e) => set(f.key, e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} className="w-full min-w-0 bg-transparent text-[14px] tabular-nums outline-none placeholder:text-ink-3" />
              <span className="ml-1 text-2xs text-ink-3">{f.unit}</span>
            </span>
          </label>
        ))}
      </div>
      <label className="mt-4 flex flex-wrap items-center gap-3 text-[13px]">
        <span className="text-2xs font-medium text-ink-3">Foundation</span>
        <select
          value={model.siteConditions?.foundation ?? ''}
          onChange={(e) => {
            const next: SiteConditions = { ...(model.siteConditions ?? {}) };
            if (e.target.value) next.foundation = e.target.value as 'pad' | 'raft';
            else delete next.foundation;
            onCommit({ ...model, siteConditions: next });
          }}
          className="h-10 rounded-[10px] border border-line bg-surface px-3 text-[14px] focus:border-accent focus:outline-none"
        >
          <option value="">Automatic ({d.raft && !model.siteConditions?.foundation ? 'raft' : 'raft when pads cover half the plan'})</option>
          <option value="pad">Pad footings</option>
          <option value="raft">Raft with foundation beams</option>
        </select>
      </label>
    </Card>
  );
}
