/**
 * Der MCP-Server von Strix: die Werkzeuge aus `tools.ts`, angemeldet an einem
 * `McpServer` des offiziellen SDK.
 *
 * Je Anfrage entsteht ein neuer Server (`app/api/mcp/route.ts`). Er kennt den
 * Aufrufer (`ToolContext`) und vergisst ihn mit der Antwort: es gibt keine
 * Sitzung, die zwischen zwei Anfragen etwas festhalten müsste, und ein
 * Server, der den Actor eines anderen Tokens im Speicher hält, wäre die eine
 * Stelle, an der ein Aufruf unter fremdem Namen ins Audit gerät.
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { STRIX_VERSION } from '../version';
import { ApiError } from '../api';
import { rememberError } from '../error-log';
import { translate } from '../i18n';
import { allows, type AccessLevel } from '../access';
import { TOOLS, type ToolContext, type ToolDefinition } from './tools';

const MCP_SERVER_NAME = 'strix';

/** Was ein Client beim Verbinden liest, bevor er ein Werkzeug sieht. */
const INSTRUCTIONS = [
  'Strix manages exactly one HAProxy reverse proxy with Let\'s Encrypt certificates and optional DNS records.',
  'Start with get_proxy to learn the scope names and whether certificates can be issued.',
  'Every write tool for targets, TCP forwards, scopes and proxy settings starts a background run and returns a runId.',
  'Poll get_run with waitSeconds=50 until status is not "running"; issuing a certificate can take up to 20 minutes with a slow DNS provider.',
  'update_service and update_stream are partial: a field you omit keeps its value, a field you send (also null or []) is set.',
  'The target through which Strix itself is reached (surface=true) cannot be deleted.',
  'Beyond the proxy: get_system_status for health, get_updates/start_update/get_update_run for image updates ' +
    '(updating "strix" restarts this server, the connection drops for about a minute), get_backup/start_backup for backups, ' +
    'get_settings/update_settings for Strix settings, plus logs, base configuration, error pages, certificates and the GeoIP table.',
  'You only see the tools the API key may use; write actions appear in the Strix audit log under the key name.',
].join(' ');

/** Kurz und lesbar: eingerückt, damit ein Mensch im Client es auch lesen kann. */
function asText(value: unknown): string {
  return JSON.stringify(value ?? null, null, 2);
}

/**
 * Ein Fehler als Ergebnis des Werkzeugs und nicht als Protokollfehler.
 *
 * Die Spezifikation trennt beides: ein Protokollfehler heißt „das Werkzeug gibt
 * es nicht" oder „die Anfrage ist kaputt", ein Ergebnis mit `isError` heißt
 * „das Werkzeug lief und sagt nein". Nur das zweite liest das Modell und kann
 * darauf reagieren (eine andere ID wählen, erst `check_port` fragen).
 *
 * Wie `handleError`: eine `ApiError` geht mit Status und übersetzter Meldung
 * hinaus. Von einem anderen Fehler bekommt der Aufrufer nur die Kennung: sein
 * Text kann Pfade und Ausgaben von Kommandos nennen und steht im Log.
 */
function toolError(err: unknown, locale: ToolContext['locale']): CallToolResult {
  if (err instanceof ApiError) {
    return {
      isError: true,
      content: [{ type: 'text', text: `Error ${err.status}: ${err.localized(locale)}` }],
    };
  }
  const code = rememberError(err);
  const text = translate(locale, 'Unbekannter Fehler. Kennung: {code}', { code });
  return { isError: true, content: [{ type: 'text', text: `Error 500: ${text}` }] };
}

async function callTool(
  tool: ToolDefinition,
  args: Record<string, unknown>,
  ctx: ToolContext
): Promise<CallToolResult> {
  try {
    const result = await tool.run(args, ctx);
    return { content: [{ type: 'text', text: asText(result) }] };
  } catch (err) {
    return toolError(err, ctx.locale);
  }
}

/** Der Server für einen Key: angemeldet wird nur, was er benutzen darf. */
export function createMcpServer(ctx: ToolContext, access: AccessLevel): McpServer {
  const server = new McpServer(
    { name: MCP_SERVER_NAME, title: 'Strix', version: STRIX_VERSION },
    { capabilities: { tools: {} }, instructions: INSTRUCTIONS }
  );

  for (const tool of TOOLS) {
    if (!allows(access, { area: tool.area, write: tool.writes })) continue;
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: tool.input,
        annotations: tool.annotations,
      },
      (args: Record<string, unknown>) => callTool(tool, args ?? {}, ctx)
    );
  }
  return server;
}
