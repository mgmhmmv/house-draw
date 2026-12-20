import type { BuildingProject, LoadItemGroup, LoadScheduleItem } from '../../model/types';
import { fmt } from './kit';

const GROUPS: LoadItemGroup[] = ['Lighting', 'Fans', 'HVAC', 'Kitchen', 'Refrigeration', 'Water Heater', 'Appliances', 'Electronics', 'Sockets', 'Pumps', 'Common'];
const SOURCES: LoadScheduleItem['source'][] = ['nameplate', 'spec sheet', 'quotation', 'typical'];

const cell = 'h-8 w-full rounded-ctl border border-transparent bg-transparent px-1.5 text-sm hover:border-line focus:border-accent focus:bg-surface focus:outline-none';
const num = `${cell} text-right tabular-nums`;

/**
 * The equipment schedule the load calculation is worked out from: one line per kind of equipment,
 * with its rating, where the rating comes from, diversity and hours of use. Edits are saved on blur.
 */
export function LoadScheduleEditor({ model, onCommit }: { model: BuildingProject; onCommit: (m: BuildingProject) => void }) {
  const sched = model.loadSchedule ?? { items: [] };
  const levels = model.levels.filter((l) => !l.decorative);

  const save = (items: LoadScheduleItem[]) => onCommit({ ...model, loadSchedule: { ...sched, items } });
  const patch = (id: string, p: Partial<LoadScheduleItem>) => {
    const cur = sched.items.find((i) => i.id === id);
    if (!cur || Object.entries(p).every(([k, v]) => (cur as unknown as Record<string, unknown>)[k] === v)) return;
    save(sched.items.map((i) => (i.id === id ? { ...i, ...p } : i)));
  };
  const add = () =>
    save([
      ...sched.items,
      {
        id: `ld_${Date.now().toString(36)}`,
        item: 'New equipment',
        group: 'Appliances',
        levelId: levels[0]?.id,
        qty: 1,
        unitWatts: 100,
        source: 'typical',
        diversity: 0.8,
        hoursPerDay: sched.openHours ?? 8,
        duty: 0.8,
      },
    ]);
  const numIn = (it: LoadScheduleItem, k: 'qty' | 'unitWatts' | 'diversity' | 'hoursPerDay' | 'duty', step: number, max?: number) => (
    <input
      key={`${it.id}${k}${it[k]}`}
      type="number"
      step={step}
      min={0}
      max={max}
      aria-label={`${it.item} ${k}`}
      defaultValue={it[k]}
      onBlur={(e) => {
        const v = Number(e.target.value);
        if (Number.isFinite(v) && v >= 0 && (max === undefined || v <= max)) patch(it.id, { [k]: v });
      }}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      className={num}
    />
  );
  const textIn = (it: LoadScheduleItem, k: 'item' | 'model' | 'zone', cls = '') => (
    <input
      key={`${it.id}${k}${it[k] ?? ''}`}
      aria-label={`${it.item} ${k}`}
      defaultValue={it[k] ?? ''}
      onBlur={(e) => patch(it.id, { [k]: e.target.value.trim() || (k === 'item' ? it.item : undefined) })}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      className={`${cell} ${cls}`}
    />
  );

  return (
    <div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[1420px] table-fixed text-sm">
          <thead>
            <tr className="border-b border-line text-left text-2xs font-medium uppercase tracking-wide text-ink-3">
              <th className="w-[250px] px-3 py-2">Equipment</th>
              <th className="w-[210px] px-1 py-2">Make / model</th>
              <th className="w-[130px] px-1 py-2">Group</th>
              <th className="w-[130px] px-1 py-2">Floor</th>
              <th className="w-[200px] px-1 py-2">Zone</th>
              <th className="w-16 px-1 py-2 text-right">Qty</th>
              <th className="w-20 px-1 py-2 text-right">W each</th>
              <th className="w-24 px-1 py-2">Rating</th>
              <th className="w-16 px-1 py-2 text-right">DF</th>
              <th className="w-16 px-1 py-2 text-right">h/day</th>
              <th className="w-16 px-1 py-2 text-right">Duty</th>
              <th className="w-20 px-2 py-2 text-right">Demand kW</th>
              <th className="w-20 px-2 py-2 text-right">kWh/day</th>
              <th className="w-8" />
            </tr>
          </thead>
          <tbody>
            {sched.items.map((it) => {
              const conn = (it.qty * it.unitWatts) / 1000;
              return (
                <tr key={it.id} className="border-b border-line/60 align-middle" title={it.note}>
                  <td className="px-2 py-1">{textIn(it, 'item', 'font-medium text-ink')}</td>
                  <td className="px-0.5 py-1">{textIn(it, 'model', 'text-ink-2')}</td>
                  <td className="px-0.5 py-1">
                    <select aria-label={`${it.item} group`} value={it.group} onChange={(e) => patch(it.id, { group: e.target.value as LoadItemGroup })} className={cell}>
                      {GROUPS.map((g) => <option key={g}>{g}</option>)}
                    </select>
                  </td>
                  <td className="px-0.5 py-1">
                    <select aria-label={`${it.item} floor`} value={it.levelId ?? ''} onChange={(e) => patch(it.id, { levelId: e.target.value || undefined })} className={cell}>
                      <option value="">—</option>
                      {levels.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                    </select>
                  </td>
                  <td className="px-0.5 py-1">{textIn(it, 'zone', 'text-ink-2')}
                  </td>
                  <td className="px-0.5 py-1">{numIn(it, 'qty', 1)}</td>
                  <td className="px-0.5 py-1">{numIn(it, 'unitWatts', 1)}</td>
                  <td className="px-0.5 py-1">
                    <select aria-label={`${it.item} rating source`} value={it.source} onChange={(e) => patch(it.id, { source: e.target.value as LoadScheduleItem['source'] })} className={`${cell} ${it.source === 'typical' ? 'text-amber-700' : ''}`}>
                      {SOURCES.map((s) => <option key={s}>{s}</option>)}
                    </select>
                  </td>
                  <td className="px-0.5 py-1">{numIn(it, 'diversity', 0.05, 1)}</td>
                  <td className="px-0.5 py-1">{numIn(it, 'hoursPerDay', 0.5, 24)}</td>
                  <td className="px-0.5 py-1">{numIn(it, 'duty', 0.05, 1)}</td>
                  <td className="px-2 py-1 text-right font-medium tabular-nums">{fmt(conn * it.diversity, 2)}</td>
                  <td className="px-2 py-1 text-right tabular-nums">{fmt(conn * it.hoursPerDay * it.duty, 1)}</td>
                  <td className="px-1 py-1 text-right">
                    <button aria-label={`Remove ${it.item}`} onClick={() => save(sched.items.filter((i) => i.id !== it.id))} className="rounded px-1.5 text-ink-3 hover:bg-page hover:text-ink">×</button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-2xs text-ink-3">
        <span>DF: share running together at peak. Duty: share of the hours drawing full power (thermostats, compressors). Ratings marked “typical” are not from this project’s equipment.</span>
        <button onClick={add} className="rounded-ctl border border-line px-3 py-1.5 text-sm font-medium text-ink hover:bg-page">Add equipment</button>
      </div>
    </div>
  );
}
