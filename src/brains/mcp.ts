// Kestrel's tools as an MCP server on the local web server, for brains that run as a separate program (Codex).
// Only the brain Kestrel started gets the per-launch token, and calls only reach the turn that is running.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { Session } from '../core/session.ts';

export class McpBridge {
  readonly token = randomBytes(32).toString('base64url');
  #active: { session: Session; signal: AbortSignal } | null = null;

  /** Tool calls are accepted only while `fn` runs, and only for this session. */
  async during<T>(session: Session, signal: AbortSignal, fn: () => Promise<T>): Promise<T> {
    this.#active = { session, signal };
    try { return await fn(); } finally { this.#active = null; }
  }
  authorized(req: IncomingMessage): boolean {
    const got = Buffer.from(String(req.headers.authorization ?? '')), want = Buffer.from(`Bearer ${this.token}`);
    return got.length === want.length && timingSafeEqual(got, want);
  }
  async handle(req: IncomingMessage, res: ServerResponse, body: unknown): Promise<void> {
    const a = this.#active;
    if (!this.authorized(req) || !a) { res.writeHead(a ? 401 : 409).end(); return; }
    const server = new McpServer({ name: 'kestrel', version: '0.1.0' });
    for (const t of a.session.tools.values()) server.registerTool(t.name, { description: t.description, inputSchema: t.schema.shape }, async (args: unknown) => {
      const r = await a.session.call(t.name, args, a.signal);
      return { content: [{ type: 'text' as const, text: r.text }], isError: !r.ok };
    });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => { void transport.close(); void server.close(); });
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
  }
}
