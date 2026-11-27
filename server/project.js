const maxBodyBytes = 400_000;
const historyPageSize = 20;

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value, limit = 500) => typeof value === 'string' && value.length <= limit;
const required = (value, limit) => text(value, limit) && value.trim().length > 0;
const taskId = value => typeof value === 'string' && /^WPT-\d{3,}$/.test(value);
const riskId = value => typeof value === 'string' && /^R-\d{2,}$/.test(value);

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function matches(value, fields) {
  return isObject(value) && Object.keys(value).length === Object.keys(fields).length &&
    Object.entries(fields).every(([key, validate]) => Object.hasOwn(value, key) && validate(value[key]));
}

function dependenciesAreValid(tasks) {
  const dependencies = new Map(tasks.map(({id, dependency}) => [id, dependency]));
  if (dependencies.size !== tasks.length) return false;
  const checked = new Set(['']);
  for (const id of dependencies.keys()) {
    const chain = new Set();
    let current = id;
    while (!checked.has(current)) {
      if (chain.has(current) || !dependencies.has(current)) return false;
      chain.add(current);
      current = dependencies.get(current);
    }
    for (const id of chain) checked.add(id);
  }
  return true;
}

function validTests(tests, seed, testStatuses) {
  return Array.isArray(tests) && tests.length === seed.tests.length &&
    tests.every((test, index) => {
      const expected = seed.tests[index];
      return matches(test, {
        id:value => value === expected.id, title:value => value === expected.title,
        expected:value => value === expected.expected, status:value => testStatuses.includes(value),
        actual:value => test.status === 'Pending' ? text(value) : required(value)
      });
    });
}

function validProject(state, seed, {teams, statuses, riskStatuses, severities, testStatuses}) {
  const taskFields = {
    id:taskId, title:value => required(value, 100), owner:value => teams.includes(value),
    week:value => [1, 2, 3, 4].includes(value), due:validDate, status:value => statuses.includes(value),
    dependency:value => value === '' || taskId(value), notes:text
  };
  const riskFields = {
    id:riskId, type:value => ['Risk', 'Issue'].includes(value), title:value => required(value, 100),
    owner:value => teams.includes(value), severity:value => severities.includes(value),
    status:value => riskStatuses.includes(value), impact:required, response:required
  };
  return matches(state, {
    tasks:tasks => Array.isArray(tasks) && tasks.every(task => matches(task, taskFields)) &&
      dependenciesAreValid(tasks),
    risks:risks => Array.isArray(risks) && risks.every(risk => matches(risk, riskFields)) &&
      new Set(risks.map(risk => risk.id)).size === risks.length,
    tests:tests => validTests(tests, seed, testStatuses),
    report:required,
    approval:value => value === 'Pending' ||
      (value === 'Approved' && Array.isArray(state.tests) && state.tests.every(test => test?.status === 'Pass'))
  });
}

function json(data, status = 200, headers = {}) {
  return Response.json(data, {
    status,
    headers:{'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff', ...headers}
  });
}

function accessFor(request, env) {
  const email = request.headers.get('oai-authenticated-user-email')?.toLowerCase();
  const signedIn = Boolean(email && request.headers.get('oai-authenticated-user-id'));
  const canEdit = signedIn && email === env.PILOT_EDITOR_EMAIL?.trim().toLowerCase();
  return {signedIn, canEdit};
}

async function readProject(db, seed) {
  const read = () => db.prepare('SELECT revision, data FROM project_state WHERE id = 1').first();
  const existing = await read();
  if (existing) return existing;
  await db.prepare('INSERT INTO project_state (id, revision, data) VALUES (1, 1, ?) ON CONFLICT(id) DO NOTHING')
    .bind(JSON.stringify(seed)).run();
  return read();
}

async function readBody(request) {
  if (!request.body) return null;
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let body = '';
  while (true) {
    const {value, done} = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > maxBodyBytes) {
      await reader.cancel();
      return null;
    }
    body += decoder.decode(value, {stream:true});
  }
  try {
    return JSON.parse(body + decoder.decode());
  } catch {
    return null;
  }
}

