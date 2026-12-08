import QrScanner from '/vendor/qr-scanner.min.js';

const byId = (id) => document.getElementById(id);
const state = { assets: [], employees: [], returns: [], assetTag: null };
const statusNames = {
  available: 'Available', assigned: 'Assigned', returned: 'Returned', overdue: 'Overdue',
  'due-soon': 'Due soon', scheduled: 'Scheduled', unscheduled: 'No due date'
};
const formatDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const formatDay = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
const formatTime = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' });
const formatDueDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' });
const formatOfficeDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata' });
const scanDialog = byId('scan-dialog');
const assetDialog = byId('asset-dialog');
const video = byId('camera');
let scanner;
let lookingUp = false;
let saving = false;
let opening = 0;

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
}

function icon(name) {
  return `<svg class="icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;
}

function badge(status) {
  return `<span class="pill ${escapeHtml(status)}">${statusNames[status]}</span>`;
}

function date(value) {
  return value ? formatDate.format(new Date(value)) : '—';
}

function notice(id, message = '', error = false) {
  const element = byId(id);
  element.textContent = message;
  element.hidden = !message;
  element.classList.toggle('error', error);
}

async function api(path, body) {
  const options = body === undefined ? {} : {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  };
  const response = await fetch('/api' + path, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.message || 'Request failed.');
  return data;
}

function dueDate(value) {
  return value ? formatDueDate.format(new Date(value + 'T00:00:00Z')) : '—';
}

function tableDate(value) {
  if (!value) return '<span class="muted">—</span>';
  const timestamp = new Date(value);
  return `<time class="table-date" datetime="${timestamp.toISOString()}">${formatDay.format(timestamp)}
    <small>${formatTime.format(timestamp)}</small></time>`;
}

function deviceLink(asset) {
  return `<a class="asset-link" href="#inventory" data-asset="${escapeHtml(asset.tag)}">
    <span class="device-icon">${icon(asset.category === 'Laptop' ? 'laptop' : 'box')}</span>
    <span>${escapeHtml(asset.model)}<small class="asset-tag">${escapeHtml(asset.tag)}${asset.category ? ' / ' + escapeHtml(asset.category) : ''}</small></span>
  </a>`;
}

function renderAssets() {
  const term = byId('search').value.trim().toLowerCase();
  const filter = byId('status-filter').value;
  const assigned = state.assets.filter((asset) => asset.status === 'assigned').length;
  byId('count-total').textContent = state.assets.length;
  byId('count-assigned').textContent = assigned;
  byId('count-available').textContent = state.assets.length - assigned;

  const filtered = state.assets.filter((asset) => {
    const searchable = [asset.tag, asset.model, asset.category, asset.employee].join(' ').toLowerCase();
    return (!filter || asset.status === filter) && searchable.includes(term);
  });

  byId('asset-rows').innerHTML = filtered.map((asset) => `
    <tr>
      <td>${deviceLink(asset)}</td>
      <td>${badge(asset.status)}</td>
      <td>${asset.employee ? `<span class="person-name">${escapeHtml(asset.employee)}</span><small class="secondary-data">${escapeHtml(asset.team)}</small>` : '<span class="muted">—</span>'}</td>
      <td>${tableDate(asset.last_activity)}</td>
      <td><a class="icon-button" href="#inventory" data-asset="${escapeHtml(asset.tag)}" aria-label="Open ${escapeHtml(asset.tag)}">${icon('next')}</a></td>
    </tr>`).join('') || '<tr><td colspan="5">No equipment matches these filters.</td></tr>';
  byId('asset-count').textContent = `${filtered.length} of ${state.assets.length} assets`;
}

async function loadInventory() {
  try {
    state.assets = await api('/assets');
    renderAssets();
  } catch (err) {
    byId('asset-rows').innerHTML = '<tr><td colspan="5">Inventory unavailable. Refresh to try again.</td></tr>';
    notice('inventory-notice', err.message, true);
  }
}

function renderReturns() {
  const filter = byId('return-filter').value;
  const loans = state.returns.filter((loan) => !filter || loan.return_status === filter);
  byId('returns-overdue').textContent = state.returns.filter(({ return_status }) => return_status === 'overdue').length;
  byId('returns-soon').textContent = state.returns.filter(({ return_status }) => return_status === 'due-soon').length;
  byId('returns-total').textContent = state.returns.length;
  byId('return-rows').innerHTML = loans.map((loan) => `
    <tr>
      <td>${deviceLink(loan)}<span class="mobile-due">${loan.due_on ? 'Due ' + dueDate(loan.due_on) : 'No due date'}</span></td>
      <td>${badge(loan.return_status)}</td>
      <td><span class="person-name">${escapeHtml(loan.employee)}</span><small class="secondary-data">${escapeHtml(loan.team)}</small></td>
      <td>${dueDate(loan.due_on)}</td>
      <td><a class="icon-button" href="#returns" data-asset="${escapeHtml(loan.tag)}" aria-label="Open loan ${escapeHtml(loan.tag)}">${icon('next')}</a></td>
    </tr>`).join('') || '<tr><td colspan="5">No loans match this return status.</td></tr>';
  byId('return-count').textContent = `${loans.length} of ${state.returns.length} open loans`;
}

async function loadReturns() {
  try {
    state.returns = await api('/returns');
    renderReturns();
    notice('returns-notice');
  } catch (err) {
    byId('return-rows').innerHTML = '<tr><td colspan="5">Return queue unavailable.</td></tr>';
    notice('returns-notice', err.message, true);
  }
}

async function loadActivity() {
  const refresh = byId('refresh-history');
  refresh.disabled = true;
  try {
    const events = await api('/activity');
    byId('activity-rows').innerHTML = events.map((event) => `
      <tr>
        <td>${badge(event.action)}</td>
        <td>${deviceLink(event)}</td>
        <td>${escapeHtml(event.employee)}</td>
        <td>${escapeHtml(event.actor)}</td>
        <td>${tableDate(event.occurred_at)}</td>
      </tr>`).join('') || '<tr><td colspan="5">Assignments and returns will appear here.</td></tr>';
    notice('activity-notice');
  } catch (err) {
    notice('activity-notice', err.message, true);
  } finally {
    refresh.disabled = false;
  }
}

function renderRecord({ asset, history }) {
  const content = byId('asset-content');
  const openPanels = [...content.querySelectorAll('details[open]')].map((panel) => panel.id);
  byId('asset-title').textContent = asset.model;
  const employeeOptions = state.employees.map((employee) =>
    `<option value="${employee.id}">${escapeHtml(employee.name)} / ${escapeHtml(employee.team)}</option>`).join('');
  const action = asset.status === 'available' ? `
    <form id="assignment-form" class="assignment" data-action="assign">
      <label for="employee">Employee (required)</label>
      <select id="employee" required><option value="">Choose an employee</option>${employeeOptions}</select>
      <label for="due-on">Return by</label>
      <input type="date" id="due-on" min="${formatOfficeDate.format(new Date())}" aria-describedby="due-on-help">
      <p id="due-on-help">Leave blank for a 14-day loan.</p>
      <button class="btn btn-primary">Assign device</button>
    </form>` : `
    <form id="assignment-form" class="assignment" data-action="return">
      <p>Returning this device makes it available for another checkout.</p>
      <div class="loan-actions">
        <button class="btn btn-primary">Return device</button>
        <button type="button" id="copy-follow-up" class="btn btn-outline-secondary">Copy follow-up</button>
      </div>
    </form>`;
  const tag = escapeHtml(asset.tag);
  const qrUrl = '/api/assets/' + encodeURIComponent(asset.tag) + '/qr';
  content.innerHTML = `
    <dl class="meta">
      <div><dt>Asset tag</dt><dd>${tag}</dd></div>
      <div><dt>Status</dt><dd>${badge(asset.status)}</dd></div>
      <div><dt>Assigned to</dt><dd>${escapeHtml(asset.employee || '—')}</dd></div>
      <div><dt>Return location</dt><dd>${escapeHtml(asset.location)}</dd></div>
      ${asset.status === 'assigned' ? `<div><dt>Return by</dt><dd>${dueDate(asset.due_on)}</dd></div>
      <div><dt>Loan status</dt><dd>${badge(asset.return_status)}</dd></div>` : ''}
    </dl>
    ${action}
    <details class="asset-extra" id="label-panel">
      <summary>QR label</summary>
      <div class="label-preview">
        <img src="${qrUrl}" alt="QR label for ${tag}" width="116" height="116" loading="lazy">
        <a class="btn btn-outline-secondary" href="${qrUrl}" download="${tag}.png">Download label</a>
      </div>
    </details>
    <details class="asset-extra" id="device-history">
      <summary>Device history (${history.length})</summary>
      ${history.length ? `<ol class="history">${history.map((event) =>
        `<li><strong>${statusNames[event.action]}</strong> · ${escapeHtml(event.employee)}<span>${date(event.occurred_at)} · ${escapeHtml(event.actor)}</span></li>`
      ).join('')}</ol>` : '<p>No assignments or returns yet.</p>'}
    </details>`;
  for (const id of openPanels) byId(id).open = true;
  byId('assignment-form').addEventListener('submit', changeAssignment);
  byId('copy-follow-up')?.addEventListener('click', () => copyFollowUp(asset));
}

async function copyFollowUp(asset) {
  const assetName = `${asset.model} (${asset.tag})`;
  const timing = asset.due_on ? ` The scheduled return date is ${dueDate(asset.due_on)}.` : '';
  const message = `Hi ${asset.employee}, I'm following up about ${assetName}.${timing} Please return it to ${asset.location} or let IT know if you still need it. Thanks!`;
  try {
    await navigator.clipboard.writeText(message);
    notice('asset-notice', 'Follow-up copied.');
  } catch {
    notice('asset-notice', message);
  }
}

