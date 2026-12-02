// Fake Google / Microsoft endpoints, served through an injected fetch.

/* eslint-disable @typescript-eslint/no-explicit-any */

export interface Call { method: string; url: string; headers: Record<string, string>; body: any }

export function fakeFetch(routes: Record<string, (c: Call) => { status?: number; json?: any; text?: string }>) {
  const calls: Call[] = [];
  const impl = (async (input: any, init: any = {}) => {
    const url = String(input);
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(init.headers ?? {})) headers[k.toLowerCase()] = String(v);
    let body: any = init.body;
    if (body instanceof Uint8Array) body = Buffer.from(body).toString('utf8');
    else if (typeof body === 'string' && headers['content-type']?.includes('json')) body = JSON.parse(body);
    const c: Call = { method: init.method ?? 'GET', url, headers, body };
    calls.push(c);
    const key = Object.keys(routes).find((k) => {
      const [m, p] = k.split(' ');
      return m === c.method && url.includes(p);
    });
    if (!key) return new Response(JSON.stringify({ error: { message: `no route for ${c.method} ${url}` } }), { status: 404 });
    const r = routes[key](c);
    const status = r.status ?? 200;
    const text = r.text ?? (r.json !== undefined ? JSON.stringify(r.json) : '');
    return new Response(status === 204 || status === 202 ? null : text, { status, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  return { impl, calls };
}
