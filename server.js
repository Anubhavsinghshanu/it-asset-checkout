import express from 'express';
import { installTechnicianAuth } from './technician-auth.js';
import pg from 'pg';
import QRCode from 'qrcode';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const localPath = (name) => fileURLToPath(new URL(name, import.meta.url));
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000, options: '-c timezone=Asia/Kolkata' });
const app = express();
const actor = 'Demo technician';
const validTag = /^IT-[0-9]{4}$/;

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'no-referrer');
  if (req.path.startsWith('/api/')) res.set('Cache-Control', 'no-store');
  next();
});
app.use('/api', (req, _res, next) => {
  if (req.method === 'POST' && !req.is('application/json')) {
    return next(new RequestError(415, 'Send a JSON request.'));
  }
  next();
});
app.use(express.json({ limit: '8kb' }));
installTechnicianAuth(app, localPath);
app.use('/vendor/bootstrap.css', (_req, res) => res.sendFile(localPath('./node_modules/bootstrap/dist/css/bootstrap.min.css')));
for (const file of ['qr-scanner.min.js', 'qr-scanner-worker.min.js']) {
  app.get('/vendor/' + file, (_req, res) => res.sendFile(localPath('./node_modules/qr-scanner/' + file)));
}
app.get('/', (_req, res) => res.sendFile(localPath('./public/welcome/index.html')));
app.use(express.static(localPath('./public')));

const assetFields = `
  SELECT a.tag, a.model, a.category, a.location,
         CASE WHEN x.id IS NULL THEN 'available' ELSE 'assigned' END AS status,
         e.name AS employee, e.team, x.due_on::text AS due_on,
         CASE
           WHEN x.id IS NULL THEN NULL
           WHEN x.due_on IS NULL THEN 'unscheduled'
           WHEN x.due_on < CURRENT_DATE THEN 'overdue'
           WHEN x.due_on <= CURRENT_DATE + 7 THEN 'due-soon'
           ELSE 'scheduled'
         END AS return_status,
         last_event.occurred_at AS last_activity
  FROM assets a
  LEFT JOIN assignments x ON x.asset_tag = a.tag AND x.returned_at IS NULL
  LEFT JOIN employees e ON e.id = x.employee_id
  LEFT JOIN LATERAL (
    SELECT v.occurred_at FROM audit_events v
    JOIN assignments h ON h.id = v.assignment_id
    WHERE h.asset_tag = a.tag ORDER BY v.occurred_at DESC, v.id DESC LIMIT 1
  ) last_event ON true`;

const auditFields = `
  SELECT v.id, v.action, v.actor, v.occurred_at, a.asset_tag AS tag, d.model, e.name AS employee
  FROM audit_events v
  JOIN assignments a ON a.id = v.assignment_id
  JOIN assets d ON d.tag = a.asset_tag
  JOIN employees e ON e.id = a.employee_id`;

app.param('tag', (req, _res, next, tag) => {
  req.assetTag = tag.toUpperCase();
  next(validTag.test(req.assetTag) ? undefined : new RequestError(400, 'Enter an asset tag like IT-1001.'));
});

app.get('/api/health', async (_req, res) => {
  await pool.query('SELECT 1');
  res.json({ status: 'ok' });
});

app.get('/api/assets', async (_req, res) => {
  const result = await pool.query(assetFields + ' ORDER BY a.tag');
  res.json(result.rows);
});

app.get('/api/returns', async (_req, res) => {
  const result = await pool.query(assetFields + ' WHERE x.id IS NOT NULL ORDER BY x.due_on NULLS LAST, a.tag');
  res.json(result.rows);
});

app.get('/api/employees', async (_req, res) => {
  const result = await pool.query('SELECT id, name, team FROM employees ORDER BY name');
  res.json(result.rows);
});

app.get('/api/activity', async (_req, res) => {
  const result = await pool.query(auditFields + ' ORDER BY v.occurred_at DESC, v.id DESC LIMIT 100');
  res.json(result.rows);
});

app.get('/api/assets/:tag', async (req, res) => {
  const asset = (await pool.query(assetFields + ' WHERE a.tag = $1', [req.assetTag])).rows[0];
  if (!asset) throw new RequestError(404, 'Asset not found.');
  const history = await pool.query(auditFields + ' WHERE a.asset_tag = $1 ORDER BY v.occurred_at DESC, v.id DESC', [req.assetTag]);
  res.json({ asset, history: history.rows });
});