async function loadRecord(tag) {
  const [record, employees] = await Promise.all([api('/assets/' + encodeURIComponent(tag)), api('/employees')]);
  state.employees = employees;
  return record;
}

async function openAsset(tag) {
  const request = ++opening;
  try {
    const record = await loadRecord(tag);
    if (request !== opening) return;
    if (scanDialog.open) {
      stopCamera();
      scanDialog.close();
    }
    state.assetTag = record.asset.tag;
    byId('asset-content').replaceChildren();
    renderRecord(record);
    notice('asset-notice');
    if (!assetDialog.open) assetDialog.showModal();
  } catch (err) {
    if (request !== opening) return;
    const visibleNotice = {
      '#activity': 'activity-notice', '#returns': 'returns-notice'
    }[location.hash] || 'inventory-notice';
    notice(scanDialog.open ? 'scan-notice' : visibleNotice, err.message, true);
  }
}

async function changeAssignment(event) {
  event.preventDefault();
  if (saving) return;
  const form = event.currentTarget;
  const action = form.dataset.action;
  const submit = form.querySelector('button');
  const tag = state.assetTag;
  const body = action === 'assign' ? {
    employeeId: Number(byId('employee').value), dueOn: byId('due-on').value || null
  } : {};
  saving = true;
  submit.disabled = true;
  assetDialog.setAttribute('aria-busy', 'true');
  let message;
  let error = false;
  try {
    message = (await api('/assets/' + encodeURIComponent(tag) + '/' + action, body)).message;
  } catch (err) {
    message = err.message;
    error = true;
  }
  try {
    const record = await loadRecord(tag);
    if (assetDialog.open && state.assetTag === tag) {
      renderRecord(record);
      byId('assignment-form').querySelector('button').focus();
    }
  } catch {
    if (!error) message += ' Reopen the device to see the updated record.';
  } finally {
    if (assetDialog.open && state.assetTag === tag) notice('asset-notice', message, error);
    saving = false;
    submit.disabled = false;
    assetDialog.removeAttribute('aria-busy');
    void loadInventory();
    if (location.hash === '#activity') void loadActivity();
    if (location.hash === '#returns') void loadReturns();
  }
}

