import {once} from 'node:events';
import {mkdir} from 'node:fs/promises';
import {createServer} from 'node:http';
import {Readable} from 'node:stream';
import {localD1, openLocalDatabase} from './local-db.mjs';

await import('./build.mjs');
const {default:worker} = await import('../dist/server/index.js');
const inMemory = process.argv.includes('--memory');
const storage = new URL('../.local/', import.meta.url);
if (!inMemory) await mkdir(storage, {recursive:true});
const sqlite = openLocalDatabase(inMemory ? ':memory:' : new URL('warehouse-pilot.sqlite', storage));
const editorEmail = 'editor@warehouse.test';
const env = {DB:localD1(sqlite), PILOT_EDITOR_EMAIL:editorEmail};
const host = '127.0.0.1';

async function startPreview({canEdit, editorUrl}) {
  const server = createServer(async (incoming, outgoing) => {
    const address = `${host}:${server.address().port}`;
    if (incoming.headers.host !== address || !incoming.url?.startsWith('/')) {
      outgoing.writeHead(400).end('Use the preview URL printed in the terminal.');
      return;
    }
    const headers = new Headers(incoming.headers);
    headers.delete('oai-authenticated-user-id');
    headers.delete('oai-authenticated-user-email');
    if (canEdit) {
      headers.set('oai-authenticated-user-id', 'local-editor');
      headers.set('oai-authenticated-user-email', editorEmail);
    }
    const init = {method:incoming.method, headers};
    if (!['GET', 'HEAD'].includes(incoming.method)) {
      init.body = Readable.toWeb(incoming);
      init.duplex = 'half';
    }
    try {
      const request = new Request(`http://${address}${incoming.url}`, init);
      const response = await worker.fetch(request, env);
      const body = Buffer.from(await response.arrayBuffer());
      if (editorUrl && request.method === 'GET' && new URL(request.url).pathname === '/api/project') {
        outgoing.setHeader('X-Warehouse-Local-Editor', editorUrl);
      }
      outgoing.writeHead(response.status, Object.fromEntries(response.headers));
      outgoing.end(body);
    } catch (error) {
      console.error(error);
      outgoing.writeHead(500).end('The preview could not handle this request.');
    }
  });
  await once(server.listen(0, host), 'listening');
  return `http://${host}:${server.address().port}`;
}

const editor = await startPreview({canEdit:true});
const visitor = await startPreview({canEdit:false, editorUrl:editor});
console.log(`Editor:  ${editor}/#tasks`);
console.log(`Visitor: ${visitor}/#tasks`);
console.log(inMemory ? 'Storage: temporary SQLite database' : 'Storage: .local/warehouse-pilot.sqlite');
console.log('Press Ctrl+C to stop.');