async function projectApi(request, url, {store, access, seed, options}) {
  if (request.method === 'GET') {
    const {revision, state} = await store.read();
    return json({revision, state, ...access});
  }
  if (request.method !== 'PUT') {
    return json({error:'Method not allowed.'}, 405, {Allow:'GET, PUT'});
  }
  if (!access.canEdit) return json({error:'Sign in with the site owner account to edit.'}, 403);
  if (request.headers.get('Origin') !== url.origin) {
    return json({error:'Open the site directly to save changes.'}, 403);
  }
  if (request.headers.get('Content-Type')?.split(';')[0].trim() !== 'application/json') {
    return json({error:'Expected a JSON request.'}, 415);
  }
  const body = await readBody(request);
  if (!Number.isSafeInteger(body?.revision) || body.revision < 1 || !validProject(body.state, seed, options)) {
    return json({error:'The project data is invalid or too large.'}, 400);
  }

  if (!(await store.save(body.revision, body.state))) {
    return json({error:'The shared project changed. Close the editor and refresh before trying again.'}, 409);
  }
  return json({revision:body.revision + 1, state:body.state, ...access});
}

async function saveD1Project(db, revision, state) {
  const data = JSON.stringify(state);
  // Both statements use the same revision inside one D1 transaction. A stale
  // save matches neither statement, so it cannot leave a history entry.
  const [, {meta}] = await db.batch([
    db.prepare(`
      INSERT INTO task_status_history (task_id, revision, old_status, new_status, saved_at)
      SELECT old_task.value ->> '$.id', project.revision + 1,
             old_task.value ->> '$.status', new_task.value ->> '$.status',
             strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      FROM project_state AS project
      CROSS JOIN json_each(project.data, '$.tasks') AS old_task
      JOIN json_each(?, '$.tasks') AS new_task
        ON (old_task.value ->> '$.id') = (new_task.value ->> '$.id')
      WHERE project.id = 1 AND project.revision = ?
        AND (old_task.value ->> '$.status') <> (new_task.value ->> '$.status')
    `).bind(data, revision),
    db.prepare('UPDATE project_state SET data = ?, revision = revision + 1 WHERE id = 1 AND revision = ?')
      .bind(data, revision)
  ]);
  return meta.changes === 1;
}

async function readD1History(db, id, before, limit) {
  const {results} = await db.prepare(`
    SELECT revision, old_status, new_status, saved_at
    FROM task_status_history
    WHERE task_id = ? AND revision < ?
    ORDER BY revision DESC
    LIMIT ?
  `).bind(id, before, limit).all();
  return results;
}

function d1Store(db, seed) {
  return {
    async read() {
      const {revision, data} = await readProject(db, seed);
      return {revision, state:JSON.parse(data)};
    },
    save:(revision, state) => saveD1Project(db, revision, state),
    history:(id, before, limit) => readD1History(db, id, before, limit)
  };
}

async function taskHistoryApi(request, store, url) {
  if (request.method !== 'GET') return json({error:'Method not allowed.'}, 405, {Allow:'GET'});
  const id = url.searchParams.get('task');
  const before = Number(url.searchParams.get('before') ?? Number.MAX_SAFE_INTEGER);
  if (!taskId(id) || !Number.isSafeInteger(before) || before < 1) {
    return json({error:'Invalid task or history cursor.'}, 400);
  }
  const results = await store.history(id, before, historyPageSize + 1);
  const changes = results.slice(0, historyPageSize);
  const nextBefore = results.length > historyPageSize ? changes.at(-1).revision : null;
  return json({task:id, changes, nextBefore});
}

function serveAsset(request, path, assets) {
  if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, {status:405});
  const name = path === '/' ? '/index.html' : path;
  if (!Object.hasOwn(assets, name)) return new Response('Not found', {status:404});
  const type = name.endsWith('.js') ? 'text/javascript' :
    name.endsWith('.css') ? 'text/css' : name.endsWith('.html') ? 'text/html' : 'text/plain';
  const cache = name.startsWith('/vendor/') ? 'public, max-age=86400' : 'no-cache';
  return new Response(request.method === 'HEAD' ? null : assets[name], {
    headers:{'Content-Type':`${type}; charset=utf-8`, 'Cache-Control':cache, 'X-Content-Type-Options':'nosniff'}
  });
}

export function createProjectHandler({seed, options, assets = {}}) {
  return {
    async fetch(request, env) {
      const url = new URL(request.url);
      const store = env.PROJECT_STORE ?? d1Store(env.DB, seed);
      try {
        if (url.pathname === '/api/project') {
          const access = env.PROJECT_ACCESS ?? accessFor(request, env);
          return await projectApi(request, url, {store, access, seed, options});
        }
        if (url.pathname === '/api/task-history') return await taskHistoryApi(request, store, url);
        return serveAsset(request, url.pathname, assets);
      } catch {
        return json({error:'Shared storage is temporarily unavailable.'}, 503);
      }
    }
  };
}
