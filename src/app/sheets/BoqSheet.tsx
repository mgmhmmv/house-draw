import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { ChevronDown, Download, FileSpreadsheet, FileText } from 'lucide-react';
import type { BOQRateConfig, BuildingProject } from '../../model/types';
import { calculateBOQ, type BOQLineItem } from '../../engine/boqCalculator';
import { contractBoq, contractCsv, numberedLines, rateBasis } from '../../engine/contractBoq';
import { exportBOQToCSV, exportContractBoq, exportContractBoqPdf, exportContractBoqXlsx } from '../../export/exporters';
import { Button, cx, Menu, MenuItem, toast } from '../ui';
import { BarList, Card, DataTable, fmt, Kpis, SheetPage } from './kit';

const RATE_LABELS: [keyof BOQRateConfig, string, string][] = [
  ['siteClearingPerM2', 'Site clearing', 'm²'],
  ['excavationPerM3', 'Excavation', 'm³'],
  ['pccBlindingPerM3', 'PCC blinding', 'm³'],
  ['footingConcretePerM3', 'Footing concrete', 'm³'],
  ['superConcretePerM3', 'Superstructure concrete', 'm³'],
  ['rebarPerKg', 'Reinforcement steel', 'kg'],
  ['formworkPerM2', 'Formwork', 'm²'],
  ['brickWallPerM3', 'Masonry walls', 'm³'],
  ['partitionWallPerM2', 'Partitions', 'm²'],
  ['plasterPerM2', 'Plaster', 'm²'],
  ['paintPerM2', 'Paint', 'm²'],
  ['tileFloorPerM2', 'Tiled floors', 'm²'],
  ['hardwoodFloorPerM2', 'Timber floors', 'm²'],
  ['roofStructurePerM2', 'Roof structure', 'm²'],
  ['roofCladdingPerM2', 'Roof covering', 'm²'],
  ['doorUnit', 'Doors', 'each'],
  ['windowPerM2', 'Windows', 'm²'],
  ['electricalPoint', 'Electrical points', 'each'],
  ['plumbingPoint', 'Plumbing points', 'each'],
];