function stopCamera() {
  scanner?.destroy();
  scanner = undefined;
  video.hidden = true;
  byId('start-camera').hidden = false;
  byId('start-camera').disabled = false;
}

async function lookup(value) {
  if (lookingUp || !scanDialog.open) return;
  const tag = value.trim().toUpperCase();
  if (!/^IT-[0-9]{4}$/.test(tag)) {
    notice('scan-notice', 'This is not an asset label. Enter a tag like IT-1001.', true);
    return;
  }
  lookingUp = true;
  stopCamera();
  notice('scan-notice', 'Looking up ' + tag + '…');
  try {
    await openAsset(tag);
  } finally {
    lookingUp = false;
  }
}

byId('scan-open').addEventListener('click', () => {
  notice('scan-notice');
  byId('lookup-form').reset();
  scanDialog.showModal();
});
scanDialog.querySelector('form[method=dialog]').addEventListener('submit', () => { ++opening; stopCamera(); });
scanDialog.addEventListener('cancel', () => { ++opening; stopCamera(); });
scanDialog.addEventListener('close', () => {
  if (!scanDialog.open) stopCamera();
});
byId('lookup-form').addEventListener('submit', (event) => {
  event.preventDefault();
  void lookup(byId('asset-tag').value);
});
byId('start-camera').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  notice('scan-notice');
  video.hidden = false;
  const instance = new QrScanner(video, (result) => void lookup(result.data), {
    returnDetailedScanResult: true,
    maxScansPerSecond: 8
  });
  scanner = instance;
  try {
    await instance.start();
    if (instance === scanner) button.hidden = true;
  } catch {
    if (instance !== scanner) return;
    stopCamera();
    notice('scan-notice', 'Camera unavailable. Upload a QR image or enter the asset tag.', true);
  }
});
byId('choose-image').addEventListener('click', () => byId('qr-image').click());
byId('qr-image').addEventListener('change', async (event) => {
  const input = event.currentTarget;
  const file = input.files[0];
  input.value = '';
  if (!file) return;
  stopCamera();
  notice('scan-notice', 'Reading QR image…');
  const request = opening;
  try {
    const result = await QrScanner.scanImage(file, { returnDetailedScanResult: true, alsoTryWithoutScanRegion: true });
    if (request === opening) await lookup(result.data);
  } catch {
    if (request === opening && scanDialog.open) notice('scan-notice', 'No QR code found. Try a clearer image or enter the tag.', true);
  }
});

function navigate() {
  const views = {
    inventory: { title: 'Inventory', load: loadInventory },
    returns: { title: 'Return queue', load: loadReturns },
    activity: { title: 'Audit history', load: loadActivity }
  };
  const target = location.hash.slice(1);
  const active = Object.hasOwn(views, target) ? target : 'inventory';
  for (const name of Object.keys(views)) {
    byId(name).hidden = name !== active;
    const link = byId('nav-' + name);
    if (name === active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  document.title = views[active].title + ' | IT Asset Checkout';
  void views[active].load();
}

document.addEventListener('click', (event) => {
  const link = event.target.closest('[data-asset]');
  if (!link) return;
  event.preventDefault();
  void openAsset(link.dataset.asset);
});
byId('search').addEventListener('input', renderAssets);
byId('status-filter').addEventListener('change', renderAssets);
byId('refresh-history').addEventListener('click', loadActivity);
byId('return-filter').addEventListener('change', renderReturns);
window.addEventListener('hashchange', navigate);
navigate();
