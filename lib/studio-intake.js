const { failure } = require('./studio-policy');

const conflict = () => failure('link_conflict', 'These records have conflicting links. Check the original records before proceeding.');
const text = (value, limit) => typeof value === 'string' ? value.trim().slice(0, limit) : '';
function recordId(value) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,256}$/.test(value))
    throw failure('invalid_id', 'Invalid record identifier.', 400);
  return value;
}

function oneId(...ids) {
  const values = new Set(ids.filter(Boolean).map(recordId));
  if (values.size > 1) throw conflict();
  return [...values][0] || null;
}

// Older records can have only the reverse link. Resolve these inside the same
// transaction as the write, including when entering from an accepted proposal.
async function resolveSource(db, tx, input) {
  async function read(collection, id) {
    if (!id) return {};
    const doc = await tx.get(db.collection(collection).doc(recordId(id)));
    if (!doc.exists) throw failure('missing_record', 'A linked record is no longer available. Check the original records.', 404);
    return doc.data();
  }
  async function reverse(collection, field, id) {
    if (!id) return null;
    const matches = await tx.get(db.collection(collection).where(field, '==', id).limit(2));
    return oneId(...matches.docs.map(doc => doc.id));
  }
  if (Boolean(input.messageId) === Boolean(input.quoteId)) throw failure('missing_source', 'Select one message or proposal.', 400);
  const fromQuote = input.quoteId ? await read('quotes', input.quoteId) : null;
  const messageId = oneId(input.messageId, fromQuote?.messageId, await reverse('messages', 'quoteId', input.quoteId));
  const message = await read('messages', messageId);
  if (message.type === 'report' || message.email === 'tracker@taurus.sys')
    throw failure('not_a_lead', 'System messages cannot enter the sales pipeline.', 400);
  if (message.projectId && !fromQuote) {
    const project = await read('projects', message.projectId);
    oneId(messageId, project.messageId, project.sourceMessageId);
    return { projectId: message.projectId, quoteId: project.quoteId || null, idempotent: true };
  }
  const quoteId = oneId(input.quoteId, message.quoteId, await reverse('quotes', 'messageId', messageId));
  const quote = fromQuote || await read('quotes', quoteId);
  oneId(messageId, quote.messageId);
  const projectId = oneId(message.projectId, quote.projectId,
    await reverse('projects', 'messageId', messageId), await reverse('projects', 'sourceMessageId', messageId),
    await reverse('projects', 'quoteId', quoteId));
  if (projectId) {
    const project = await read('projects', projectId);
    oneId(messageId, project.messageId, project.sourceMessageId);
    oneId(quoteId, project.quoteId);
    return { projectId, quoteId, idempotent: true };
  }
  if (fromQuote && fromQuote.status !== 'accepted') throw failure('not_accepted', 'Only accepted proposals can start a project from Proposals.');
  return { messageId, message, quoteId, quote, clientId: oneId(message.clientId, quote.clientId) };
}

// Pricing defaults are not facts about a lead. Keep only the submitted scope.
function intakeFields(message, quote) {
  const config = message.config || {};
  const data = { ...message, ...config, ...quote };
  const fields = {};
  const options = {
    country: ['TR', 'MT'], siteType: ['LANDING', 'PROMO', 'CORPORATE', 'ECOMMERCE', 'PORTAL'],
    designType: ['TEMPLATE', 'CUSTOM'], deliverySpeed: ['STANDARD', 'FAST', 'URGENT'],
    maintenanceLevel: ['NONE', 'BASIC', 'MID', 'PREMIUM']
  };
  if (!data.siteType) data.siteType = data.projectType;
  if (message.source === 'contact-form' && !config.country && !quote.country) delete data.country;
  for (const [field, allowed] of Object.entries(options)) {
    if (allowed.includes(data[field])) fields[field] = data[field];
  }
  if (Number.isInteger(data.pageCount) && data.pageCount >= 1 && data.pageCount <= 50) fields.pageCount = data.pageCount;
  const features = Array.isArray(data.features) ? data.features : [];
  for (const [key, feature] of Object.entries({hasSeo:'seo', isMultiLang:'multilang', hasGraphics:'graphics', hasUx:'ux', hasCrm:'crm'})) {
    if (data[key] === true || features.includes(feature)) fields[key] = true;
  }
  const addons = quote.selectedAddons || config.addons || message.selectedAddons;
  if (Array.isArray(addons)) fields.selectedAddons = [...new Set(addons.filter(id => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(id)))].slice(0, 50);
  const name = text(message.name || quote.clientName, 120);
  const email = text(message.email || quote.clientEmail, 254);
  const contact = { name, email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : '' };
  const source = text(message.source, 80);
  const description = text(message.message, 4000);
  return { contact, fields, source, description };
}

function clientLinks(client, links) {
  const changes = {};
  for (const [type, id] of Object.entries(links)) {
    if (!id) continue;
    const key = type + 'Ids';
    const count = 'total' + type[0].toUpperCase() + type.slice(1) + 's';
    const ids = Array.isArray(client[key]) ? client[key] : [];
    if (!ids.includes(id)) {
      changes[key] = [...ids, id];
      changes[count] = Math.max(Number(client[count]) || 0, ids.length) + 1;
    }
  }
  return changes;
}
module.exports = { resolveSource, intakeFields, clientLinks, recordId };
