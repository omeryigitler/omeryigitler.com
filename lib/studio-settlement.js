const { failure } = require('./studio-policy');

function date(value) {
  if (value === '') return '';
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
      !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) {
    throw failure('invalid_date', 'Check the contract and balance dates.', 400);
  }
  return value;
}

async function save(body, actor, backend) {
  if (!actor?.id || actor.role !== 'admin' || actor.source !== 'gateway')
    throw failure('authentication_required', 'Gateway admin session required.', 401);
  const { projectId, version, currency, total, deposit, received, signedOn, dueOn } = body || {};
  if (typeof projectId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(projectId) ||
      !Number.isSafeInteger(version) || version < 0 || !['EUR', 'TRY'].includes(currency))
    throw failure('invalid_project', 'Check project and currency.', 400);
  // All amounts are cumulative integer cents or kuruş. No money changes hands.
  if (![total, deposit, received].every(n => Number.isSafeInteger(n) && n >= 0 && n <= 999999999999) ||
      !total || deposit > total || received > total)
    throw failure('invalid_amount', 'Deposit and receipts must each fit within the agreed fee.', 400);
  const terms = { currency, total, deposit, received, signedOn: date(signedOn), dueOn: date(dueOn) };
  if (terms.signedOn > new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Malta' }).format(new Date()))
    throw failure('future_signature', 'Enter the actual signature date.', 400);

  const { db, admin } = backend || require('../api/_firebaseAdmin');
  const project = db.collection('projects').doc(projectId);
  return db.runTransaction(async tx => {
    const snapshot = await tx.get(project);
    if (!snapshot.exists) throw failure('missing_project', 'Project not found.', 404);
    const data = snapshot.data();
    const previous = data.settlement;
    if ((previous?.version ?? 0) !== version || (previous?.currency || data.currency || 'TRY') !== currency)
      throw failure('stale_settlement', 'The payment record changed. Reopen this project before editing.', 409);
    const at = admin.firestore.FieldValue.serverTimestamp();
    const settlement = { ...terms, version: version + 1 };
    tx.update(project, { settlement: { ...settlement, updatedAt: at, updatedBy: actor.id } });
    tx.set(db.collection('studio_audit').doc(), {
      action: 'settlement_saved', targetId: projectId, actorId: actor.id, at, settlement
    });
    return { settlement };
  });
}
module.exports = { save };
