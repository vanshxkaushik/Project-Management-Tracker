import assert from 'node:assert/strict';
import {test} from 'node:test';
import worker from '../dist/server/index.js';
import {localD1, openLocalDatabase} from '../scripts/local-db.mjs';

const origin = 'https://warehouse.test';
const path = '/api/project';
const owner = 'owner@example.test';
const identity = email => ({
  'oai-authenticated-user-id':'signed-in-user',
  'oai-authenticated-user-email':email
});

function setup(t) {
  const sqlite = openLocalDatabase();
  t.after(() => sqlite.close());
  const env = {PILOT_EDITOR_EMAIL:owner, DB:localD1(sqlite)};
  return {
    sqlite,
    read:() => worker.fetch(new Request(origin + path), env),
    history:(id, before) => {
      const params = new URLSearchParams({task:id});
      if (before !== undefined) params.set('before', before);
      return worker.fetch(new Request(`${origin}/api/task-history?${params}`), env);
    },
    write:({revision, state}, headers = identity(owner)) => worker.fetch(new Request(origin + path, {
      method:'PUT',
      headers:{'Content-Type':'application/json', Origin:origin, ...headers},
      body:JSON.stringify({revision,state})
    }), env)
  };
}

test('owner edits persist and appear in a separate anonymous read', async t => {
  const {read, write} = setup(t);
  const first = await read();
  assert.equal(first.headers.get('Cache-Control'), 'no-store');
  const snapshot = await first.json();
  assert.equal(snapshot.revision, 1);
  assert.equal(snapshot.state.tasks.length, 10);
  assert.equal(snapshot.canEdit, false);
  snapshot.state.tasks[5].status = 'Done';
  const result = await write(snapshot);
  assert.equal(result.status, 200);
  assert.equal((await result.json()).canEdit, true);
  const visitor = await (await read()).json();
  assert.equal(visitor.revision, 2);
  assert.equal(visitor.state.tasks[5].status, 'Done');
  assert.equal(visitor.canEdit, false);
});

test('writes require the owner, a same-site origin, and a current revision', async t => {
  const {read, write, history} = setup(t);
  const snapshot = await (await read()).json();
  assert.equal((await write(snapshot, {})).status, 403);
  assert.equal((await write(snapshot, identity('viewer@example.test'))).status, 403);
  assert.equal((await write(snapshot, {...identity(owner), Origin:'https://another.test'})).status, 403);
  const competingSave = structuredClone(snapshot);
  snapshot.state.report = 'First update';
  snapshot.state.tasks[5].status = 'Done';
  competingSave.state.report = 'Concurrent update';
  competingSave.state.tasks[5].status = 'Blocked';
  const outcomes = await Promise.all([write(snapshot), write(competingSave)]);
  assert.deepEqual(outcomes.map(response => response.status).sort(), [200, 409]);
  assert.equal((await (await read()).json()).state.report, 'First update');
  const {changes} = await (await history('WPT-006')).json();
  assert.deepEqual(changes.map(change => change.new_status), ['Done']);
});

test('server validation rejects invalid dependencies and premature sign-off', async t => {
  const {read, write} = setup(t);
  const initial = await (await read()).json();
  const circular = structuredClone(initial);
  circular.state.tasks[0].dependency = circular.state.tasks[1].id;
  assert.equal((await write(circular)).status, 400);
  const earlyApproval = structuredClone(initial);
  earlyApproval.state.approval = 'Approved';
  assert.equal((await write(earlyApproval)).status, 400);
  const evidenceMissing = structuredClone(initial);
  evidenceMissing.state.tests[1].status = 'Pass';
  assert.equal((await write(evidenceMissing)).status, 400);
  assert.equal((await (await read()).json()).revision, 1);
});

test('history records status transitions with a saved time and paginates newest first', async t => {
  const {read, write, history} = setup(t);
  let current = await (await read()).json();
  assert.deepEqual((await (await history('WPT-006')).json()).changes, []);
  current.state.tasks[5].notes = 'Updated notes without changing status.';
  current.state.tasks.push({...current.state.tasks[5], id:'WPT-011', status:'To do'});
  current = await (await write(current)).json();
  assert.deepEqual((await (await history('WPT-006')).json()).changes, []);
  assert.deepEqual((await (await history('WPT-011')).json()).changes, []);

  for (let index = 0; index < 21; index++) {
    current.state.tasks.find(task => task.id === 'WPT-006').status = index % 2 ? 'In progress' : 'Done';
    const response = await write(current);
    assert.equal(response.status, 200);
    current = await response.json();
  }
  const response = await history('WPT-006');
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  const first = await response.json();
  assert.equal(first.changes.length, 20);
  assert.equal(first.changes[0].revision, current.revision);
  assert.equal(first.changes[0].old_status, 'In progress');
  assert.equal(first.changes[0].new_status, 'Done');
  assert.match(first.changes[0].saved_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  const older = await (await history('WPT-006', first.nextBefore)).json();
  assert.deepEqual(older.changes.map(change => change.revision), [3]);
  assert.equal(older.nextBefore, null);
});

test('a failed project update rolls back the history entry too', async t => {
  const {sqlite, read, write, history} = setup(t);
  const snapshot = await (await read()).json();
  snapshot.state.tasks[5].status = 'Done';
  sqlite.exec(`CREATE TRIGGER fail_project_save BEFORE UPDATE ON project_state
    BEGIN SELECT RAISE(ABORT, 'Test save failure'); END`);
  assert.equal((await write(snapshot)).status, 503);
  assert.deepEqual((await (await history('WPT-006')).json()).changes, []);
  assert.equal((await (await read()).json()).revision, 1);
});
