import { useState } from 'react';
import { ArrowUp, HardHat, PenTool, Sparkles } from 'lucide-react';
import { Button, cx, Spinner } from '../ui';
import { buildFromDesign, type AiDesign } from '../lib/buildFromDesign';
import { engineerFacts } from '../lib/engineerFacts';
import { ROOM_TINT } from '../drawing/style';
import type { DrawingPayload } from '../lib/drawingInput';

interface Question {
  id: string;
  question: string;
  options: string[];
}
type Turn = { role: 'user' | 'assistant'; text: string };
interface ReviewItem {
  topic: string;
  severity: 'must' | 'should';
  finding: string;
  request: string;
}
interface Review {
  verdict: 'approve' | 'revise';
  summary: string;
  items: ReviewItem[];
}
/** One message in the architect–engineer exchange. */
type Post = { who: 'engineer'; round: number; review: Review } | { who: 'architect'; round: number; text: string; answers: { topic: string; response: string; accepted: boolean }[] };

/** Rounds of engineer review; the architect revises after each one that is not approved. */
const ROUNDS = 3;

/**
 * New project from a description: the AI architect reasons about the brief, asks for what it
 * cannot design without (plot, floors, bedrooms), then proposes a layout to build or refine.
 */
export function AiProjectDesigner({ known, onBuild, building, drawing }: { known: Record<string, string>; onBuild: (d: AiDesign) => void; building: boolean; drawing?: DrawingPayload }) {
  const [brief, setBrief] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [ask, setAsk] = useState<{ reasoning: string; known?: string[]; questions: Question[] } | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [design, setDesign] = useState<AiDesign | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [checks, setChecks] = useState<Check[]>([]);
  const [change, setChange] = useState('');

  const [thread, setThread] = useState<Post[]>([]);
  const [phase, setPhase] = useState('');

  const architect = async (next: Turn[]) => {
    const r = await fetch('/api/ai/project', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ known, turns: next, drawing }) });
    const j = await r.json().catch(() => ({ ok: false, error: 'The architect did not reply.' }));
    if (!j.ok) throw new Error(j.error === 'NO_CLAUDE_KEY' ? 'AI is not set up on this server.' : typeof j.error === 'string' && j.error.length < 200 ? j.error : 'The architect could not answer. Try again.');
    return j;
  };

  /**
   * The engineer reviews the frame the engine designs for the layout; the architect revises until
   * the engineer approves or the rounds run out. Each step is shown as it happens.
   */
  const review = async (first: { design: AiDesign; warnings: string[]; checks: Check[] }, history: Turn[]) => {
    let cur = first;
    let turnsNow = history;
    const posts: Post[] = [];
    const brief = history.filter((t) => t.role === 'user').map((t) => t.text).join('\n\n');
    const log: string[] = [];
    for (let round = 1; round <= ROUNDS; round++) {
      setPhase(`Engineer reviewing the frame (round ${round})…`);
      let facts = '';
      try {
        facts = engineerFacts(buildFromDesign(cur.design, { title: known['Project name'] || cur.design.name, client: known.Client ?? '', location: known.Location ?? '' }));
      } catch (e) {
        facts = `The engine could not build this layout: ${e instanceof Error ? e.message : 'unknown error'}.`;
      }
      const r = await fetch('/api/ai/engineer', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ design: cur.design, facts, brief, history: log.join('\n\n'), round, existing: !!drawing }) });
      const j = await r.json().catch(() => ({ ok: false }));
      if (!j.ok) {
        setError('The engineer could not review this design; you can still build it.');
        break;
      }
      const rv = j.review as Review;
      rv.items = rv.items ?? [];
      posts.push({ who: 'engineer', round, review: rv });
      setThread([...posts]);
      log.push(`Engineer, round ${round} (${rv.verdict}): ${rv.summary}\n${rv.items.map((i) => `- [${i.severity.toUpperCase()}] ${i.topic}: ${i.finding} → ${i.request}`).join('\n')}`);
      if (rv.verdict === 'approve' || !rv.items.length || round === ROUNDS) break;
      setPhase(`Architect revising for the engineer (round ${round})…`);
      const ask: Turn = { role: 'user', text: `STRUCTURAL ENGINEER'S REVIEW, round ${round}:\n${rv.summary}\n${rv.items.map((i) => `- [${i.severity.toUpperCase()}] ${i.topic}: ${i.finding} Request: ${i.request}`).join('\n')}\n\n${drawing ? 'This is the client\'s existing design: keep the plan exactly as drawn and answer each item with the structural solution, changing the layout only where the engineer says no structural answer exists.' : 'Revise the design for the engineer'} and answer every item in planning.engineer.` };
      const next = [...turnsNow, ask];
      const a = await architect(next);
      if (a.kind !== 'design') break;
      cur = { design: a.design, warnings: a.warnings ?? [], checks: a.checks ?? [] };
      turnsNow = [...next, { role: 'assistant', text: `Proposed design (JSON):\n${JSON.stringify(a.design)}` }];
      const answers = a.design.planning?.engineer ?? [];
      posts.push({ who: 'architect', round, text: a.design.summary, answers });
      log.push(`Architect, round ${round}: ${answers.map((x: { topic: string; response: string }) => `${x.topic}: ${x.response}`).join('; ')}`);
      setThread([...posts]);
      setDesign(cur.design);
      setWarnings(cur.warnings);
      setChecks(cur.checks);
      setTurns(turnsNow);
    }
    setPhase('');
  };

  const send = async (next: Turn[]) => {
    setBusy(true);
    setError('');
    try {
      const j = await architect(next);
      if (j.kind === 'questions') {
        setAsk({ reasoning: j.reasoning ?? '', known: j.known, questions: j.questions ?? [] });
        setAnswers({});
        setDesign(null);
        setThread([]);
        setTurns([...next, { role: 'assistant', text: `${j.reasoning ?? ''}\nQuestions:\n${(j.questions ?? []).map((q: Question) => `- ${q.question}`).join('\n')}` }]);
      } else {
        const withDesign: Turn[] = [...next, { role: 'assistant', text: `Proposed design (JSON):\n${JSON.stringify(j.design)}` }];
        setAsk(null);
        setDesign(j.design);
        setWarnings(j.warnings ?? []);
        setChecks(j.checks ?? []);
        setChange('');
        setThread([]);
        setTurns(withDesign);
        await review({ design: j.design, warnings: j.warnings ?? [], checks: j.checks ?? [] }, withDesign);
      }
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : 'Could not reach the architect. Check the connection and try again.');
    } finally {
      setBusy(false);
      setPhase('');
    }
  };

  const start = () => {
    if (drawing) return send([{ role: 'user', text: brief.trim() ? `Redraw the attached drawing as this project, with these changes: ${brief.trim()}` : 'Redraw the attached drawing as this project.' }]);
    if (brief.trim()) void send([{ role: 'user', text: brief.trim() }]);
  };
  const answer = () => {
    if (!ask) return;
    const text = ask.questions.map((q) => `${q.question}\n→ ${answers[q.id]?.trim() || 'You decide.'}`).join('\n\n');
    void send([...turns, { role: 'user', text }]);
  };
  const refine = () => change.trim() && send([...turns, { role: 'user', text: `Change the design: ${change.trim()}` }]);

  if (!turns.length)
    return (
      <div className="space-y-3">
        <textarea
          value={brief}
          onChange={(e) => setBrief(e.target.value)}
          rows={4}
          autoFocus
          placeholder={drawing ? 'Anything to change from the drawing? (optional) e.g. "Add a bedroom on the first floor."' : "Describe the house: who it's for, plot size, floors, bedrooms, must-haves… e.g. 'Two-storey, 4 bedrooms each with a bath, 12 × 18 m plot in Hulhumalé, prayer room and a big kitchen.'"}
          className="w-full resize-none rounded-[12px] border border-line bg-surface px-3.5 py-3 text-[15px] leading-relaxed outline-none placeholder:text-ink-3 focus:border-accent"
          onKeyDown={(e) => e.key === 'Enter' && (e.metaKey || e.ctrlKey) && start()}
        />
        {error && <p className="text-[13px] text-danger">{error}</p>}
        <div className="flex items-center justify-between gap-3">
          <p className="text-2xs text-ink-3">{drawing ? 'The architect redraws the plans as a model; the engineer then checks the structure.' : 'The architect asks if it needs the plot size, floors or bedrooms, then designs.'}</p>
          <Button variant="primary" loading={busy} onClick={start} disabled={!drawing && !brief.trim()}>
            <Sparkles className="h-4 w-4" /> {drawing ? 'Draw it' : 'Design it'}
          </Button>
        </div>
        {busy && <Working />}
      </div>
    );

  return (
    <div className="space-y-4">
      <div className="rounded-[12px] bg-sunken px-3.5 py-2.5 text-[13px] text-ink-2">
        <span className="font-medium text-ink">Brief:</span> {turns[0].text}
      </div>

      {ask && !busy && (
        <div className="space-y-4 animate-fade-up">
          <Reasoning text={ask.reasoning} />
          {ask.questions.map((q) => (
            <div key={q.id}>
              <p className="mb-2 text-[14px] font-medium">{q.question}</p>
              <div className="flex flex-wrap gap-1.5">
                {q.options.map((o) => (
                  <button
                    key={o}
                    onClick={() => setAnswers((a) => ({ ...a, [q.id]: o }))}
                    className={cx('h-8 rounded-full border px-3 text-[13px] font-medium transition-colors', answers[q.id] === o ? 'border-ink bg-ink text-page' : 'border-line text-ink-2 hover:border-line-strong')}
                  >
                    {o}
                  </button>
                ))}
              </div>
              <input
                value={q.options.includes(answers[q.id] ?? '') ? '' : answers[q.id] ?? ''}
                onChange={(e) => setAnswers((a) => ({ ...a, [q.id]: e.target.value }))}
                placeholder="Or type your own answer"
                className="mt-2 h-9 w-full rounded-[10px] border border-line bg-surface px-3 text-[14px] outline-none placeholder:text-ink-3 focus:border-accent"
              />
            </div>
          ))}
          <div className="flex justify-end">
            <Button variant="primary" onClick={answer}>
              <ArrowUp className="h-4 w-4" /> Send answers
            </Button>
          </div>
        </div>
      )}

      {design && (
        <div className="space-y-4 animate-fade-up">
          <Reasoning text={design.reasoning} />
          <TeamThread posts={thread} />
          <Planning design={design} checks={checks} />
          <div>
            <p className="text-[15px] font-semibold">{design.name}</p>
            <p className="mt-1 text-[13px] leading-relaxed text-ink-2">{design.summary}</p>
            <p className="mt-1 text-2xs text-ink-3">
              Plot {design.plot.width} × {design.plot.depth} m · {design.floors.length} floor{design.floors.length > 1 ? 's' : ''} · {design.floors.reduce((s, f) => s + f.rooms.filter((r) => r.category === 'bedroom').length, 0)} bedrooms · {design.roof.type} roof
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {design.floors.map((f) => (
              <FloorPreview key={f.name} name={f.name} rooms={f.rooms} />
            ))}
          </div>
          {!!design.assumptions?.length && (
            <ul className="list-disc space-y-0.5 pl-5 text-[13px] text-ink-2">
              {design.assumptions.map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ul>
          )}
          {!!warnings.length && <p className="rounded-[10px] bg-warn/10 px-3 py-2 text-[13px] text-warn">Some checks did not pass ({warnings.length}); you can still build it and adjust, or ask for a change.</p>}
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              value={change}
              onChange={(e) => setChange(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && refine()}
              placeholder="Change something… e.g. 'make the kitchen bigger'"
              className="h-10 min-w-0 flex-1 rounded-[10px] border border-line bg-surface px-3 text-[14px] outline-none placeholder:text-ink-3 focus:border-accent"
            />
            <div className="flex gap-2">
              <Button variant="secondary" onClick={refine} disabled={!change.trim() || busy}>
                Change
              </Button>
              <Button variant="primary" loading={building} disabled={busy} onClick={() => onBuild(design)}>
                Build project
              </Button>
            </div>
          </div>
        </div>
      )}

      {busy && <Working design={!!ask || !!design || turns.length > 1} phase={phase} />}
      {error && <p className="text-[13px] text-danger">{error}</p>}
    </div>
  );
}

function Working({ design, phase }: { design?: boolean; phase?: string }) {
  return (
    <div className="flex items-center gap-2.5 text-[13px] text-ink-2">
      <Spinner className="h-4 w-4" />
      {phase || (design ? 'Designing the layout… this can take a minute.' : 'Reading the brief…')}
    </div>
  );
}

interface Check {
  rule: string;
  value: string;
  ok: boolean | null;
}

function Reasoning({ text }: { text: string }) {
  if (!text) return null;
  return (
    <div className="rounded-[12px] border border-line bg-raised px-3.5 py-3">
      <p className="mb-1.5 flex items-center gap-1.5 text-2xs font-medium uppercase tracking-wide text-ink-3">
        <Sparkles className="h-3 w-3" /> Planning note
      </p>
      <div className="space-y-2 text-[13px] leading-relaxed text-ink-2">
        {text
          .split(/\n+/)
          .filter((p) => p.trim())
          .map((p, i) => (
            <p key={i}>{p}</p>
          ))}
      </div>
    </div>
  );
}

/** The architect and the engineer working the design through, round by round. */
function TeamThread({ posts }: { posts: Post[] }) {
  if (!posts.length) return null;
  const last = posts[posts.length - 1];
  const settled = last.who === 'engineer' && last.review.verdict === 'approve';
  return (
    <div className="rounded-[12px] border border-line px-3.5 py-3">
      <p className="mb-2.5 flex items-center justify-between gap-2 text-2xs font-medium uppercase tracking-wide text-ink-3">
        <span>Architect × engineer review</span>
        {last.who === 'engineer' && <span className={cx('rounded-full px-2 py-0.5 normal-case tracking-normal', settled ? 'bg-ok/15 text-ok' : 'bg-warn/15 text-warn')}>{settled ? 'Engineer approved' : `${last.review.items.filter((i) => i.severity === 'must').length} must · ${last.review.items.filter((i) => i.severity === 'should').length} should open`}</span>}
      </p>
      <ol className="space-y-3">
        {posts.map((p, i) => (
          <li key={i} className="flex gap-2.5">
            <span className={cx('mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full', p.who === 'engineer' ? 'bg-warn/15 text-warn' : 'bg-accent-soft text-accent')}>
              {p.who === 'engineer' ? <HardHat className="h-3.5 w-3.5" /> : <PenTool className="h-3.5 w-3.5" />}
            </span>
            <div className="min-w-0 flex-1 text-[13px] leading-snug">
              <p className="font-medium text-ink">
                {p.who === 'engineer' ? 'Structural engineer' : 'Architect'} <span className="font-normal text-ink-3">· round {p.round}{p.who === 'engineer' ? (p.review.verdict === 'approve' ? ' · approved' : ' · asks for changes') : ' · revised'}</span>
              </p>
              {p.who === 'engineer' ? (
                <>
                  <p className="mt-0.5 text-ink-2">{p.review.summary}</p>
                  {!!p.review.items.length && (
                    <ul className="mt-1.5 space-y-1.5">
                      {p.review.items.map((it, j) => (
                        <li key={j} className="rounded-[10px] bg-sunken px-2.5 py-1.5">
                          <span className={cx('mr-1.5 rounded px-1 py-px text-[10px] font-semibold uppercase', it.severity === 'must' ? 'bg-danger/15 text-danger' : 'bg-warn/15 text-warn')}>{it.severity}</span>
                          <span className="font-medium text-ink">{it.topic}.</span> <span className="text-ink-2">{it.finding}</span>
                          <span className="mt-0.5 block text-ink">→ {it.request}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              ) : (
                <>
                  <p className="mt-0.5 text-ink-2">{p.text}</p>
                  {!!p.answers.length && (
                    <ul className="mt-1.5 space-y-1">
                      {p.answers.map((a, j) => (
                        <li key={j} className="flex gap-1.5 text-ink-2">
                          <Mark ok={a.accepted ? true : null} />
                          <span>
                            <span className="font-medium text-ink">{a.topic}:</span> {a.response}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              )}
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

const Mark = ({ ok }: { ok: boolean | null }) => (
  <span className={cx('mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[10px] font-bold', ok === true ? 'bg-ok/15 text-ok' : ok === false ? 'bg-warn/15 text-warn' : 'bg-sunken text-ink-3')}>{ok === true ? '✓' : ok === false ? '!' : 'i'}</span>
);

/** The brief, point by point, and the planning rules measured on the layout. */
function Planning({ design, checks }: { design: AiDesign; checks: Check[] }) {
  const brief = design.planning?.brief ?? [];
  const rules = design.planning?.rules ?? [];
  if (!brief.length && !checks.length && !rules.length) return null;
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      {!!brief.length && (
        <div className="rounded-[12px] border border-line px-3.5 py-3">
          <p className="mb-2 text-2xs font-medium uppercase tracking-wide text-ink-3">Your brief</p>
          <ul className="space-y-2">
            {brief.map((b, i) => (
              <li key={i} className="flex gap-2 text-[13px] leading-snug">
                <Mark ok={true} />
                <span>
                  <span className="font-medium text-ink">{b.requirement}</span>
                  <span className="block text-ink-2">{b.response}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="rounded-[12px] border border-line px-3.5 py-3">
        <p className="mb-2 text-2xs font-medium uppercase tracking-wide text-ink-3">Planning rules · measured on the layout</p>
        <ul className="space-y-2">
          {checks.map((c, i) => (
            <li key={i} className="flex gap-2 text-[13px] leading-snug">
              <Mark ok={c.ok} />
              <span>
                <span className="font-medium text-ink">{c.rule}</span>
                <span className="block text-ink-2">{c.value}</span>
              </span>
            </li>
          ))}
        </ul>
        {!!rules.length && (
          <details className="mt-2.5 text-[13px]">
            <summary className="cursor-pointer text-ink-3 hover:text-ink-2">The architect's own rule notes ({rules.length})</summary>
            <ul className="mt-2 space-y-1.5">
              {rules.map((r, i) => (
                <li key={i} className="flex gap-2 leading-snug">
                  <Mark ok={r.met} />
                  <span>
                    <span className="text-ink">{r.rule}</span> <span className="text-ink-2">— {r.design}</span>
                  </span>
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </div>
  );
}

function FloorPreview({ name, rooms }: { name: string; rooms: AiDesign['floors'][number]['rooms'] }) {
  const minX = Math.min(...rooms.map((r) => r.x));
  const minY = Math.min(...rooms.map((r) => r.y));
  const maxX = Math.max(...rooms.map((r) => r.x + r.w));
  const maxY = Math.max(...rooms.map((r) => r.y + r.d));
  const pad = 0.3;
  return (
    <div className="rounded-[12px] border border-line p-2">
      <p className="mb-1 px-1 text-2xs font-medium text-ink-3">{name}</p>
      <svg viewBox={`${minX - pad} ${minY - pad} ${maxX - minX + pad * 2} ${maxY - minY + pad * 2}`} className="h-44 w-full">
        {rooms.map((r, i) => (
          <g key={i}>
            <rect x={r.x} y={r.y} width={r.w} height={r.d} fill={ROOM_TINT[r.category] ?? '#F2F1ED'} stroke="#1A1917" strokeWidth={0.08} />
            <text x={r.x + r.w / 2} y={r.y + r.d / 2} fontSize={Math.min(0.42, r.w / Math.max(4, r.name.length) * 1.5)} textAnchor="middle" dominantBaseline="middle" fill="#1A1917">
              {r.name}
            </text>
          </g>
        ))}
      </svg>
    </div>
  );
}
