import { finishProject } from '../../engine/compliance';
import { useEffect, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useRouter } from '../lib/router';
import { summarize, TEMPLATES } from '../lib/templates';
import { billing, islepos, type IsleCustomer } from '../lib/islepos';
import { Button, Dialog, Field, Input, toast } from '../ui';
import { ClientPicker } from './ClientPicker';
import { addressBody, AtollIslandSelects, clientAddress } from './IsleposPages';
import { AiProjectDesigner } from './AiProjectDesigner';
import { buildFromDesign, type AiDesign } from '../lib/buildFromDesign';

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

  useEffect(() => {
    if (open) {
      setTemplate(initialTemplate === 'blank' ? 'ai' : initialTemplate);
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

  const create = async (design?: AiDesign) => {
    const title = name.trim() || design?.name?.trim() || '';
    if (!title) {
      setError('Give the project a name.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const t = TEMPLATES.find((x) => x.id === template) ?? TEMPLATES[0];
      const clientName = (customer?.name ?? client).trim();
      const model = design ? buildFromDesign(design, { title, client: clientName, clientPhone: phone.trim(), location }) : finishProject({ ...t.create(), meta: { ...t.create().meta, location } }, false);
      model.meta = { ...model.meta, title, client: clientName, clientPhone: phone.trim(), location };
      const { project } = await api.createProject({ name: title, client: clientName, location, template: design ? 'ai' : t.id, summary: summarize(model), model });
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
      description={template === 'ai' ? 'Fill in the basics, then describe the house to the AI architect.' : 'Start from this template. You can change everything later.'}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          {template !== 'ai' && (
            <Button variant="primary" loading={busy} onClick={() => create()}>
              Create project
            </Button>
          )}
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <Field label="Project name" error={error || undefined}>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={template === 'ai' ? 'Optional: the AI suggests one' : 'e.g. Hulhumalé family house'} autoFocus onKeyDown={(e) => e.key === 'Enter' && template !== 'ai' && create()} />
          </Field>
        </div>
        <div className="sm:col-span-2">
          <Field label="Client">
            {linked ? <ClientPicker value={customer} onChange={pick} /> : <Input value={client} onChange={(e) => setClient(e.target.value)} placeholder="Optional" />}
          </Field>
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

      {template === 'ai' ? (
        <div className="mt-7">
          <p className="mb-3 flex items-center gap-1.5 text-[13px] font-medium text-ink-2">
            <Sparkles className="h-4 w-4 text-accent" /> Describe the house
          </p>
          <AiProjectDesigner
            known={{ 'Project name': name, Client: customer?.name ?? client, Location: location }}
            onBuild={(d) => void create(d)}
            building={busy}
          />
        </div>
      ) : (
        <p className="mt-7 text-[13px] text-ink-2">
          Template: <span className="font-medium text-ink">{TEMPLATES.find((t) => t.id === template)?.name ?? template}</span>{' '}
          <button className="text-accent hover:underline" onClick={() => setTemplate('ai')}>
            Describe it to AI instead
          </button>
        </p>
      )}
    </Dialog>
  );
}
