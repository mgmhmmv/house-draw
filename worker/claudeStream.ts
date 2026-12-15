/**
 * Long Claude calls, streamed. A design can take several minutes; a request that sends nothing
 * until the end is easily dropped on the way, so the reply is read as server-sent events and the
 * tool call's input is put back together from its JSON pieces.
 */
export interface StreamedReply {
  stop_reason?: string;
  content: { type: string; name?: string; input?: Record<string, unknown> }[];
}

export async function readClaudeStream(resp: Response): Promise<StreamedReply> {
  const out: StreamedReply = { content: [] };
  const blocks: { type: string; name?: string; json: string; input?: Record<string, unknown> }[] = [];
  const reader = resp.body!.getReader();
  const dec = new TextDecoder();
  let buf = '';
  const handle = (data: string) => {
    let ev: { type: string; index?: number; content_block?: { type: string; name?: string; input?: Record<string, unknown> }; delta?: { type?: string; partial_json?: string; stop_reason?: string }; error?: { message?: string } };
    try {
      ev = JSON.parse(data);
    } catch {
      return;
    }
    if (ev.type === 'content_block_start' && ev.content_block && ev.index != null) blocks[ev.index] = { type: ev.content_block.type, name: ev.content_block.name, json: '', input: ev.content_block.input };
    else if (ev.type === 'content_block_delta' && ev.index != null && ev.delta?.type === 'input_json_delta') blocks[ev.index].json += ev.delta.partial_json ?? '';
    else if (ev.type === 'message_delta' && ev.delta?.stop_reason) out.stop_reason = ev.delta.stop_reason;
    else if (ev.type === 'error') throw new Error(ev.error?.message ?? 'Claude stream error');
  };
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const chunk = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const data = chunk
        .split('\n')
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trim())
        .join('');
      if (data) handle(data);
    }
  }
  for (const b of blocks) {
    if (!b) continue;
    let input = b.input;
    if (b.type === 'tool_use' && b.json) {
      try {
        input = JSON.parse(b.json);
      } catch {
        input = undefined;
      }
    }
    out.content.push({ type: b.type, name: b.name, input });
  }
  return out;
}

/**
 * Answer the browser at once and keep the connection alive with spaces while the work runs; the
 * JSON follows them (leading whitespace is valid JSON). Errors come back as { ok: false }.
 */
export function keepAliveJson(work: () => Promise<Response>): Response {
  const enc = new TextEncoder();
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  const w = writable.getWriter();
  const tick = setInterval(() => void w.write(enc.encode(' ')).catch(() => {}), 10_000);
  void (async () => {
    let body: string;
    try {
      body = await (await work()).text();
    } catch (e) {
      body = JSON.stringify({ ok: false, error: e instanceof Error && e.message.length < 200 ? e.message : 'The architect could not answer. Try again.' });
    }
    clearInterval(tick);
    await w.write(enc.encode(body)).catch(() => {});
    await w.close().catch(() => {});
  })();
  return new Response(readable, { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
}
