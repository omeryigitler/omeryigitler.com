const MAX_BODY_BYTES = 64 * 1024;

function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.end(JSON.stringify(body));
}

function methodNotAllowed(res, methods) {
  res.setHeader("Allow", methods.join(", "));
  return sendJson(res, 405, { ok: false, code: "method_not_allowed", error: "Method not allowed." });
}

async function readJson(req) {
  if (req.body && typeof req.body === "object") {
    let serialized;
    try {
      serialized = JSON.stringify(req.body);
    } catch (cause) {
      const error = new Error("Request body must be valid JSON.");
      error.statusCode = 400;
      error.code = "invalid_json";
      throw error;
    }
    if (Buffer.byteLength(serialized, "utf8") > MAX_BODY_BYTES) {
      const error = new Error("Request body is too large.");
      error.statusCode = 413;
      error.code = "body_too_large";
      throw error;
    }
    return req.body;
  }
  const chunks = [];
  let size = 0;

  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      const error = new Error("Request body is too large.");
      error.statusCode = 413;
      error.code = "body_too_large";
      throw error;
    }
    chunks.push(chunk);
  }

  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch (cause) {
    const error = new Error("Request body must be valid JSON.");
    error.statusCode = 400;
    error.code = "invalid_json";
    throw error;
  }
}

function loadAgent() {
  try {
    return require("../lib/agent");
  } catch (error) {
    console.error("[agent] backend initialization failed:", error?.message);
    const unavailable = new Error("Agent backend is not configured for this environment.");
    unavailable.statusCode = 503;
    unavailable.code = "agent_not_configured";
    throw unavailable;
  }
}

function loadGoogleAuth() {
  try {
    return require("../lib/google-agent-auth");
  } catch (error) {
    console.error("[agent] Google auth initialization failed:", error?.message);
    const unavailable = new Error("Startpage authentication is not configured for this environment.");
    unavailable.statusCode = 503;
    unavailable.code = "google_auth_not_configured";
    throw unavailable;
  }
}

function loadTasks() {
  try {
    return require("../lib/agent-tasks");
  } catch (error) {
    console.error("[agent] task backend initialization failed:", error?.message);
    const unavailable = new Error("Agent task backend is not configured for this environment.");
    unavailable.statusCode = 503;
    unavailable.code = "agent_not_configured";
    throw unavailable;
  }
}

function publicError(error) {
  const status = Number(error?.statusCode || 500);
  return {
    status,
    body: {
      ok: false,
      code: error?.code || (status >= 500 ? "internal_error" : "request_failed"),
      error: status >= 500 && status !== 503 ? "Internal server error." : error?.message || "Request failed."
    }
  };
}