function TradeBoq({ model, onCommit, tabs }: { model: BuildingProject; onCommit: (m: BuildingProject) => void; tabs: ReactNode }) {
  const r = useMemo(() => calculateBOQ(model), [model]);
  const cur = model.meta.currency || '$';
  const [showRates, setShowRates] = useState(false);
  const money = (n: number) => `${cur} ${fmt(n)}`;

  const setRate = (k: keyof BOQRateConfig, v: number) => {
    const next = structuredClone(model);
    next.rates[k] = Math.max(0, v);
    onCommit(next);
  };

  const m = r.rawMaterials;
  return (
    <SheetPage
      code="Q-101"
      title="Bill of quantities"
      lede="Measured from the model and priced with your unit rates. Every change to the design updates it."
      actions={
        <>
          {tabs}
          <ExportMenu model={model} onCsv={() => exportBOQToCSV(model, r)} />
          <Button size="sm" variant="ghost" icon={<FileText className="h-4 w-4" />} disabled title="Coming with the IslePOS connection">
            Quote in IslePOS
          </Button>
        </>
      }
    >
      <Kpis
        items={[
          { label: 'Estimated total', value: money(r.grandTotal), hint: `incl. ${r.contingencyPct}% contingency` },
          { label: 'Cost per m²', value: money(r.costPerM2) },
          { label: 'Floor area', value: `${fmt(r.grossFloorAreaM2, 1)} m²` },
          { label: 'Line items', value: String(r.items.length) },
        ]}
      />

      <div className="grid gap-5 xl:grid-cols-[1.3fr_1fr]">
        <Card title="Cost by trade">
          <BarList
            items={r.divisionTotals.map((d) => ({ label: d.division.replace(/^\d+\s*/, ''), value: d.amount, note: `${d.sharePct.toFixed(0)}%` }))}
            format={(n) => fmt(n)}
            unit={cur}
          />
        </Card>
        <Card title="Materials to order">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-2">
            {[
              ['Cement', `${fmt(m.cementBags50Kg)} bags`],
              ['Sand', `${fmt(m.riverSandM3, 1)} m³`],
              ['Aggregate', `${fmt(m.coarseAggregateM3, 1)} m³`],
              ['Blocks / bricks', fmt(m.bricksOrBlocksCount)],
              ['Rebar', `${fmt(m.rebarSteelKg)} kg`],
              ['Paint', `${fmt(m.paintLiters)} L`],
              ['Tiles', `${fmt(m.tileAreaM2, 1)} m²`],
            ].map(([k, val]) => (
              <div key={k} className="rounded-ctl bg-raised px-3 py-2.5">
                <div className="text-2xs text-ink-3">{k}</div>
                <div className="mt-0.5 text-sm font-semibold tabular-nums">{val}</div>
              </div>
            ))}
          </div>
        </Card>
      </div>

      <Card
        title="Unit rates"
        aside={
          <button onClick={() => setShowRates((s) => !s)} className="text-[13px] font-medium text-accent hover:underline">
            {showRates ? 'Hide' : 'Edit rates'}
          </button>
        }
        flush
      >
        {showRates ? (
          <div className="grid gap-x-6 gap-y-1 p-5 sm:grid-cols-2 lg:grid-cols-3">
            {RATE_LABELS.map(([k, label, unit]) => (
              <label key={k} className="flex items-center justify-between gap-3 py-1.5 text-[13px]">
                <span className="text-ink-2">{label}</span>
                <span className="flex items-center gap-1.5">
                  <input
                    type="number"
                    inputMode="decimal"
                    defaultValue={model.rates[k]}
                    onBlur={(e) => Number(e.target.value) !== model.rates[k] && setRate(k, Number(e.target.value))}
                    onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                    className="h-8 w-24 rounded-ctl border border-line bg-surface px-2 text-right tabular-nums focus:border-accent focus:outline-none focus:ring-4 focus:ring-accent/15"
                  />
                  <span className="w-9 text-2xs text-ink-3">/{unit}</span>
                </span>
              </label>
            ))}
          </div>
        ) : (
          <p className="px-5 py-3.5 text-[13px] text-ink-3">Rates are in {cur}. Edit them to match your suppliers; the total updates as you type.</p>
        )}
      </Card>

      <Card title="Itemised bill" flush>
        <DataTable<BOQLineItem>
          rows={r.items}
          rowKey={(i) => i.code}
          group={(i) => i.division}
          columns={[
            { key: 'code', label: 'Ref', width: '72px', mono: true, render: (i) => i.code },
            { key: 'desc', label: 'Description', render: (i) => i.description },
            { key: 'qty', label: 'Qty', align: 'right', render: (i) => fmt(i.quantity, i.quantity < 100 ? 2 : 0) },
            { key: 'unit', label: 'Unit', render: (i) => <span className="text-ink-3">{i.unit}</span> },
            { key: 'rate', label: 'Rate', align: 'right', render: (i) => fmt(i.unitRate, 2) },
            { key: 'total', label: `Amount (${cur})`, align: 'right', render: (i) => <span className="font-medium">{fmt(i.totalCost)}</span> },
          ]}
          footer={
            <>
              <tr className="border-t border-line">
                <td colSpan={5} className="px-4 py-2 text-right text-[13px] text-ink-2">Subtotal</td>
                <td className="px-4 py-2 text-right text-[13px] tabular-nums">{fmt(r.subtotal)}</td>
              </tr>
              <tr>
                <td colSpan={5} className="px-4 py-2 text-right text-[13px] text-ink-2">Contingency ({r.contingencyPct}%)</td>
                <td className="px-4 py-2 text-right text-[13px] tabular-nums">{fmt(r.contingencyAmount)}</td>
              </tr>
              <tr className="border-t border-line bg-raised">
                <td colSpan={5} className="px-4 py-3 text-right text-sm font-semibold">Total</td>
                <td className="px-4 py-3 text-right text-sm font-semibold tabular-nums">{money(r.grandTotal)}</td>
              </tr>
            </>
          }
        />
      </Card>
    </SheetPage>
  );
}