app.get('/api/assets/:tag/qr', async (req, res) => {
  const result = await pool.query('SELECT tag FROM assets WHERE tag = $1', [req.assetTag]);
  if (!result.rowCount) throw new RequestError(404, 'Asset not found.');
  const png = await QRCode.toBuffer(req.assetTag, { type: 'png', width: 320, margin: 3 });
  res.type('png').send(png);
});

async function changeAssignment(tag, action, employeeId, dueOn) {
  const database = await pool.connect();
  try {
    await database.query('BEGIN');
    // One transaction at a time can change this asset. The unique index also protects the invariant.
    const asset = await database.query('SELECT tag FROM assets WHERE tag = $1 FOR UPDATE', [tag]);
    if (!asset.rowCount) throw new RequestError(404, 'Asset not found.');
    const active = (await database.query(
      'SELECT id FROM assignments WHERE asset_tag = $1 AND returned_at IS NULL', [tag]
    )).rows[0];

    let assignment;
    if (action === 'assigned') {
      if (active) throw new RequestError(409, 'This asset is already assigned. Return it before assigning it again.');
      const employee = await database.query('SELECT id FROM employees WHERE id = $1', [employeeId]);
      if (!employee.rowCount) throw new RequestError(404, 'Employee not found.');
      assignment = (await database.query(
        `INSERT INTO assignments (asset_tag, employee_id, assigned_at, due_on)
         SELECT $1, $2, clock_timestamp(), COALESCE($3::date, CURRENT_DATE + 14)
         WHERE $3::date IS NULL OR $3::date >= CURRENT_DATE
         RETURNING id`,
        [tag, employeeId, dueOn]
      )).rows[0];
      if (!assignment) throw new RequestError(400, 'Choose today or a future return date.');
    } else {
      if (!active) throw new RequestError(409, 'This asset is already available.');
      assignment = (await database.query(
        'UPDATE assignments SET returned_at = clock_timestamp() WHERE id = $1 RETURNING id',
        [active.id]
      )).rows[0];
    }

    await database.query(
      `INSERT INTO audit_events (assignment_id, action, actor, occurred_at)
       SELECT id, $2, $3, COALESCE(returned_at, assigned_at) FROM assignments WHERE id = $1`,
      [assignment.id, action, actor]
    );
    await database.query('COMMIT');
  } catch (err) {
    await database.query('ROLLBACK');
    throw err;
  } finally {
    database.release();
  }
}

function validDueDate(value) {
  if (typeof value !== 'string' || !/^20[0-9]{2}-[0-9]{2}-[0-9]{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

app.post('/api/assets/:tag/assign', async (req, res) => {
  const { employeeId, dueOn = null } = req.body ?? {};
  if (!Number.isInteger(employeeId) || employeeId < 1 || employeeId > 2147483647) {
    throw new RequestError(400, 'Select an employee.');
  }
  if (dueOn !== null && !validDueDate(dueOn)) {
    throw new RequestError(400, 'Enter a valid return date.');
  }
  await changeAssignment(req.assetTag, 'assigned', employeeId, dueOn);
  res.status(201).json({ message: 'Asset assigned.' });
});

app.post('/api/assets/:tag/return', async (req, res) => {
  await changeAssignment(req.assetTag, 'returned');
  res.json({ message: 'Asset returned.' });
});

app.use('/api', (_req, _res, next) => next(new RequestError(404, 'Endpoint not found.')));
app.use((err, _req, res, _next) => {
  if (err instanceof RequestError) return res.status(err.status).json({ message: err.message });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ message: 'Invalid JSON.' });
  if (err.type === 'entity.too.large') return res.status(413).json({ message: 'Request is too large.' });
  console.error(err);
  res.status(500).json({ message: 'The portal could not complete the request. Try again.' });
});

await pool.query(await readFile(localPath('./db/schema.sql'), 'utf8'));
const server = app.listen(Number(process.env.PORT ?? 3000), process.env.HOST ?? '127.0.0.1', () => {
  console.log(`IT Asset Checkout Portal listening on port ${server.address().port}`);
});
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => server.close(() => void pool.end()));
}