module.exports = async function handler(req, res) {
  if(req.method==="GET"&&!req.query?.action&&/^taurusmail_[a-f0-9]{64}$/.test(String(req.query?.state||"")))return require("../lib/mail-suggestions").callback(req,res);
  const action = String(req.query?.action || "").trim().toLowerCase();
  if (action.startsWith("appointment-")) return require("../lib/appointments-api").handle(req, res, action, { sendJson, readJson, publicError });
  if (action === "onboarding-check" || action === "onboarding-submit") {
    if (req.method !== "POST") return methodNotAllowed(res, ["POST"]);
    try {
      require("../lib/studio-policy").assertIsolatedPreview();
      if (!/^application\/json(?:;|$)/i.test(req.headers?.["content-type"] || ""))
        return sendJson(res, 415, { ok: false });
      await require("../lib/studio-onboarding").run(action, await readJson(req));
      return sendJson(res, 200, { ok: true });
    } catch (error) {
      const { status, body } = publicError(error);
      return sendJson(res, status, status >= 500 ? { ok: false } : body);
    }
  }
  const getActions = new Set(["status", "todos", "agenda", "studio-status", "studio-records", "studio-pricing-config", "studio-runner-status", "studio-workflow", "studio-workflow-file"]);
  const postActions = new Set(["command", "approve", "todo", "event", "studio-settings", "studio-save", "studio-transition", "studio-history", "studio-pricing-save", "studio-pricing-settings", "studio-lead-process", "studio-enqueue", "studio-run", "studio-draft-decision", "studio-workflow-action", "studio-ai-verify", "studio-onboarding-create", "studio-onboarding-revoke", "studio-settlement-save", "studio-project-manage"]);
  if (!getActions.has(action) && !postActions.has(action)) {
    return sendJson(res, 404, { ok: false, code: "unknown_action", error: "Unknown agent action." });
  }

  if (action.startsWith('studio-')) {
    try { require('../lib/studio-access').applyOriginPolicy(req, res); }
    catch (error) { const { status, body } = publicError(error); return sendJson(res, status, body); }
    if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
  }

  if (getActions.has(action) && req.method !== "GET") return methodNotAllowed(res, ["GET"]);
  if (postActions.has(action) && req.method !== "POST") return methodNotAllowed(res, ["POST"]);

  try {
    const agent = loadAgent();
    const gatewayActor = action.startsWith('studio-') ? await require('../lib/studio-access').verifySession(req) : null;
    const googleActor = gatewayActor ? null : await loadGoogleAuth().verifyGoogleAgentRequest(req);
    const actor = gatewayActor || googleActor || await agent.verifyAgentRequest(req);

    if (action.startsWith('studio-') && action !== 'studio-status') {
      require('../lib/studio-policy').assertIsolatedPreview();
    }

    if (action === 'studio-status') {
      const result = await require('../lib/studio-ai').engine().status();
      return sendJson(res, 200, { ok: true, ...result, runner: await require('../lib/studio-runner').service().status(), mail: require('../lib/studio-mail').createMail().status() });
    }
    if (action === 'studio-workflow') return sendJson(res, 200, { ok: true, ...await require('../lib/studio-workflows').service().get(String(req.query?.id || '')) });
    if (action === 'studio-workflow-file') {
      const file = await require('../lib/studio-workflows').service().file(String(req.query?.id || ''), String(req.query?.file || ''));
      res.statusCode = 200;
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Type', file.type);
      res.setHeader('Content-Disposition', `attachment; filename="${file.name}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
      return res.end(Buffer.from(file.base64, 'base64'));
    }
    if (action === 'studio-records') {
      const result = await require('../lib/studio-records').list();
      return sendJson(res, 200, { ok: true, ...result });
    }
    if (action === 'studio-pricing-config') return sendJson(res, 200, { ok: true, ...await require('../lib/studio-leads').service().settings() });
    if (action === 'studio-runner-status') return sendJson(res, 200, { ok: true, ...await require('../lib/studio-runner').service().status() });
    if (action === "status") {
      const approvals = await agent.listPendingApprovals();
      return sendJson(res, 200, { ok: true, approvals });
    }
    if (action === "todos") {
      const todos = await loadTasks().listTodos({ includeDone: req.query?.all === "1" });
      return sendJson(res, 200, { ok: true, todos });
    }
    if (action === "agenda") {
      const events = await loadTasks().listAgenda({});
      return sendJson(res, 200, { ok: true, events });
    }

    const body = await readJson(req);
    if (action === 'studio-project-manage') return sendJson(res, 200, { ok: true, ...await require('../lib/studio-projects').run(body, actor) });
    if (action === 'studio-settlement-save') return sendJson(res, 200, { ok: true, ...await require('../lib/studio-settlement').save(body, actor) });
    if (action === 'studio-onboarding-create' || action === 'studio-onboarding-revoke') return sendJson(res, 200, { ok: true, ...await require("../lib/studio-onboarding").run(action, body, actor) });
    if (action === 'studio-ai-verify') return sendJson(res, 200, { ok: true, ...await require('../lib/studio-ai').engine().verify(body, actor) });
    if (action === 'studio-workflow-action') return sendJson(res, 200, { ok: true, ...await require('../lib/studio-workflows').service().action(body, actor) });
    if (action === 'studio-history') return sendJson(res, 200, { ok: true, ...await require('../lib/studio-history').change(body, actor) });
    if (action === 'studio-enqueue') return sendJson(res, 200, { ok: true, ...await require('../lib/studio-runner').service().enqueue(body, actor) });
    if (action === 'studio-run') return sendJson(res, 200, { ok: true, ...await require('../lib/studio-runner').service().run(body.id, actor) });
    if (action === 'studio-draft-decision') return sendJson(res, 200, { ok: true, ...await require('../lib/studio-runner').service().decide(body, actor) });
    if (action === 'studio-pricing-save') return sendJson(res, 200, { ok: true, ...await require('../lib/studio-leads').service().save(body, actor) });
    if (action === 'studio-pricing-settings') return sendJson(res, 200, { ok: true, ...await require('../lib/studio-leads').service().saveSettings(body, actor) });
    if (action === 'studio-lead-process') return sendJson(res, 200, { ok: true, ...await require('../lib/studio-leads').service().prepare(body, actor) });
    if (action === 'studio-settings') {
      const result = await require('../lib/studio-ai').engine().save(body.settings, actor.id);
      return sendJson(res, 200, { ok: true, ...result });
    }
    if (action === 'studio-save' || action === 'studio-transition') {
      const records = require('../lib/studio-records');
      const result = action === 'studio-save' ? await records.save(body, actor) : await records.transition(body, actor);
      return sendJson(res, 200, { ok: true, ...result });
    }
    if (action === "command") {
      const result = await agent.handleCommand({ text: body.text || body.command, actor });
      return sendJson(res, 200, { ok: true, ...result });
    }
    if (action === "todo") {
      const tasks = loadTasks();
      const op = String(body.op || "add").toLowerCase();
      if (op === "complete") {
        const todo = await tasks.completeTodo({ todoId: body.id, matchText: body.title, actorId: actor.id });
        return sendJson(res, 200, { ok: true, todo });
      }
      const todo = await tasks.addTodo({ title: body.title, dueDateKey: body.dueDateKey || null, actorId: actor.id });
      return sendJson(res, 200, { ok: true, todo });
    }
    if (action === "event") {
      const event = await loadTasks().addEvent({
        title: body.title,
        dateKey: body.dateKey,
        time: body.time || null,
        actorId: actor.id
      });
      return sendJson(res, 200, { ok: true, event });
    }

    const result = await agent.decideApproval({
      approvalId: body.approvalId,
      decision: body.decision,
      actor
    });
    return sendJson(res, 200, { ok: true, ...result });
  } catch (error) {
    const { status, body } = publicError(error);
    return sendJson(res, status, body);
  }
};

module.exports._test = { readJson };