/** Two ways of reading the same quantities: the local contract bill, and cost by trade. */
export function BoqSheet({ model, onCommit }: { model: BuildingProject; onCommit: (m: BuildingProject) => void }) {
  const [view, setView] = useState<'contract' | 'trade'>('contract');
  const tabs = (
    <div className="flex items-center gap-1 rounded-full bg-raised p-1">
      {(['contract', 'trade'] as const).map((k) => (
        <button key={k} onClick={() => setView(k)} aria-pressed={view === k} className={cx('h-7 rounded-full px-3 text-2xs font-medium', view === k ? 'bg-ink text-page' : 'text-ink-2 hover:text-ink')}>
          {k === 'contract' ? 'Contract (MVR)' : 'By trade'}
        </button>
      ))}
    </div>
  );
  return view === 'contract' ? <ContractView model={model} onCommit={onCommit} tabs={tabs} /> : <TradeBoq model={model} onCommit={onCommit} tabs={tabs} />;
}

/** PDF (the contract bill, as issued), Excel with live formulas, and CSV under one button. */
function ExportMenu({ model, onCsv }: { model: BuildingProject; onCsv: () => Promise<unknown> }) {
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await fn();
      toast(done);
    } catch {
      toast('Could not export the BOQ');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Menu
      trigger={(t) => (
        <Button size="sm" loading={busy} icon={<Download className="h-4 w-4" />} aria-haspopup="menu" {...t}>
          Export <ChevronDown className="h-3.5 w-3.5 text-ink-3" />
        </Button>
      )}
    >
      {(close) => (
        <>
          <MenuItem
            icon={<FileText />}
            onClick={() => {
              close();
              run(() => exportContractBoqPdf(model), 'BOQ PDF exported');
            }}
          >
            PDF, contract BOQ
          </MenuItem>
          <MenuItem
            icon={<FileSpreadsheet />}
            onClick={() => {
              close();
              run(() => exportContractBoqXlsx(model), 'BOQ Excel exported');
            }}
          >
            Excel (.xlsx), contract BOQ
          </MenuItem>
          <MenuItem
            icon={<FileSpreadsheet />}
            onClick={() => {
              close();
              run(onCsv, 'BOQ CSV exported');
            }}
          >
            CSV
          </MenuItem>
        </>
      )}
    </Menu>
  );
}

const cell = 'px-3 py-2 text-right tabular-nums whitespace-nowrap';

