import {teams, statuses, riskStatuses, severities, testStatuses} from './project-options.js';

(function app() {
  'use strict';

  const weeks = [
    {number:1, title:'Scope agreed', range:'Nov 9–13'},
    {number:2, title:'Build ready', range:'Nov 16–20'},
    {number:3, title:'Integration & testing', range:'Nov 23–27'},
    {number:4, title:'Pilot demo & handoff', range:'Nov 30–Dec 4'}
  ];
  const alertThreshold = 30;
  const sensors = [
    {id:'W01', zone:'Receiving', x:-5.2, z:3.1, temperature:24},
    {id:'W02', zone:'Storage aisle A', x:-2.8, z:-1.9, temperature:25},
    {id:'W03', zone:'Storage aisle B', x:0.9, z:-2.3, temperature:32},
    {id:'W04', zone:'Dispatch', x:4.8, z:2.8, temperature:27},
    {id:'W05', zone:'Returns', x:4.8, z:-2.9, temperature:23}
  ];
  const pages = {overview:'Overview', tasks:'Tasks', timeline:'Timeline', risks:'Risks & issues', tests:'Tests & sign-off', update:'Weekly update'};
  const colors = {'Done':'good', 'Pass':'good', 'Approved':'good', 'Resolved':'good', 'On track':'good', 'Blocked':'bad', 'Fail':'bad', 'High':'bad', 'In progress':'info', 'At risk':'warn', 'Open':'warn', 'Medium':'warn', 'Monitoring':'info', 'Issue':'purple'};
  const storageKey = 'warehouse-pilot-tracker-v1';
  const view = document.querySelector('#view');
  const dialog = document.querySelector('#editor');
  const form = document.querySelector('#editor-form');
  const fields = document.querySelector('#editor-fields');
  const feedback = document.querySelector('#editor-feedback');
  const saveButton = document.querySelector('#editor-save');
  const cancelButton = document.querySelector('#editor-cancel');
  const taskHistory = document.querySelector('#task-history');
  const historyStatus = document.querySelector('#task-history-status');
  const historyTable = document.querySelector('#task-history-table');
  const historyRows = document.querySelector('#task-history-rows');
  const historyMore = document.querySelector('#task-history-more');
  const historyTimeFormat = new Intl.DateTimeFormat(undefined, {dateStyle:'medium', timeStyle:'medium'});
  const signIn = document.querySelector('#owner-sign-in');
  const role = document.querySelector('#project-role');
  const toast = document.querySelector('#toast');
  let state;
  let revision = 0;
  let canEdit = false;
  let signedIn = false;
  let previewEditorUrl = null;
  let hostedSignInUrl = null;
  let loading = false;
  let loadFailed = false;
  let saving = false;
  let reloadAfterClose = false;
  let selectedSensorId = 'W05';
  let filters = {search:'', status:'', owner:''};
  let activePage = 'overview';
  let saveEditor;
  let historyPage;
  let toastTimer;
  let disposeWarehouseView;

  function esc(value = '') {
    return String(value).replace(/[&<>"']/g, character => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'})[character]);
  }

  function notify(message) {
    toast.textContent = message;
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.hidden = true; }, 3500);
  }

  async function loadProject() {
    if (loading || saving || dialog.open) return;
    loading = true;
    try {
      const response = await fetch('/api/project', {signal:AbortSignal.timeout(12000)});
      if (!response.ok) throw new Error('Could not load project');
      const project = await response.json();
      const editorUrl = response.headers.get('X-Warehouse-Local-Editor');
      const hostedSignIn = response.headers.get('X-Warehouse-Editor-Sign-In');
      if (saving || dialog.open || project.revision < revision) return;
      const changed = !state || revision !== project.revision ||
        canEdit !== project.canEdit || signedIn !== project.signedIn ||
        previewEditorUrl !== editorUrl || hostedSignInUrl !== hostedSignIn;
      if (changed) {
        state = project.state;
        revision = project.revision;
        canEdit = project.canEdit;
        signedIn = project.signedIn;
        previewEditorUrl = editorUrl;
        hostedSignInUrl = hostedSignIn;
        render();
      }
    } catch {
      if (!state) {
        loadFailed = true;
        render();
      }
    } finally {
      loading = false;
    }
  }

  async function saveProject(draft, message) {
    if (!canEdit || saving) return;
    saving = true;
    const fromEditor = dialog.open;
    saveButton.disabled = true;
    cancelButton.disabled = true;
    feedback.hidden = true;
    try {
      const response = await fetch('/api/project', {
        method:'PUT',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({revision,state:draft}),
        signal:AbortSignal.timeout(12000)
      });
      const result = await response.json();
      if (!response.ok) {
        reloadAfterClose = fromEditor && response.status === 409;
        throw new Error(result.error || 'The shared project could not be saved.');
      }
      if (result.state.tasks.length > state.tasks.length) filters = {search:'', status:'', owner:''};
      state = result.state;
      revision = result.revision;
      if (fromEditor) dialog.close();
      render();
      notify(message);
    } catch (error) {
      const message = error instanceof TypeError || error instanceof SyntaxError || error.name === 'TimeoutError'
        ? 'Could not confirm the save. Check your connection and refresh the shared project.'
        : error.message;
      if (fromEditor) {
        feedback.textContent = message;
        feedback.hidden = false;
      } else {
        notify(message);
      }
    } finally {
      saving = false;
      saveButton.disabled = reloadAfterClose;
      cancelButton.disabled = false;
    }
  }

  function readBrowserCopy() {
    if (!canEdit || revision !== 1) return null;
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey));
      if (Array.isArray(saved?.tasks) && Array.isArray(saved.risks) && Array.isArray(saved.tests)) {
        return saved;
      }
    } catch {
      // A missing or unreadable browser copy does not affect the shared project.
    }
    return null;
  }

  function formatDate(value) {
    if (!value) return '—';
    return new Intl.DateTimeFormat('en', {month:'short', day:'numeric', timeZone:'UTC'}).format(new Date(`${value}T00:00:00Z`));
  }

  function badge(label, status = false) {
    return `<span class="badge ${colors[label] || ''}${status ? ' status-label' : ''}">${esc(label)}</span>`;
  }

  function action(label, name, id = '', primary = false) {
    return `<button class="button${primary ? ' primary' : ''}" type="button" data-action="${name}" data-id="${esc(id)}">${esc(label)}</button>`;
  }

  function editAction(...args) {
    return canEdit ? action(...args) : '';
  }

  function head(title, description, button = '') {
    return `<div class="page-head"><div><h1>${title}</h1><p>${description}</p></div>${button}</div>`;
  }

  function panel(title, subtitle, body, link = '') {
    return `<section class="panel"><header class="panel-head"><div><h2>${title}</h2><p>${subtitle}</p></div>${link}</header><div class="panel-body">${body}</div></section>`;
  }

  function stats() {
    const tasks = state.tasks.length;
    const done = state.tasks.filter(task => task.status === 'Done').length;
    const blocked = state.tasks.filter(task => task.status === 'Blocked').length;
    const open = state.risks.filter(risk => risk.status !== 'Resolved');
    const focus = open.find(risk => risk.severity === 'High') || open[0];
    return {tasks, done, blocked, open, focus, percent:tasks ? Math.round(done / tasks * 100) : 0, health:blocked || open.some(risk => risk.severity === 'High') ? 'At risk' : 'On track'};
  }

  function weekStatus(items) {
    if (items.length && items.every(task => task.status === 'Done')) return 'Done';
    if (items.some(task => task.status === 'Blocked')) return 'At risk';
    if (items.some(task => task.status !== 'To do')) return 'In progress';
    return 'To do';
  }

  function milestoneRows() {
    return weeks.map(week => {
      const status = weekStatus(state.tasks.filter(task => task.week === week.number));
      return `<li class="milestone"><span class="step ${colors[status] || ''}" aria-hidden="true">${status === 'Done' ? '✓' : week.number}</span><div class="milestone-copy"><strong>${week.title}</strong><small>Week ${week.number} · ${week.range}</small></div>${badge(status)}</li>`;
    }).join('');
  }

  function metric(label, icon, value, note, progress = '') {
    return `<section class="metric"><div class="metric-label"><span class="metric-icon" aria-hidden="true">${icon}</span>${label}</div><strong>${value}</strong><small>${note}</small>${progress}</section>`;
  }

  function sensorReading(sensor) {
    const warning = sensor.temperature > alertThreshold;
    return `<strong>${sensor.id} · ${sensor.zone}</strong><span class="reading-value">${sensor.temperature}°C</span><span class="badge ${warning ? 'warn' : 'good'}">${warning ? 'Above threshold' : 'Within range'}</span>`;
  }

  function warehousePanel() {
    const selected = sensors.find(sensor => sensor.id === selectedSensorId);
    const markers = sensors.map(sensor => `
      <button type="button" class="warehouse-marker${sensor.temperature > alertThreshold ? ' alert' : ''}" data-action="select-sensor" data-id="${sensor.id}" aria-label="${sensor.id} · ${sensor.zone}" aria-pressed="${sensor === selected}" tabindex="-1" style="--map-x:${(sensor.x / 15 + 0.5) * 100}%;--map-y:${(sensor.z / 10 + 0.5) * 100}%">${sensor.id}</button>`).join('');
    const list = sensors.map(sensor => `
      <button type="button" class="warehouse-sensor" data-action="select-sensor" data-id="${sensor.id}" aria-pressed="${sensor === selected}"><span><strong>${sensor.id}</strong> ${sensor.zone}</span><span class="sensor-temperature${sensor.temperature > alertThreshold ? ' alert' : ''}">${sensor.temperature}°C</span></button>`).join('');
    return `<section class="panel warehouse" data-warehouse>
      <header class="panel-head"><div><h2>Warehouse sensor map</h2><p>Simulated readings · Alert above ${alertThreshold}°C</p></div></header>
      <div class="panel-body warehouse-layout">
        <div class="warehouse-visual">
          <div class="warehouse-viewport" data-warehouse-viewport>
            <div class="warehouse-floorplan">
              <span class="warehouse-rack"></span><span class="warehouse-rack"></span><span class="warehouse-rack"></span>
              ${markers}
            </div>
          </div>
          <div class="warehouse-controls" hidden>
            <div class="warehouse-presets" role="group" aria-label="Camera view">
              <button type="button" class="button" data-camera="isometric" aria-pressed="true">Isometric</button>
              <button type="button" class="button" data-camera="top" aria-pressed="false">Top view</button>
            </div>
            <p>Drag to rotate</p>
          </div>
        </div>
        <div class="warehouse-details">
          <div class="warehouse-reading" role="status">${sensorReading(selected)}</div>
          <div class="warehouse-sensors" role="group" aria-label="Sample sensor locations">${list}</div>
        </div>
      </div>
    </section>`;
  }

  function selectSensor(id) {
    const section = view.querySelector('[data-warehouse]');
    const sensor = sensors.find(item => item.id === id);
    if (!section || !sensor) return;
    selectedSensorId = id;
    section.querySelectorAll('[data-action="select-sensor"]').forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.id === id));
    });
    section.querySelector('.warehouse-reading').innerHTML = sensorReading(sensor);
  }

  function loadWarehouseScene(section) {
    let disposeScene;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      import('./warehouse-scene.js').then(({mountWarehouseScene}) => {
        if (section.isConnected) disposeScene = mountWarehouseScene(section, sensors);
      }).catch(() => {
        // The floor plan and sensor list work when the 3D module cannot load.
      });
    }, {rootMargin:'200px'});
    observer.observe(section);
    return () => {
      observer.disconnect();
      disposeScene?.();
    };
  }

  function overview() {
    const s = stats();
    const focus = s.focus ? `<div class="focus-card">${badge(s.focus.type === 'Issue' ? 'Issue' : 'Risk')}${s.focus.severity === 'High' ? ` ${badge('High')}` : ''}<h3>${esc(s.focus.title)}</h3><p>${esc(s.focus.impact)}</p><p class="focus-action"><strong>Next action.</strong> ${esc(s.focus.response)}</p></div>` : '<p>No open risks or issues.</p>';
    return `
      ${readBrowserCopy() ? `<div class="browser-copy"><p>This browser has project edits from before shared storage.</p>${action('Review browser copy','import-browser')}</div>` : ''}
      <section class="hero">
        <div class="hero-copy"><div class="hero-meta">${badge(s.health)}<span>Nov 9–Dec 4, 2026</span></div>
        <h1>Warehouse Temperature<br class="desktop-break"> Monitoring Pilot</h1>
        <p>Plan a four-week IoT pilot with five sensors, one live dashboard, and an alert when the warehouse gets too warm.</p></div>
        <div class="hero-art" aria-hidden="true"><div class="ring" style="--size:194px"></div><div class="ring" style="--size:154px"></div><div class="ring" style="--size:111px"></div><i class="node one"></i><i class="node two"></i><i class="node three"></i><div class="sensor"><div class="thermometer"></div></div></div>
      </section>
      <div class="metrics">
        ${metric('Completion','◔',`${s.percent}%`,`${s.done} of ${s.tasks} tasks done`,`<div class="progress" role="progressbar" aria-label="Task completion" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${s.percent}"><span style="width:${s.percent}%"></span></div>`)}
        ${metric('Open tasks','☷',s.tasks-s.done,'Across engineering and operations')}
        ${metric('Blocked tasks','⊘',s.blocked,'Waiting on a dependency')}
        ${metric('Open risks & issues','⚠',s.open.length,`${s.open.filter(risk => risk.severity === 'High').length} high severity`)}
      </div>
      <div class="grid">
        ${panel('Milestones','The four-week delivery plan',`<ol class="milestones">${milestoneRows()}</ol>`,'<a class="link" href="#timeline">View timeline</a>')}
        ${panel('Needs attention','Current issue and recovery plan',focus,'<a class="link" href="#risks">View risk log</a>')}
      </div>
      ${warehousePanel()}
      <div class="grid">
        ${panel('In scope','Pilot deliverables','<p>Five installed temperature sensors, one dashboard, and a test alert for the warehouse manager.</p>')}
        ${panel('Success criteria','Acceptance for the pilot','<p>All five sensors report fresh readings. A test alert reaches the warehouse manager within two minutes. The warehouse manager signs off.</p>')}
      </div>`;
  }

  function options(values, selected) {
    return values.map(value => {
      const [id, label] = Array.isArray(value) ? value : [value, value];
      return `<option value="${esc(id)}"${String(id) === String(selected) ? ' selected' : ''}>${esc(label)}</option>`;
    }).join('');
  }

  function taskTableBody() {
    const query = filters.search.trim().toLowerCase();
    const matching = state.tasks.filter(task => (!filters.status || task.status === filters.status) &&
      (!filters.owner || task.owner === filters.owner) &&
      (!query || `${task.id} ${task.title} ${task.owner} ${task.notes}`.toLowerCase().includes(query)));
    return matching.map(task => {
      const dependency = state.tasks.find(item => item.id === task.dependency);
      const dependencyCell = dependency ? `<button type="button" class="table-button" data-action="edit-task" data-id="${esc(dependency.id)}">${esc(dependency.id)}</button><small>${esc(dependency.title)}</small>` : '<span class="cell-note">—</span>';
      return `<tr><td><button class="table-button" type="button" data-action="edit-task" data-id="${esc(task.id)}">${esc(task.title)}</button><small>${esc(task.id)}</small></td><td>${esc(task.owner)}</td><td>${formatDate(task.due)}</td><td>${dependencyCell}</td><td>${badge(task.status,true)}</td></tr>`;
    }).join('') || '<tr><td class="empty" colspan="5">No tasks match these filters.</td></tr>';
  }

  function tasksPage() {
    return `${head('Tasks','Open a task to see its owner, status, dependencies, and notes.',editAction('+ Add task','add-task','',true))}
      <section class="panel">
        <div class="toolbar"><label>Search tasks<input id="search" type="search" value="${esc(filters.search)}" placeholder="Search by task, ID, or owner"></label>
        <label>Status<select id="status-filter" aria-label="Status">${options([['','All statuses'],...statuses],filters.status)}</select></label>
        <label>Owner<select id="owner-filter" aria-label="Owner">${options([['','All teams'],...teams],filters.owner)}</select></label></div>
        <div class="table-scroll"><table><thead><tr><th scope="col">Task</th><th scope="col">Owner</th><th scope="col">Due</th><th scope="col">Depends on</th><th scope="col">Status</th></tr></thead><tbody id="task-rows">${taskTableBody()}</tbody></table></div>
      </section>`;
  }

  function timelinePage() {
    const cards = weeks.map(week => {
      const items = state.tasks.filter(task => task.week === week.number);
      return `<article class="panel card"><div class="card-top"><p>Week ${week.number}</p>${badge(weekStatus(items),true)}</div><h2>${week.title}</h2><p>${week.range}, 2026</p><ul>${items.map(task => `<li><button class="table-button" type="button" data-action="edit-task" data-id="${esc(task.id)}">${esc(task.title)}</button></li>`).join('') || '<li>No tasks assigned</li>'}</ul></article>`;
    }).join('');
    return `${head('Timeline','The milestones and task dependencies behind the December 4 pilot demo.')}<div class="timeline">${cards}</div>`;
  }

  function risksPage() {
    const cards = state.risks.map(risk => `<article class="panel card"><div class="card-top"><p>${esc(risk.id)} · ${esc(risk.type)} · ${esc(risk.owner)}</p>${badge(risk.severity,true)}</div><h2>${esc(risk.title)}</h2>
      <dl><div><dt>Impact</dt><dd>${esc(risk.impact)}</dd></div><div><dt>Response</dt><dd>${esc(risk.response)}</dd></div></dl>
      <div class="card-actions">${badge(risk.status,true)}${editAction('Edit entry','edit-risk',risk.id)}</div></article>`).join('');
    return `${head('Risks & issues','Track potential problems and active issues with an owner and a response.',editAction('+ Add entry','add-risk','',true))}<div class="risk-grid">${cards}</div>`;
  }

  function allTestsPassed(project = state) {
    return project.tests.length > 0 && project.tests.every(test => test.status === 'Pass');
  }

  function testsPage() {
    const rows = state.tests.map(test => `<tr><td><button type="button" class="table-button" data-action="edit-test" data-id="${esc(test.id)}">${esc(test.title)}</button><small>${esc(test.id)}</small></td><td>${esc(test.expected)}</td><td>${esc(test.actual || '—')}</td><td>${badge(test.status,true)}</td></tr>`).join('');
    return `${head('Tests & sign-off','Record evidence for each acceptance check before requesting pilot approval.')}
      <section class="panel"><div class="table-scroll"><table><thead><tr><th scope="col">Test</th><th scope="col">Expected result</th><th scope="col">Actual result</th><th scope="col">Status</th></tr></thead><tbody>${rows}</tbody></table></div></section>
      <div class="workspace">${panel('Pilot sign-off','Approver · Warehouse manager',`<div class="card-top"><p>${allTestsPassed() ? 'All acceptance tests are marked as passed.' : 'Pass all acceptance tests to enable approval.'}</p>${badge(state.approval,true)}</div>
        ${canEdit ? `<div class="card-actions"><button type="button" class="button primary" data-action="signoff"${!allTestsPassed() || state.approval === 'Approved' ? ' disabled' : ''}>Record approval</button></div>` : ''}`)}</div>`;
  }

  function reportText() {
    const s = stats();
    const lines = items => items.length ? items.map(item => `• ${item}`).join('\n') : '• None';
    const completed = state.tasks.filter(task => task.status === 'Done').map(task => task.title);
    const active = state.tasks.filter(task => task.status === 'In progress').map(task => `${task.title} (${task.owner})`);
    const blocked = state.tasks.filter(task => task.status === 'Blocked').map(task => `${task.title} (${task.owner})`);
    const issue = s.focus ? `${s.focus.title}\n${s.focus.impact}\nResponse: ${s.focus.response}` : 'No open risks or issues.';
    return `Warehouse pilot · Week 3 update · November 27, 2026

Status: ${s.health} | ${s.done}/${s.tasks} tasks done (${s.percent}%)

Completed
${lines(completed)}

In progress
${lines(active)}

Blocked
${lines(blocked)}

Top risk or issue
${issue}

Decision and next checkpoint
${state.report}`;
  }

  function updatePage() {
    return `${head('Weekly update','Review a stakeholder update generated from your current tracker data.',action('Copy update','copy-update','',true))}
      <section class="panel report"><header class="panel-head"><div><h2>Week 3 status report</h2><p>November 27, 2026 · Portfolio simulation</p></div>${editAction('Edit decision','edit-report')}</header>
      <div class="panel-body" id="report-body">${esc(reportText())}</div></section>`;
  }

  const renderers = {overview, tasks:tasksPage, timeline:timelinePage, risks:risksPage, tests:testsPage, update:updatePage};

  function render() {
    activePage = Object.hasOwn(renderers, location.hash.slice(1)) ? location.hash.slice(1) : 'overview';
    document.querySelectorAll('nav a').forEach(link => {
      if (link.hash === `#${activePage}`) link.setAttribute('aria-current','page');
      else link.removeAttribute('aria-current');
    });
    document.querySelector('#crumb').textContent = pages[activePage];
    role.hidden = !state;
    role.textContent = canEdit ? 'Editor' : 'View only';
    signIn.hidden = !state || signedIn || hostedSignInUrl === 'disabled';
    signIn.textContent = previewEditorUrl ? 'Open local Editor' : 'Sign in to edit';
    signIn.href = previewEditorUrl
      ? `${previewEditorUrl}/${location.hash}`
      : `${hostedSignInUrl || '/signin-with-chatgpt'}?return_to=${encodeURIComponent('/' + location.hash)}`;
    disposeWarehouseView?.();
    view.innerHTML = state ? renderers[activePage]() : loadFailed
      ? `<section class="panel panel-body sync-status"><p>The shared project could not be loaded.</p>${action('Try again','reload-project')}</section>`
      : '<p class="sync-status" role="status">Loading the shared project…</p>';
    const warehouse = view.querySelector('[data-warehouse]');
    disposeWarehouseView = warehouse ? loadWarehouseScene(warehouse) : undefined;
  }

  function input(label, name, value, type = 'text', length = 100) {
    return `<label>${label}<input name="${name}" type="${type}" value="${esc(value)}"${type === 'text' ? ` maxlength="${length}" pattern=".*\\S.*"` : ''} required></label>`;
  }

  function select(label, name, values, selected) {
    return `<label>${label}<select name="${name}" aria-label="${esc(label)}">${options(values,selected)}</select></label>`;
  }

  function textarea(label, name, value, required = false) {
    return `<label>${label}<textarea name="${name}" maxlength="500"${required ? ' required' : ''}>${esc(value)}</textarea></label>`;
  }

  function resetTaskHistory(taskId) {
    historyPage = taskId ? {taskId, before:null, loaded:false, loading:false} : undefined;
    taskHistory.hidden = !taskId;
    taskHistory.open = false;
    historyStatus.textContent = '';
    historyTable.hidden = true;
    historyRows.replaceChildren();
    historyMore.hidden = true;
    historyMore.disabled = false;
  }

  async function loadTaskHistory() {
    const page = historyPage;
    if (!page || page.loading || (page.loaded && !page.before)) return;
    page.loading = true;
    historyMore.disabled = true;
    historyStatus.textContent = 'Loading status history…';
    const query = new URLSearchParams({task:page.taskId});
    if (page.before) query.set('before', page.before);
    try {
      const response = await fetch(`/api/task-history?${query}`, {signal:AbortSignal.timeout(12000)});
      if (!response.ok) throw new Error('History could not be loaded.');
      const {changes, nextBefore} = await response.json();
      if (historyPage !== page) return;
      const rows = changes.map(change => `<tr>
        <td>${badge(change.old_status)}</td>
        <td>${badge(change.new_status)}</td>
        <td><time datetime="${esc(change.saved_at)}">${esc(historyTimeFormat.format(new Date(change.saved_at)))}</time></td>
      </tr>`).join('');
      historyRows.insertAdjacentHTML('beforeend', rows);
      historyTable.hidden = historyRows.rows.length === 0;
      historyStatus.textContent = historyTable.hidden ? 'No status changes recorded yet.' : '';
      historyMore.textContent = 'Load older changes';
      historyMore.hidden = !nextBefore;
      page.before = nextBefore;
      page.loaded = true;
    } catch {
      if (historyPage !== page) return;
      historyStatus.textContent = 'Status history could not be loaded.';
      historyMore.textContent = 'Try again';
      historyMore.hidden = false;
    } finally {
      page.loading = false;
      if (historyPage === page) historyMore.disabled = false;
    }
  }

  function editor(title, markup, onSave, {label = 'Save changes', taskId} = {}) {
    document.querySelector('#editor-title').textContent = title;
    fields.innerHTML = markup;
    fields.disabled = !canEdit;
    saveButton.hidden = !canEdit;
    saveButton.disabled = false;
    saveButton.textContent = label;
    cancelButton.textContent = canEdit ? 'Cancel' : 'Close';
    feedback.hidden = true;
    resetTaskHistory(taskId);
    saveEditor = onSave;
    dialog.showModal();
  }

  function openTask(id) {
    const existing = state.tasks.find(task => task.id === id);
    if (!existing && (!canEdit || id)) return;
    const item = existing || {id:nextId(state.tasks,'WPT-',3), title:'', owner:'Project', week:3, due:'2026-11-27', status:'To do', dependency:'', notes:''};
    const dependencies = state.tasks.filter(task => {
      let current = task;
      while (current) {
        if (current.id === item.id) return false;
        current = state.tasks.find(candidate => candidate.id === current.dependency);
      }
      return true;
    }).map(task => [task.id, `${task.id} · ${task.title}`]);
    editor(existing ? `${canEdit ? 'Edit ' : ''}${id}` : 'Add task',
      input('Task title','title',item.title) +
      `<div class="field-row">${select('Owner','owner',teams,item.owner)}${select('Status','status',statuses,item.status)}</div>` +
      `<div class="field-row">${input('Due date','due',item.due,'date')}${select('Milestone','week',weeks.map(week => [week.number, `Week ${week.number} · ${week.title}`]),item.week)}</div>` +
      select('Depends on','dependency',[['','None'],...dependencies],item.dependency) +
      textarea('Notes','notes',item.notes), (draft, data) => {
        const updated = {...item,...data,week:Number(data.week)};
        if (existing) Object.assign(draft.tasks.find(task => task.id === id), updated);
        else draft.tasks.push(updated);
        return existing ? 'Task updated.' : 'Task added.';
      }, {taskId:existing?.id});
  }

  function nextId(items, prefix, width) {
    const ids = new Set(items.map(item => item.id));
    let index = items.length + 1;
    let id = prefix + String(index).padStart(width,'0');
    while (ids.has(id)) id = prefix + String(++index).padStart(width,'0');
    return id;
  }

  function openRisk(id) {
    if (!canEdit) return;
    const existing = state.risks.find(risk => risk.id === id);
    const item = existing || {id:nextId(state.risks,'R-',2), type:'Risk', title:'', owner:'Project', severity:'Medium', status:'Open', impact:'', response:''};
    editor(existing ? `Edit ${id}` : 'Add risk or issue',
      input('Title','title',item.title) +
      `<div class="field-row">${select('Type','type',['Risk','Issue'],item.type)}${select('Owner','owner',teams,item.owner)}</div>` +
      `<div class="field-row">${select('Severity','severity',severities,item.severity)}${select('Status','status',riskStatuses,item.status)}</div>` +
      textarea('Impact','impact',item.impact,true) +
      textarea('Response','response',item.response,true), (draft, data) => {
        if (existing) Object.assign(draft.risks.find(risk => risk.id === id),data);
        else draft.risks.push({...item,...data});
        return existing ? 'Risk log updated.' : 'Entry added.';
      });
  }

  function openTest(id) {
    const test = state.tests.find(item => item.id === id);
    if (!test) return;
    editor(`${canEdit ? 'Update ' : ''}${id}`, `<p>${esc(test.title)}</p><p>${esc(test.expected)}</p>` +
      select('Status','status',testStatuses,test.status) +
      textarea('Actual result','actual',test.actual), (draft, data) => {
        Object.assign(draft.tests.find(test => test.id === id),data);
        if (!allTestsPassed(draft)) draft.approval = 'Pending';
        return 'Test result saved.';
      });
  }

  function openReport() {
    if (!canEdit) return;
    editor('Edit decision and next checkpoint',textarea('Decision and next checkpoint','report',state.report,true), (draft, data) => {
      draft.report = data.report;
      return 'Weekly update saved.';
    });
  }

  function importBrowserCopy() {
    const saved = readBrowserCopy();
    if (!saved) return;
    editor('Publish browser copy',
      `<p>This browser has ${saved.tasks.length} tasks, ${saved.risks.length} risk entries, and ${saved.tests.length} tests. Publishing replaces the shared sample with this copy. Anyone who opens the link will be able to read it.</p>`,
      draft => {
        Object.assign(draft, {tasks:saved.tasks, risks:saved.risks, tests:saved.tests, report:saved.report, approval:saved.approval});
        return 'Browser copy published.';
      },
      {label:'Publish browser copy'});
  }

  async function copyReport() {
    try {
      await navigator.clipboard.writeText(reportText());
      notify('Weekly update copied.');
    } catch {
      const range = document.createRange();
      range.selectNodeContents(document.querySelector('#report-body'));
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      notify('Update selected. Press Ctrl+C or use your browser’s Copy command.');
    }
  }

  const handlers = {
    'reload-project':loadProject,
    'import-browser':importBrowserCopy,
    'select-sensor':selectSensor,
    'add-task':openTask,
    'edit-task':openTask,
    'add-risk':openRisk,
    'edit-risk':openRisk,
    'edit-test':openTest,
    'edit-report':openReport,
    'copy-update':copyReport,
    'close':() => { if (!saving) dialog.close(); },
    'signoff':() => {
      if (!canEdit || saving || !allTestsPassed()) return;
      saveProject({...state, approval:'Approved'},'Pilot approval recorded.');
    }
  };

  document.addEventListener('click', event => {
    const button = event.target.closest('button[data-action]');
    if (button) handlers[button.dataset.action]?.(button.dataset.id);
  });

  form.addEventListener('input', event => {
    event.target.setCustomValidity?.('');
    if (event.target.name === 'status') form.elements.namedItem('actual')?.setCustomValidity('');
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (!canEdit || saving || reloadAfterClose) return;
    const data = Object.fromEntries(Array.from(new FormData(form), ([name,value]) => [name,value.trim()]));
    const blank = Array.from(form.elements).find(field => field.required && !data[field.name]);
    if (blank) {
      blank.setCustomValidity('Enter a value.');
      blank.reportValidity();
      return;
    }
    if ((data.status === 'Pass' || data.status === 'Fail') && !data.actual) {
      const result = form.elements.namedItem('actual');
      result.setCustomValidity('Enter the observed result for this test.');
      result.reportValidity();
      return;
    }
    const draft = structuredClone(state);
    const message = saveEditor(draft,data);
    saveProject(draft,message);
  });

  dialog.addEventListener('cancel', event => {
    if (saving) event.preventDefault();
  });
  dialog.addEventListener('close', () => {
    resetTaskHistory();
    if (!reloadAfterClose) return;
    reloadAfterClose = false;
    loadProject();
  });

  taskHistory.addEventListener('toggle', () => {
    if (taskHistory.open && !historyPage?.loaded) loadTaskHistory();
  });
  historyMore.addEventListener('click', loadTaskHistory);

  view.addEventListener('input', event => {
    if (event.target.id !== 'search') return;
    filters.search = event.target.value;
    document.querySelector('#task-rows').innerHTML = taskTableBody();
  });

  view.addEventListener('change', event => {
    const key = {'status-filter':'status','owner-filter':'owner'}[event.target.id];
    if (!key) return;
    filters[key] = event.target.value;
    document.querySelector('#task-rows').innerHTML = taskTableBody();
  });

  window.addEventListener('hashchange', () => {
    render();
    view.focus({preventScroll:true});
    window.scrollTo(0,0);
  });

  render();
  loadProject();
  function refreshVisibleProject() {
    if (!document.hidden) loadProject();
  }
  document.addEventListener('visibilitychange', refreshVisibleProject);
  setInterval(refreshVisibleProject, 30000);
})();


