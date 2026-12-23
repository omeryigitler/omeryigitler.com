const crypto = require('node:crypto');
const { failure } = require('./studio-policy');

const limits = { business: 120, email: 254, brand: 800, assets: 500, goals: 1500, pages: 800, domain: 253, hosting: 40 };
const hostingOptions = ['Discuss with studio', 'Client account', 'Studio managed'];
const hash = token => crypto.createHash('sha256').update(token).digest('hex');
const unavailable = () => failure('invalid_invitation', 'This link is no longer available.', 410);

function validate(input) {
  const invalid = () => failure('invalid_answers', 'Check your answers and try again.', 400);
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(key => !Object.hasOwn(limits, key))) throw invalid();
  const answers = {};
  for (const [field, max] of Object.entries(limits)) {
    const value = input[field] ?? '';
    if (typeof value !== 'string' || value.length > max) throw invalid();
    answers[field] = value.trim();
  }
  if (!answers.business || !answers.goals || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(answers.email) ||
      !hostingOptions.includes(answers.hosting)) throw invalid();
  if (answers.assets) {
    let url;
    try { url = new URL(answers.assets); } catch { throw invalid(); }
    if (url.protocol !== 'https:' || url.username || url.password) throw invalid();
  }
  return answers;
}

async function run(action, body, actor, backend, now = Date.now) {
  const create = action === 'studio-onboarding-create';
  const manage = create || action === 'studio-onboarding-revoke';
  const submit = action === 'onboarding-submit';
  if (!manage && !submit && action !== 'onboarding-check') throw unavailable();
  if (manage && (actor?.role !== 'admin' || actor.source !== 'gateway' || !actor.id))
    throw failure('authentication_required', 'Gateway admin session required.', 401);
  const projectId = body?.projectId;
  if (typeof projectId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(projectId)) throw unavailable();
  if (!manage && (typeof body.token !== 'string' || !/^[a-f0-9]{64}$/.test(body.token))) throw unavailable();
  const answers = submit ? validate(body.answers) : null;
  const { db, admin } = backend || require('../api/_firebaseAdmin');
  const project = db.collection('projects').doc(projectId);
  const invitation = db.collection('studio_onboarding').doc(projectId);
  const token = create ? crypto.randomBytes(32).toString('hex') : null;
  return db.runTransaction(async tx => {
    const previous = (await tx.get(invitation)).data();
    if (!manage && (previous?.status !== 'pending' || previous.projectId !== projectId ||
        !Number.isFinite(previous.expiresAt) || previous.expiresAt <= now() ||
        previous.tokenHash !== hash(body.token))) throw unavailable();
    const snapshot = await tx.get(project);
    if (!snapshot.exists || snapshot.data().trashedAt) throw unavailable();
    const state = snapshot.data().onboarding;
    if (!manage && (state?.status !== 'pending' || state.expiresAt !== previous.expiresAt)) throw unavailable();
    if (!manage && !submit) return {};
    if (previous?.status === 'submitted' || state?.status === 'submitted')
      throw failure('already_submitted', 'Brief already received. Reopen this project.', 409);
    if (manage && !create && !previous) throw unavailable();
    const updatedAt = admin.firestore.FieldValue.serverTimestamp();
    const updatedBy = manage ? actor.id : 'client-link';
    const status = create ? 'pending' : submit ? 'submitted' : 'revoked';
    const expiresAt = create ? now() + 7 * 86400000 : null;
    tx.set(invitation, { projectId, status, expiresAt, tokenHash: token ? hash(token) : null, updatedBy, updatedAt });
    tx.update(project, {
      'onboarding.status': status, 'onboarding.expiresAt': expiresAt,
      ...(submit ? { 'onboarding.answers': answers, 'onboarding.submittedAt': updatedAt } : {})
    });
    tx.set(db.collection('agent_audit_logs').doc(), { action, projectId, actorId: updatedBy, createdAt: updatedAt });
    return { status, ...(create ? { token, expiresAt } : {}) };
  });
}
module.exports = { run };