function ContractView({ model, onCommit, tabs }: { model: BuildingProject; onCommit: (m: BuildingProject) => void; tabs: ReactNode }) {
  const b = useMemo(() => contractBoq(model), [model]);
  const [bill, setBill] = useState('2.2');
  const [showRates, setShowRates] = useState(false);
  const area = model.levels.filter((l) => !l.decorative).reduce((t, l) => t + l.rooms.reduce((a, r) => a + polyArea(r.polygon), 0), 0);
  const cur = b.bills.find((x) => x.bill === bill)!;
  const est = b.lines.filter((l) => rateBasis(model, l.key) === 'Estimate').reduce((t, l) => t + l.qty * (l.material + l.labour), 0);

  const setRate = (key: string, part: 'material' | 'labour', v: number) => {
    const r = b.rates.find((x) => x.key === key)!;
    if (!Number.isFinite(v) || v < 0 || v === r[part]) return;
    onCommit({ ...model, contractRates: { ...(model.contractRates ?? {}), [key]: { material: r.material, labour: r.labour, [part]: v } } });
  };

  return (
    <SheetPage
      code="Q-101"
      title="Bill of quantities"
      lede="Bills, floors and bar sizes as in Maldivian contracts, with material and labour priced apart. Quantities come from the model and the structural design."
      actions={
        <>
          {tabs}
          <ExportMenu model={model} onCsv={() => exportContractBoq(model, contractCsv(model, b))} />
        </>
      }
    >
      <Kpis
        items={[
          { label: 'Total with GST', value: `MVR ${fmt(b.total)}`, hint: `GST ${b.gstPct}% MVR ${fmt(b.gst)}` },
          { label: 'Material', value: `MVR ${fmt(b.material)}` },
          { label: 'Labour', value: `MVR ${fmt(b.labour)}` },
          { label: 'Per m² floor', value: `MVR ${fmt(area ? b.subtotal / area : 0)}`, hint: 'Before GST' },
        ]}
      />

      <p className="rounded-[10px] bg-warn/10 px-4 py-2.5 text-[13px] text-ink-2">
        {b.subtotal > 0 ? Math.round((est / b.subtotal) * 100) : 0}% of this total uses estimated rates, marked “Estimate”. The other rates come from a May 2026 six-storey BOQ. Check both before you quote.
      </p>

      <Card title="Summary" flush>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] border-collapse text-[13px]">
            <thead>
              <tr className="border-b border-line bg-raised text-ink-3">
                <th className="px-4 py-2.5 text-left font-medium">Bill</th>
                {b.levels.map((l) => (
                  <th key={l.id} className="px-3 py-2.5 text-right font-medium">{l.name}</th>
                ))}
                <th className="px-3 py-2.5 text-right font-medium">Total</th>
              </tr>
            </thead>
            <tbody>
              {b.bills.map((x) => (
                <tr key={x.bill} className={cx('border-b border-line/70', x.bill === bill && 'bg-raised')}>
                  <td className="px-4 py-2">
                    <button className="text-left hover:text-accent" onClick={() => setBill(x.bill)}>
                      <span className="mr-2 font-mono text-2xs text-ink-3">{x.bill}</span>
                      {x.title}
                    </button>
                  </td>
                  {b.levels.map((l) => (
                    <td key={l.id} className={cell}>{x.byLevel[l.id] ? fmt(x.byLevel[l.id]) : <span className="text-ink-3">–</span>}</td>
                  ))}
                  <td className={cx(cell, 'font-medium')}>{fmt(x.total)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              {([['Sub total', b.subtotal], [`GST ${b.gstPct}%`, b.gst], ['Total (MVR)', b.total]] as [string, number][]).map(([k, v], i) => (
                <tr key={k} className={i === 2 ? 'border-t border-line bg-raised font-semibold' : 'border-t border-line'}>
                  <td className="px-4 py-2">{k}</td>
                  <td colSpan={b.levels.length} />
                  <td className={cell}>{fmt(v, 2)}</td>
                </tr>
              ))}
            </tfoot>
          </table>
        </div>
      </Card>

      <Card
        title={`Bill ${cur.bill} ${cur.title}`}
        flush
        aside={
          <select value={bill} onChange={(e) => setBill(e.target.value)} aria-label="Bill" className="h-8 max-w-[220px] rounded-ctl border border-line bg-surface px-2 text-[13px]">
            {b.bills.map((x) => (
              <option key={x.bill} value={x.bill}>{x.bill} {x.title}</option>
            ))}
          </select>
        }
      >
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] border-collapse text-[13px]">
            <thead>
              <tr className="border-b border-line bg-raised text-ink-3">
                {['No.', 'Description', 'Unit', 'Qty', 'Material', 'Labour', 'Amount', 'Rate from'].map((h, i) => (
                  <th key={h} className={cx('px-3 py-2.5 font-medium', i > 2 && i < 7 ? 'text-right' : 'text-left')}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {b.levels.map((l) => {
                const ls = numberedLines(b, bill, l.id);
                let last = '';
                return ls.length === 0 ? null : (
                  <Fragment key={l.id}>
                    <tr className="bg-raised/60">
                      <td colSpan={6} className="px-3 pb-1.5 pt-4 text-2xs font-semibold uppercase tracking-wide text-ink-2">{l.name}</td>
                      <td className="px-3 pb-1.5 pt-4 text-right text-2xs font-semibold tabular-nums text-ink-2">{fmt(cur.byLevel[l.id] ?? 0)}</td>
                      <td />
                    </tr>
                    {ls.map((i, k) => {
                      const head = i.section && i.section !== last ? i.section : '';
                      last = i.section;
                      return (
                        <Fragment key={k}>
                          {head && (
                            <tr>
                              <td />
                              <td colSpan={7} className="px-3 pb-1 pt-2.5 font-medium">{head}</td>
                            </tr>
                          )}
                          <tr className="border-b border-line/70">
                            <td className="px-3 py-2 font-mono text-2xs text-ink-3">{i.no}</td>
                            <td className="px-3 py-2">{i.text}</td>
                            <td className="px-3 py-2 text-ink-3">{i.unit}</td>
                            <td className={cell}>{fmt(i.qty, 2)}</td>
                            <td className={cell}>{fmt(i.material, 2)}</td>
                            <td className={cell}>{fmt(i.labour, 2)}</td>
                            <td className={cx(cell, 'font-medium')}>{fmt(i.qty * (i.material + i.labour), 2)}</td>
                            <td className={cx('whitespace-nowrap px-3 py-2 text-2xs', rateBasis(model, i.key) === 'Estimate' ? 'text-warn' : 'text-ink-3')}>{rateBasis(model, i.key)}</td>
                          </tr>
                        </Fragment>
                      );
                    })}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      <Card
        title="Rates (MVR)"
        flush
        aside={
          <button onClick={() => setShowRates((s) => !s)} className="text-[13px] font-medium text-accent hover:underline">
            {showRates ? 'Hide' : 'Edit rates'}
          </button>
        }
      >
        {showRates ? (
          <div className="p-5">
            <label className="mb-4 flex items-center gap-3 text-[13px]">
              GST
              <input type="number" defaultValue={b.gstPct} onBlur={(e) => { const v = Number(e.target.value); if (Number.isFinite(v) && v >= 0 && v <= 30 && v !== b.gstPct) onCommit({ ...model, contractGst: v }); }} className="h-8 w-20 rounded-ctl border border-line bg-surface px-2 text-right tabular-nums" /> %
              {model.contractRates && Object.keys(model.contractRates).length > 0 && (
                <button className="text-accent hover:underline" onClick={() => { const next = { ...model }; delete next.contractRates; onCommit(next); }}>
                  Back to default rates
                </button>
              )}
            </label>
            <div className="grid gap-x-8 gap-y-1 lg:grid-cols-2">
              {b.rates.map((r) => (
                <div key={r.key} className="flex items-center justify-between gap-3 py-1 text-[13px]">
                  <span className="min-w-0 text-ink-2">
                    {r.label} <span className="text-2xs text-ink-3">/{r.unit}</span>
                    {rateBasis(model, r.key) === 'Estimate' && <span className="ml-1.5 text-2xs text-warn">Estimate</span>}
                  </span>
                  <span className="flex shrink-0 gap-1.5">
                    {(['material', 'labour'] as const).map((k) => (
                      <input key={`${k}${r[k]}`} type="number" aria-label={`${r.label}, ${k} rate`} title={k === 'material' ? 'Material' : 'Labour'} defaultValue={r[k]} onBlur={(e) => setRate(r.key, k, Number(e.target.value))} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} className="h-8 w-24 rounded-ctl border border-line bg-surface px-2 text-right tabular-nums focus:border-accent focus:outline-none" />
                    ))}
                  </span>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <p className="px-5 py-3.5 text-[13px] text-ink-3">Material and labour rates for every item, kept with this project.</p>
        )}
      </Card>
    </SheetPage>
  );
}
const polyArea = (p: { x: number; y: number }[]) => Math.abs(p.reduce((t, a, i) => t + a.x * p[(i + 1) % p.length].y - p[(i + 1) % p.length].x * a.y, 0)) / 2;
