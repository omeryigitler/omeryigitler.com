// Admin operations on one project. Backups and idempotency receipts stay server-only.
const { failure } = require('./studio-policy');
const { recordId, clientLinks } = require('./studio-intake');
const editable = ['projectName', 'name', 'description', 'requests', 'dueDate', 'deliveryDate', 'studio'];
const studioKeys = ['brief', 'goals', 'audience', 'tone', 'keywords', 'content', 'references', 'sitemap', 'notes',
  'assets', 'handover', 'accounts', 'maintenance', 'template', 'launch'];
const pick = (obj, keys) => Object.fromEntries(keys.filter(k => Object.hasOwn(obj, k)).map(k => [k, obj[k]]));
const stamp = snap => String(snap.updateTime.seconds) + '.' + snap.updateTime.nanoseconds;
const clean = value => typeof value === 'string' ? value.trim() : '';

function calendarDate(value, today = '') {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value < '0001-01-01' ||
      !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value || (today && value > today))
    throw failure('invalid_date', 'Check the recorded date.', 400);
  return value;
}

function safeStudio(value, depth = 0) {
  if (value === null || typeof value === 'boolean' || Number.isSafeInteger(value)) return value;
  if (typeof value === 'string' && value.length <= 16000) return value;
  if (!value || typeof value !== 'object' || Array.isArray(value) || depth >= 4)
    throw failure('invalid_studio', 'Check the project details.', 400);
  return Object.fromEntries(Object.entries(value).map(([k, v]) => {
    if (!/^[a-zA-Z][a-zA-Z0-9_-]{0,60}$/.test(k) || /password|secret|token|api[_-]?key|credential|private[_-]?key|constructor|prototype/i.test(k))
      throw failure('invalid_field', 'Unsupported project field.', 400);
    if (k === 'reference' && (typeof v !== 'string' || v.length > 200 || /[@?&#=\\\x00-\x1f\x7f]/.test(v) ||
        (v.includes(':') && !/^https?:\/\//i.test(v)) || /^[A-Za-z0-9_+-]{32,}$/.test(v) ||
        /(?:gh[pousr]_|github_pat_|sk_(?:live|test)_|sk-|AIza|eyJ)[A-Za-z0-9_-]{12,}/.test(v)))
      throw failure('invalid_field', 'Use a public service name, ID or clean URL.', 400);
    return [k, safeStudio(v, depth + 1)];
  }));
}

async function create(body, actor, db, serverTime, now) {
  if (!/^[a-f0-9-]{36}$/.test(body.requestId || '') || typeof body.requestId !== 'string' ||
      (body.newClient === true) === Boolean(body.clientId)) throw failure('invalid_choice', 'Select a client or choose New client.', 400);
  const title = clean(body.projectName);
  const name = clean(body.clientName);
  const email = clean(body.clientEmail).toLowerCase();
  if (!title || title.length > 200 || name.length > 200 || email.length > 254 ||
      (body.newClient === true && (!name || (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)))) ||
      !['active', 'pending', 'completed'].includes(body.status) || !['EUR','TRY'].includes(body.currency))
    throw failure('invalid_project', 'Check the project name, client, currency and status.', 400);
  const studio = safeStudio(pick(body.studio || {}, studioKeys));
  const dueDate = body.dueDate ? calendarDate(body.dueDate) : null;
  const receipt = db.collection('studio_project_requests').doc(body.requestId);
  const clients = db.collection('clients');
  const customer = body.clientId ? clients.doc(recordId(body.clientId)) : clients.doc();
  const project = db.collection('projects').doc();
  return db.runTransaction(async tx => {
    const saved = (await tx.get(receipt)).data();
    if (saved) {
      if (saved.actorId !== actor.id) throw failure('request_conflict', 'Reopen the project form.');
      const existing = (await tx.get(db.collection('projects').doc(saved.projectId))).data();
      if (!existing || existing.trashedAt) throw failure('project_missing', 'Check the project trash.');
      return { projectId: saved.projectId, clientName: existing.clientName, clientEmail: existing.clientEmail };
    }
    const client = body.clientId ? (await tx.get(customer)).data() : { name, email };
    if (!client || (!client.name && !client.email)) throw failure('missing_client', 'Select an available client.', 404);
    if (!body.clientId && body.allowSeparate !== true) {
      const match = await tx.get(clients.where(email ? 'email' : 'name', '==', email || name).limit(1));
      if (!match.empty) throw failure('duplicate_client', 'A client matches these details. Choose the existing client or confirm a separate record.');
    }
    const identity = { clientId: customer.id, clientName: client.name || '', clientEmail: client.email || '' };
    // Keep the legacy PR-YYYY-NNN sequence exclusively numeric.
    const number = 'PM-' + new Date(now).getUTCFullYear() + '-' + project.id.slice(0, 8).toUpperCase();
    tx.set(customer, { ...(body.clientId ? {} : { name, email, createdAt: serverTime, messageIds: [], quoteIds: [], totalMessages: 0, totalQuotes: 0 }),
      ...clientLinks(client, { project: project.id }), lastContactDate: serverTime }, { merge: true });
    tx.set(project, { ...identity, name: title, projectName: title, projectNumber: number, status: body.status, dueDate,
      studio, currency: body.currency, country: body.currency === 'EUR' ? 'MT' : 'TR', description: clean(body.description),
      budget: 0, progress: 0, workflowStage: 'lead', finalApproved: false, autoPipeline: false,
      workflowHistory: [{ stage: 'lead', source: 'manual', at: new Date(now).toISOString() }],
      createdAt: serverTime, lastUpdated: serverTime });
    tx.set(receipt, { actorId: actor.id, projectId: project.id, at: serverTime });
    tx.set(db.collection('studio_audit').doc(), { actorId: actor.id, targetId: project.id, action: 'project_created', at: serverTime });
    return { projectId: project.id, ...identity };
  });
}

function updateExpenses(project, body, now) {
  const prior = project.expenses || { version: 0, entries: [] };
  const currency = project.settlement?.currency || project.currency || 'TRY';
  if (!['EUR','TRY'].includes(currency) || body.currency !== currency || (prior.currency && prior.currency !== currency) ||
      body.version !== prior.version) throw failure('stale_costs', 'Costs or currency changed. Reopen this project.');
  const entries = prior.entries.slice();
  const at = new Date(now).toISOString();
  if (body.operation === 'void-cost') {
    const index = entries.findIndex(entry => entry.id === body.entryId);
    if (index < 0 || entries[index].voidedAt) throw failure('missing_cost', 'Cost unavailable.');
    entries[index] = { ...entries[index], voidedAt: at };
  } else {
    if (entries.length >= 400 || !Number.isSafeInteger(body.amount) || body.amount <= 0 || body.amount > 999999999999 ||
        !['Domain','Hosting','Software','Contractor','Other'].includes(body.category) || clean(body.note).length > 160)
      throw failure('invalid_cost', 'Check the cost category, amount and note.', 400);
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Malta' }).format(new Date(now));
    entries.push({ id: String(prior.version + 1), category: body.category, amount: body.amount, note: clean(body.note),
      date: calendarDate(body.date, today), recordedAt: at });
  }
  return { currency, entries, version: prior.version + 1 };
}

function backupFields(data) {
  const fields = pick(data, editable);
  fields.studio = pick(data.studio || {}, studioKeys);
  return fields;
}

async function run(body, actor, backend, now = Date.now()) {
  if (!actor?.id || actor.role !== 'admin' || actor.source !== 'gateway')
    throw failure('authentication_required', 'Gateway admin session required.', 401);
  const op = body?.operation;
  if (!['create','trash','restore','add-cost','void-cost','backup','backups','recover'].includes(op))
    throw failure('invalid_operation', 'Unknown project operation.', 400);
  const { db, admin } = backend || require('../api/_firebaseAdmin');
  const at = admin.firestore.FieldValue.serverTimestamp();
  if (op === 'create') return create(body, actor, db, at, now);
  const id = recordId(body.projectId);
  const ref = db.collection('projects').doc(id);
  const backups = () => db.collection('studio_project_backups').doc(id).collection('versions');
  return db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    const data = snap.data();
    if (!data) throw failure('missing_project', 'Project not found.', 404);
    if (!!data.trashedAt !== (op === 'restore')) throw failure('project_state', 'Project state changed. Reopen Projects.');
    const patch = { lastUpdated: at };
    const result = {};
    if (op === 'backups') {
      const list = await tx.get(backups().orderBy('savedAt', 'desc').limit(12));
      return { revision: stamp(snap), backups: list.docs.map(doc => ({
        id: doc.id, savedAt: doc.data().savedAt, reason: doc.data().reason
      })) };
    }
    if (op === 'trash' || op === 'restore') {
      if ((data.trashVersion || 0) !== body.version) throw failure('stale_project', 'Project state changed. Reopen Projects.');
      patch.trashedAt = op === 'trash' ? now : null;
      patch.trashVersion = body.version + 1;
      if (op === 'trash' && data.onboarding?.status === 'pending') {
        patch['onboarding.status'] = 'revoked';
        patch['onboarding.expiresAt'] = null;
        tx.set(db.collection('studio_onboarding').doc(id), { projectId: id, status: 'revoked', tokenHash: null,
          expiresAt: null, updatedAt: at, updatedBy: actor.id });
      }
    } else if (op === 'add-cost' || op === 'void-cost') {
      result.expenses = patch.expenses = updateExpenses(data, body, now);
    } else {
      if (op === 'recover') {
        if (stamp(snap) !== body.revision) throw failure('stale_project', 'Project changed. Refresh backups before restoring.');
        const candidate = (await tx.get(backups().doc(recordId(body.backupId)))).data();
        if (!candidate || candidate.projectId !== id) throw failure('missing_backup', 'Backup not found for this project.', 404);
        // Keep client links, approvals, support, receipts and other independent histories intact.
        for (const key of editable) {
          if (key === 'studio') {
            for (const field of studioKeys) {
              if (Object.hasOwn(candidate.fields.studio, field) || Object.hasOwn(data.studio || {}, field))
                patch['studio.' + field] = candidate.fields.studio[field] ?? admin.firestore.FieldValue.delete();
            }
          } else if (Object.hasOwn(candidate.fields, key) || Object.hasOwn(data, key)) {
            patch[key] = Object.hasOwn(candidate.fields, key) ? candidate.fields[key] : admin.firestore.FieldValue.delete();
          }
        }
      }
      const version = backups().doc();
      tx.set(version, { projectId: id, fields: backupFields(data), savedAt: now,
        reason: op === 'recover' ? 'Before restore' : 'Manual backup', actorId: actor.id });
      result.backupId = version.id;
    }
    if (!patch.expenses) {
      patch.operationLog = [...(data.operationLog || []), { type: op, at: new Date(now).toISOString() }].slice(-150);
    }
    tx.update(ref, patch);
    tx.set(db.collection('studio_audit').doc(), { action: 'project_' + op, actorId: actor.id, targetId: id, at,
      ...(result.backupId ? { backupId: result.backupId } : {}), ...(op === 'recover' ? { source: body.backupId } : {}),
      ...(patch.expenses ? { expenseVersion: patch.expenses.version } : {}) });
    return result;
  });
}
module.exports = { run, calendarDate };
