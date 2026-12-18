import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { VERSION } from '../version';
import { registerCompleteLens, registerReadTools, type McpDeps } from './tools';

export type { McpDeps } from './tools';

/**
 * 도구 등록은 한 곳에서만 한다. complete_lens(elicitation이 있는 클라이언트에만 노출)는
 * initialize 이후에 이 server에 추가로 등록한다.
 */
export function createMcpServer(deps: McpDeps): McpServer {
  const server = new McpServer({ name: 'damwha', version: VERSION });
  registerReadTools(server, deps);
  server.server.oninitialized = () => {
    // 클라이언트 capability는 initialize가 끝나야 알 수 있다. form 방식 elicitation이 없으면
    // 확인 창을 띄울 수 없으므로 complete_lens를 노출하지 않아야 하지만, 지금은 url과 다른 키가
    // 같이 오면 form이 없어도 노출된다(이슈 245).
    const el = server.server.getClientCapabilities()?.elicitation;
    if (!el || (el.url && !el.form && Object.keys(el).length === 1)) return;
    registerCompleteLens(server, deps);
    // 연결 뒤의 registerTool도 알림을 보내 지금은 두 번 간다(이슈 247).
    server.sendToolListChanged();
    console.error('damwha-mcp: elicitation supported, complete_lens enabled');
  };
  return server;
}

export async function serveStdio(server: McpServer): Promise<void> {
  const transport = new StdioServerTransport();
  const closed = new Promise<void>((resolve) => {
    server.server.onclose = () => resolve();
  });
  // 클라이언트가 stdin을 닫으면 SDK는 알아채지 못하므로 우리가 닫는다(이슈 247).
  process.stdin.once('end', () => void server.close());
  await server.connect(transport);
  await closed;
}
