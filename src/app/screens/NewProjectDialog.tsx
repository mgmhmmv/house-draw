import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, FileUp, Sparkles } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useRouter } from '../lib/router';
import { summarize, TEMPLATES } from '../lib/templates';
import { billing, islepos, type IsleCustomer } from '../lib/islepos';
import { Button, Dialog, Field, Input, Spinner, toast } from '../ui';
import { ClientPicker } from './ClientPicker';
import { addressBody, AtollIslandSelects, clientAddress } from './IsleposPages';
import { AiProjectDesigner } from './AiProjectDesigner';
import { buildFromDesign, type AiDesign } from '../lib/buildFromDesign';
import { readDrawing, type Drawing } from '../lib/drawingInput';
import { ATOLL_NAMES } from '../lib/maldivesLocations';
import { buildMeasured } from '../../import/buildMeasured';
import type { BuildingProject } from '../../model/types';


/** How the project starts: chosen first, unless a template was picked on the Templates page. */
type Mode = 'choose' | 'new' | 'drawing' | 'template';
const modeFor = (t: string): Mode => (t === 'ai' || t === 'blank' ? 'choose' : 'template');

const EMPTY_SITE = { street: '', atoll: '', island: '' };

export function NewProjectDialog({ open, onClose, initialTemplate = 'ai' }: { open: boolean; onClose: () => void; initialTemplate?: string }) {
  const { navigate } = useRouter();
  const [name, setName] = useState('');
  const [client, setClient] = useState('');
  const [customer, setCustomer] = useState<IsleCustomer | null>(null);
  const [linked, setLinked] = useState<boolean | null>(null);
  const [site, setSite] = useState(EMPTY_SITE);
  const [phone, setPhone] = useState('');
  const [template, setTemplate] = useState(initialTemplate === 'blank' ? 'ai' : initialTemplate);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [mode, setMode] = useState<Mode>(modeFor(initialTemplate));
  const [file, setFile] = useState<File | null>(null);
  const [drawing, setDrawing] = useState<Drawing | null>(null);
  const [reading, setReading] = useState('');
  // The building as drawn, built once per drawing; the name and client go on when it is created.
  const asDrawn = useMemo(
    () => (drawing?.measured?.length ? buildMeasured(drawing.measured, { title: drawing.read.project_name?.trim() || drawing.name.replace(/\.[^.]+$/, ''), client: '', location: '' }, { schedule: drawing.read.openings, roof: drawing.read.roof, site: drawing.siteSheet }) : null),
    [drawing]
  );
  const [readError, setReadError] = useState('');
  const [found, setFound] = useState('');
  const picker = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setTemplate(initialTemplate === 'blank' ? 'ai' : initialTemplate);
      setMode(modeFor(initialTemplate));
      setError('');
      islepos
        .connection()
        .then((c) => setLinked(c.connected))
        .catch(() => setLinked(false));
    }
  }, [open, initialTemplate]);

  // Picking a client fills the site from their address; the fields stay editable.
  const pick = (c: IsleCustomer | null) => {
    setCustomer(c);
    setSite(c ? clientAddress(c) : EMPTY_SITE);
    setPhone(c?.mobile ?? '');
  };
  const noAddress = (c: IsleCustomer) => Object.values(clientAddress(c)).every((v) => !v.trim());
  const location = [site.street, site.island, site.atoll].map((x) => x.trim()).filter(Boolean).join(', ');

  /** Read an uploaded drawing and fill the empty fields from its title block. */
  const upload = async (f: File) => {
    setFile(f);
    setDrawing(null);
    setReadError('');
    setReading('Uploading…');
    try {
      const d = await readDrawing(f, setReading);
      setDrawing(d);
      const r = d.read;
      if (r.project_name?.trim()) setName((v) => v || r.project_name!.trim());
      if (r.phone?.trim()) setPhone((v) => v || r.phone!.trim());
      if (r.client?.trim()) {
        setFound(r.client.trim());
        if (!customer) setClient((v) => v || r.client!.trim());
      }
      const atoll = ATOLL_NAMES.find((a) => a.toLowerCase() === (r.atoll ?? '').trim().toLowerCase()) ?? '';
      if (!site.atoll && !site.island && !site.street) {
        const at = clientAddress({ atoll, street: r.street ?? '', address: r.island ?? '' } as unknown as IsleCustomer);
        setSite({ street: (r.street ?? '').trim(), atoll: at.atoll, island: at.island });
      }
    } catch (e) {
      setReadError(e instanceof Error && e.message ? e.message : 'The drawing could not be read.');
    } finally {
      setReading('');
    }
  };

  const create = async (design?: AiDesign, built?: BuildingProject) => {
    const title = name.trim() || design?.name?.trim() || built?.meta.title.trim() || '';
    if (!title) {
      setError('Give the project a name.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const t = TEMPLATES.find((x) => x.id === template) ?? TEMPLATES[0];
      const clientName = (customer?.name ?? client).trim();
      const model = built ?? (design ? buildFromDesign(design, { title, client: clientName, clientPhone: phone.trim(), location }) : t.create());
      model.meta = { ...model.meta, title, client: clientName, clientPhone: phone.trim(), location };
      const { project } = await api.createProject({ name: title, client: clientName, location, template: built ? 'drawing' : design ? (drawing ? 'drawing' : 'ai') : t.id, summary: summarize(model), model });
      // The drawing it was redrawn from stays with the project.
      if (drawing && file && file.size <= 25 * 1024 * 1024)
        await fetch(`/api/projects/${project.id}/files?name=${encodeURIComponent(file.name)}&kind=attachment`, { method: 'POST', headers: { 'content-type': file.type || 'application/octet-stream' }, body: file })
          .then((r) => r.ok || toast('Project created, but the drawing could not be attached.'))
          .catch(() => toast('Project created, but the drawing could not be attached.'));
      // Built as drawn: each floor keeps its sheet, lying under the model as its reference.
      if (built && drawing?.measured?.length && file) {
        try {
          // PDF pages rendered as they are; CAD regions drawn from their vectors.
          let sheets: { i: number; page?: number; blob: Blob; x: number; y: number; w: number; h: number }[] = [];
          const measured = drawing.measured;
          if (drawing.kind === 'pdf') {
            const { renderSheets } = await import('../../import/pdfMeasure');
            sheets = (await renderSheets(await file.arrayBuffer(), measured)).map((sh) => ({ ...sh, i: measured.findIndex((f) => f.page === sh.page) }));
          } else if (drawing.cadVectors) {
            const { renderCadSheet } = await import('../../import/cadMeasure');
            for (const [i, f] of measured.entries()) {
              const sh = await renderCadSheet(drawing.cadVectors, f);
              if (sh) sheets.push({ ...sh, i });
            }
          }
          let placed = 0;
          for (const sh of sheets) {
            const lvl = model.levels[sh.i];
            if (!lvl) continue;
            const r = await fetch(`/api/projects/${project.id}/files?name=${encodeURIComponent(`${lvl.name} – sheet${sh.page ? ` p${sh.page}` : ''}.webp`)}&kind=trace`, { method: 'POST', headers: { 'content-type': 'image/webp' }, body: sh.blob });
            if (!r.ok) continue;
            const { file: f } = (await r.json()) as { file: { id: string } };
            lvl.reference = { src: `/api/projects/${project.id}/files/${f.id}`, x: sh.x, y: sh.y, w: sh.w, h: sh.h, page: sh.page, name: drawing.name };
            placed++;
          }
          if (placed) await api.saveModel(project.id, { model, summary: summarize(model), baseVersion: project.version, source: 'import', label: 'Drawing sheets kept as reference' });
        } catch {
          toast('Project created, but the drawing sheets could not be kept under the plans.');
        }
      }
      if (customer) {
        // Link the project so it shows on the client's page; a failure here shouldn't lose the project.
        await billing.setCustomer(project.id, customer.id).catch(() => toast('Project created, but it could not be linked to the client.'));
        // Details the client had no record of are saved back to them; existing ones are never overwritten.
        const patch: Record<string, string> = {};
        if (noAddress(customer) && location) Object.assign(patch, addressBody(customer, site));
        if (!customer.mobile?.trim() && phone.trim()) patch.mobile = phone.trim();
        if (Object.keys(patch).length) await islepos.updateCustomer(customer.id, patch).catch(() => toast('Could not save the new details to the client.'));
      }
      onClose();
      setName('');
      setClient('');
      setCustomer(null);
      setSite(EMPTY_SITE);
      setPhone('');
      setFile(null);
      setDrawing(null);
      setFound('');
      navigate(`/p/${project.id}`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not create the project.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      wide
      title="New project"
      description={
        mode === 'choose'
          ? 'How do you want to start?'
          : mode === 'drawing'
            ? 'Upload the drawing. The AI reads the plans and the client details, then redraws it as a model.'
            : mode === 'new'
              ? 'Fill in the basics, then describe the house to the AI architect.'
              : 'Start from this template. You can change everything later.'
      }
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          {mode === 'template' && (
            <Button variant="primary" loading={busy} onClick={() => create()}>
              Create project
            </Button>
          )}
        </>
      }
    >
      {mode === 'choose' ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <StartCard
            icon={<Sparkles className="h-5 w-5" />}
            title="Design a new house"
            text="Describe it in your own words. The AI architect designs it and the engineer checks the structure."
            onClick={() => {
              setTemplate('ai');
              setMode('new');
            }}
          />
          <StartCard
            icon={<FileUp className="h-5 w-5" />}
            title="From an existing drawing"
            text="Upload a PDF, DWG or DXF. The AI reads the plans and the client details and redraws it as a model."
            onClick={() => {
              setTemplate('ai');
              setMode('drawing');
            }}
          />
        </div>
      ) : (
      <>
      {mode !== 'template' && (
        <button className="mb-4 inline-flex items-center gap-1 text-[13px] text-ink-2 hover:text-ink" onClick={() => setMode('choose')}>
          <ArrowLeft className="h-3.5 w-3.5" /> Start another way
        </button>
      )}
      {mode === 'drawing' && (
        <div className="mb-6">
          <input
            ref={picker}
            type="file"
            accept=".pdf,.dwg,.dxf,application/pdf"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void upload(f);
            }}
          />
          {!drawing && !reading ? (
            <button
              onClick={() => picker.current?.click()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const f = e.dataTransfer.files?.[0];
                if (f) void upload(f);
              }}
              className="flex w-full flex-col items-center gap-2 rounded-[14px] border border-dashed border-line-strong bg-surface px-6 py-10 text-center hover:border-accent"
            >
              <FileUp className="h-6 w-6 text-accent" />
              <span className="text-[15px] font-medium text-ink">Drop the drawing here, or click to choose</span>
              <span className="text-[13px] text-ink-3">PDF up to 20 MB · DWG or DXF up to 60 MB</span>
              {readError && <span className="mt-1 text-[13px] text-danger">{readError}</span>}
            </button>
          ) : reading ? (
            <div className="flex items-center gap-3 rounded-[14px] border border-line bg-surface px-4 py-4 text-[14px] text-ink-2">
              <Spinner /> <span className="min-w-0 flex-1 truncate">{file?.name}</span> <span className="text-ink-3">{reading}</span>
            </div>
          ) : (
            drawing && (
              <div className="rounded-[14px] border border-line bg-surface p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-[14px] font-medium text-ink">{drawing.name}</p>
                    <p className="mt-1 text-[13px] leading-relaxed text-ink-2">{drawing.read.summary}</p>
                    <p className="mt-1.5 text-[13px] text-ink-3">
                      {drawing.read.floors.length ? `Plans: ${drawing.read.floors.map((f) => f.name).join(' · ')}` : 'No floor plan was named; the architect reads the whole drawing.'}
                      {drawing.read.plot ? ` · Plot ${drawing.read.plot}` : ''}
                    </p>
                  </div>
                  <button className="shrink-0 text-[13px] text-accent hover:underline" onClick={() => picker.current?.click()}>
                    Replace
                  </button>
                </div>
                {drawing.previews.length > 0 && (
                  <div className="mt-3 flex gap-2 overflow-x-auto">
                    {drawing.previews.map((p) => (
                      <figure key={p.label} className="shrink-0">
                        <img src={p.src} alt={p.label} className="h-28 rounded-[8px] border border-line bg-black object-contain" />
                        <figcaption className="mt-1 text-2xs text-ink-3">{p.label}</figcaption>
                      </figure>
                    ))}
                  </div>
                )}
              </div>
            )
          )}
        </div>
      )}
      {(mode !== 'drawing' || drawing) && (
      <>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <Field label="Project name" error={error || undefined}>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={template === 'ai' ? 'Optional: the AI suggests one' : 'e.g. Hulhumalé family house'} autoFocus onKeyDown={(e) => e.key === 'Enter' && template !== 'ai' && create()} />
          </Field>
        </div>
        <div className="sm:col-span-2">
          <Field label="Client">
            {linked ? <ClientPicker value={customer} onChange={pick} initialQuery={drawing ? found : undefined} /> : <Input value={client} onChange={(e) => setClient(e.target.value)} placeholder="Optional" />}
          </Field>
          {drawing && found && linked && !customer && <span className="mt-1.5 block text-[13px] text-ink-3">The drawing names the client as {found}. Pick them, or add them as a new client.</span>}
        </div>
        <Field label="Contact number" hint={customer && !customer.mobile?.trim() && phone.trim() ? `Will be saved to ${customer.name}.` : undefined}>
          <Input value={phone} onChange={(e) => setPhone(e.target.value)} type="tel" inputMode="tel" placeholder="+960 …" />
        </Field>
        <Field label="House / road">
          <Input value={site.street} onChange={(e) => setSite((s) => ({ ...s, street: e.target.value }))} placeholder="e.g. Blue Villa, Majeedhee Magu" />
        </Field>
        <div className="sm:col-span-2">
          <span className="mb-1.5 block text-[13px] font-medium text-ink-2">Atoll and island</span>
          <div className="grid gap-3 sm:grid-cols-2">
            <AtollIslandSelects atoll={site.atoll} island={site.island} onChange={(v) => setSite((s) => ({ ...s, ...v }))} />
          </div>
          {customer && noAddress(customer) && location && (
            <span className="mt-1.5 block text-[13px] text-ink-3">{customer.name} has no address yet; it will be saved to them.</span>
          )}
        </div>
      </div>

      {drawing?.measured?.length ? (
        <div className="mt-7 rounded-[14px] border border-line bg-surface p-4">
          <p className="text-[14px] font-medium text-ink">Build it as drawn</p>
          <p className="mt-1 text-[13px] leading-relaxed text-ink-2">Measured from the sheets' own lines and dimension figures: every wall, door, window, column and stair where the drawing puts it. The standards are then checked against it, and nothing is moved.</p>
          <ul className="mt-3 space-y-1.5 text-[13px] text-ink-2">
            {drawing.measured.map((f) => {
              const p = f.plan;
              const n = (k: string) => p.openings.filter((o) => o.kind === k).length;
              const span = (a: { at: number }[]) => (a.length > 1 ? Math.round((a[a.length - 1].at - a[0].at) * 1000) : 0);
              return (
                <li key={f.page}>
                  <span className="font-medium text-ink">{f.name}</span> · page {f.page} · {p.walls.length} walls, {n('door')} doors, {n('window')} windows, {p.rooms.length} rooms, {p.columns.length} columns · grid {span(p.grid.x)} × {span(p.grid.y)} mm
                  {p.checks
                    .filter((c) => !c.ok)
                    .map((c) => (
                      <span key={c.what} className="block text-2xs text-warn">
                        {c.what}: the drawing writes {c.drawn} mm overall, its own spans add up to {c.measured} mm.
                      </span>
                    ))}
                </li>
              );
            })}
          </ul>
          {asDrawn && (
            <div className="mt-3 text-[13px] text-ink-2">
              {(() => {
                const fails = asDrawn.standards.filter((c) => c.status === 'fail');
                const reviews = asDrawn.standards.filter((c) => c.status === 'review');
                const notes = asDrawn.report.flatMap((r) => r.notes);
                return (
                  <>
                    <p>
                      Standards on the building as drawn: <span className={fails.length ? 'text-warn' : ''}>{fails.length} not met</span>, {reviews.length} to review. They are listed under Standards & checks in the project.
                    </p>
                    {notes.length > 0 && (
                      <ul className="mt-1.5 list-disc space-y-0.5 pl-5 text-2xs text-ink-3">
                        {notes.slice(0, 6).map((n) => (
                          <li key={n}>{n}</li>
                        ))}
                        {notes.length > 6 && <li>and {notes.length - 6} more.</li>}
                      </ul>
                    )}
                  </>
                );
              })()}
            </div>
          )}
          <p className="mt-2 text-2xs text-ink-3">
            {drawing.read.openings?.length ? `Door and window sizes from the drawing's schedule (${drawing.read.openings.length} types).` : 'No door and window schedule was found: openings take the sizes measured on the plan.'}
            {drawing.read.floors.some((f) => f.level_m != null) ? ` Floor levels as written: ${drawing.read.floors.filter((f) => f.level_m != null).map((f) => `+${f.level_m!.toFixed(2)}`).join(', ')}.` : ''}
          </p>
          <div className="mt-4 flex justify-end">
            <Button
              variant="primary"
              loading={busy}
              onClick={() => {
                if (asDrawn) void create(undefined, structuredClone(asDrawn.project));
              }}
            >
              <FileUp className="h-4 w-4" /> Create it as drawn
            </Button>
          </div>
        </div>
      ) : null}
      {mode !== 'template' ? (
        <div className="mt-7">
          <p className="mb-3 flex items-center gap-1.5 text-[13px] font-medium text-ink-2">
            <Sparkles className="h-4 w-4 text-accent" /> {drawing?.measured?.length ? 'Or have the AI redraw it with changes' : drawing ? 'Redraw it' : 'Describe the house'}
          </p>
          <AiProjectDesigner
            key={drawing?.name ?? 'new'}
            known={{ 'Project name': name, Client: customer?.name ?? client, Location: location, ...(drawing?.read.plot ? { Plot: drawing.read.plot } : {}) }}
            onBuild={(d) => void create(d)}
            building={busy}
            drawing={drawing?.payload}
          />
        </div>
      ) : (
        <p className="mt-7 text-[13px] text-ink-2">
          Template: <span className="font-medium text-ink">{TEMPLATES.find((t) => t.id === template)?.name ?? template}</span>{' '}
          <button
            className="text-accent hover:underline"
            onClick={() => {
              setTemplate('ai');
              setMode('choose');
            }}
          >
            Start another way
          </button>
        </p>
      )}
      </>
      )}
      </>
      )}
    </Dialog>
  );
}

function StartCard({ icon, title, text, onClick }: { icon: React.ReactNode; title: string; text: string; onClick: () => void }) {
  return (
    <button onClick={onClick} className="group flex flex-col items-start gap-3 rounded-[16px] border border-line bg-surface p-5 text-left transition-colors hover:border-accent hover:bg-raised">
      <span className="flex h-10 w-10 items-center justify-center rounded-[12px] bg-accent/10 text-accent">{icon}</span>
      <span className="text-[16px] font-semibold tracking-tight text-ink">{title}</span>
      <span className="text-[13px] leading-relaxed text-ink-2">{text}</span>
    </button>
  );
}
