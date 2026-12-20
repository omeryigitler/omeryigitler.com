const crypto = require("node:crypto");

const MAX = { name: 120, email: 160, message: 4000 };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SITE_TYPES = ["LANDING", "CORPORATE", "ECOMMERCE", "PROMO", "PORTAL"];
const DESIGN_TYPES = ["TEMPLATE", "CUSTOM"];
const SPEEDS = ["STANDARD", "FAST", "URGENT"];
const MAINTENANCE = ["NONE", "BASIC", "MID", "PREMIUM"];
const FEATURES = ["seo", "multilang", "graphics", "ux", "crm"];
const ADDONS = ["logo_design", "content_writing", "social_media", "google_maps"];
const COUNTRIES = ["TR", "MT"];
const RATE_LIMIT_MAX = 3;
const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;
const RESEND_API_URL = "https://api.resend.com/emails";
let firebaseRuntime = null;

function loadFirebaseRuntime() {
  if (firebaseRuntime) return firebaseRuntime;
  try {
    firebaseRuntime = require("./_firebaseAdmin");
    return firebaseRuntime;
  } catch (error) {
    console.error("[contact] Firebase Admin initialization failed");
    return null;
  }
}

function clean(value, max) {
  return String(value == null ? "" : value).trim().slice(0, max);
}

function pick(value, allowed, fallback) {
  return allowed.includes(value) ? value : fallback;
}

function sanitizeConfig(input) {
  if (!input || typeof input !== "object") return null;
  const features = Array.isArray(input.features) ? [...new Set(input.features.filter((value) => FEATURES.includes(value)))] : [];
  const addons = Array.isArray(input.addons) ? [...new Set(input.addons.filter((value) => ADDONS.includes(value)))] : [];
  let pageCount = Number.parseInt(input.pageCount, 10);
  if (!Number.isFinite(pageCount)) pageCount = 1;
  pageCount = Math.min(50, Math.max(1, pageCount));

  return {
    country: pick(input.country, COUNTRIES, "TR"),
    siteType: pick(input.siteType, SITE_TYPES, "LANDING"),
    designType: pick(input.designType, DESIGN_TYPES, "TEMPLATE"),
    pageCount,
    features,
    addons,
    deliverySpeed: pick(input.deliverySpeed, SPEEDS, "STANDARD"),
    maintenanceLevel: pick(input.maintenanceLevel, MAINTENANCE, "NONE")
  };
}

// Notification defaults are not evidence of what the sender requested.
function submittedScope(input, config) {
  if (!config) return null;
  const scope = { ...config };
  for (const field of ["country", "siteType", "designType", "deliverySpeed", "maintenanceLevel"]) {
    if (input[field] !== config[field]) delete scope[field];
  }
  if (Number(input.pageCount) !== config.pageCount) delete scope.pageCount;
  return scope;
}

function configSummary(config) {
  if (!config) return "";
  return [
    `Site: ${config.siteType} · ${config.designType} · ${config.pageCount} pages`,
    `Features: ${config.features.length ? config.features.join(", ") : "none"}`,
    `Add-ons: ${config.addons.length ? config.addons.join(", ") : "none"}`,
    `Timeline: ${config.deliverySpeed} · Maintenance: ${config.maintenanceLevel}`
  ].join("\n");
}

function readBody(req) {
  if (!req.body) return {};
  if (typeof req.body === "string") {
    try {
      return JSON.parse(req.body);
    } catch (error) {
      return {};
    }
  }
  return req.body;
}

function envList(name) {
  return String(process.env[name] || "")
    .split(",")
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
}

function allowedTurnstileHosts() {
  const hosts = new Set([
    "omeryigitler.com",
    "www.omeryigitler.com",
    ...envList("TURNSTILE_ALLOWED_HOSTS")
  ]);
  if (process.env.VERCEL_URL) hosts.add(String(process.env.VERCEL_URL).toLowerCase());
  return hosts;
}

async function siteverifyRequest(form, fetchImpl, timeoutMs) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
      signal: controller.signal
    });
  } finally {
    clearTimeout(timeout);
  }
}

async function verifyTurnstile(token, ip, fetchImpl = fetch) {
  const secret = process.env.TURNSTILE_SECRET;
  if (!secret) {
    if (process.env.VERCEL_ENV === "production") return { ok: false, reason: "misconfigured" };
    return { ok: true, skipped: true };
  }
  if (!token) return { ok: false, reason: "missing_token" };

  const form = new URLSearchParams();
  form.append("secret", secret);
  form.append("response", token);
  if (ip) form.append("remoteip", ip);

  // Cloudflare siteverify can be transiently slow/unreachable; retry once with a
  // longer timeout before telling the customer verification is unavailable.
  let response = null;
  for (let attempt = 1; attempt <= 2 && !response; attempt += 1) {
    try {
      const candidate = await siteverifyRequest(form, fetchImpl, attempt === 1 ? 5000 : 8000);
      if (candidate.ok) {
        response = candidate;
      } else {
        let body = "";
        try { body = String(await candidate.text()).slice(0, 300); } catch (readError) {}
        console.warn("[contact] turnstile siteverify non-ok response", { attempt, status: candidate.status, body });
      }
    } catch (error) {
      console.warn("[contact] turnstile siteverify request failed", {
        attempt,
        error: error?.name === "AbortError" ? "timeout" : error?.message
      });
    }
  }
  if (!response) return { ok: false, reason: "verification_unavailable" };

  try {
    const data = await response.json();
    if (!data.success) {
      return {
        ok: false,
        reason: "invalid_token",
        errorCodes: Array.isArray(data["error-codes"]) ? data["error-codes"].slice(0, 5) : []
      };
    }
    if (data.action !== "contact") return { ok: false, reason: "action_mismatch" };
    const hostname = String(data.hostname || "").toLowerCase();
    if (!hostname || !allowedTurnstileHosts().has(hostname)) {
      return { ok: false, reason: "hostname_mismatch" };
    }

    return { ok: true };
  } catch (error) {
    console.warn("[contact] turnstile siteverify body unreadable", { error: error?.message });
    return { ok: false, reason: "verification_unavailable" };
  }
}

function rateLimitKey(ip) {
  const secret = process.env.RATE_LIMIT_HASH_SECRET || process.env.TURNSTILE_SECRET;
  if (secret) return crypto.createHmac("sha256", secret).update(ip).digest("hex");
  return crypto.createHash("sha256").update(ip).digest("hex");
}

async function enforceRateLimit(ip, database, adminSdk, now = Date.now()) {
  if (!ip) return { allowed: true };
  const ref = database.collection("rate_limits").doc(`contact_${rateLimitKey(ip)}`);

  return database.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    const stored = snapshot.exists && Array.isArray(snapshot.data()?.hits) ? snapshot.data().hits : [];
    const hits = stored.filter((timestamp) => now - timestamp < RATE_LIMIT_WINDOW_MS);
    if (hits.length >= RATE_LIMIT_MAX) return { allowed: false };

    hits.push(now);
    transaction.set(ref, {
      hits,
      updatedAt: adminSdk.firestore.FieldValue.serverTimestamp(),
      expiresAt: adminSdk.firestore.Timestamp.fromMillis(now + RATE_LIMIT_WINDOW_MS)
    }, { merge: true });
    return { allowed: true };
  });
}

function formatTelegramProjectRequest(name, email, message, config) {
  const escape = (value) => String(value).replace(/[&<>]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[char]);
  const lines = [];
  const plain = [];
  const section = (label) => { lines.push("<b>" + label + "</b>"); plain.push(label); };
  const blank = () => { lines.push(""); plain.push(""); };
  const field = (label, value) => {
    const singleLine = String(value).replace(/\s+/g, " ").trim();
    lines.push("<b>" + label + ":</b> " + escape(singleLine));
    plain.push(label + ": " + singleLine);
  };

  section("📨 New project request");
  blank();
  field("Name", name);
  field("Email", email);
  if (config) {
    blank();
    section("Project details");
    field("Site type", config.siteType);
    field("Design", config.designType);
    field("Pages", config.pageCount);
    field("Features", config.features.join(", ") || "None");
    field("Add-ons", config.addons.join(", ") || "None");
    field("Timeline", config.deliverySpeed);
    field("Maintenance", config.maintenanceLevel);
  }
  blank();
  section("Message");
  const limit = 4096 - plain.join("\n").length - 1;
  const note = "\n… Message shortened in Telegram; see the email for the full text.";
  const body = message.length > limit
    ? message.slice(0, limit - note.length).replace(/[\uD800-\uDBFF]$/, "").trimEnd() + note
    : message;
  return lines.concat(escape(body)).join("\n");
}

async function notifyTelegram(name, email, message, config) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) return { sent: false, reason: "not_configured" };

  const text = formatTelegramProjectRequest(name, email, message, config);
  const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text, parse_mode: "HTML" }),
    signal: AbortSignal.timeout(5000)
  });
  if (!response.ok) throw new Error("Telegram notification failed.");
  return { sent: true };
}

async function sendResendEmail(payload, idempotencyKey) {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return { sent: false, reason: "not_configured" };

  const headers = {
    "Content-Type": "application/json",
    "Authorization": `Bearer ${apiKey}`
  };
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;

  const response = await fetch(RESEND_API_URL, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(8000)
  });

  let responseBody = null;
  try {
    responseBody = await response.json();
  } catch (error) {
    responseBody = null;
  }

  if (!response.ok) {
    const detail = responseBody?.message || responseBody?.name || "unknown_error";
    throw new Error(`Resend email failed (${response.status}: ${detail}).`);
  }

  return { sent: true, id: responseBody?.id || null };
}

async function notifyEmail(name, email, message, config, requestId) {
  const to = String(process.env.CONTACT_EMAIL_TO || "info@omeryigitler.com").trim();
  const from = String(
    process.env.CONTACT_NOTIFICATION_FROM ||
    process.env.CONTACT_EMAIL_FROM ||
    "Ömer Yiğitler Website <notifications@omeryigitler.com>"
  ).trim();

  let text = `New project request\n\nName: ${name}\nEmail: ${email}\n\n${message}`;
  if (config) text += `\n\nProject configuration\n${configSummary(config)}`;
  text += `\n\nRequest reference: ${requestId}\nSource: https://omeryigitler.com`;

  return sendResendEmail({
    from,
    to: [to],
    reply_to: email,
    subject: `New project request from ${name}`,
    text,
    tags: [
      { name: "category", value: "contact_notification" },
      { name: "source", value: "website" }
    ]
  }, `contact-owner-${requestId}`);
}

async function sendCustomerReceipt(name, email, config, requestId) {
  const from = String(
    process.env.CONTACT_RECEIPT_FROM ||
    process.env.CONTACT_EMAIL_FROM ||
    "Ömer Yiğitler <notifications@omeryigitler.com>"
  ).trim();
  const replyTo = String(process.env.CONTACT_EMAIL_TO || "info@omeryigitler.com").trim();

  let text = `Hello ${name},\n\nYour project request was received successfully. I usually reply within one business day.\n`;
  if (config) text += `\nRequest summary\n${configSummary(config)}\n`;
  text += `\nRequest reference: ${requestId}\n\nYou can reply directly to this email if you need to add anything.\n\nRegards,\nÖmer Yiğitler\nhttps://omeryigitler.com`;

  return sendResendEmail({
    from,
    to: [email],
    reply_to: replyTo,
    subject: "We received your project request",
    text,
    headers: {
      "Auto-Submitted": "auto-generated",
      "X-Auto-Response-Suppress": "All"
    },
    tags: [
      { name: "category", value: "contact_receipt" },
      { name: "source", value: "website" }
    ]
  }, `contact-receipt-${requestId}`);
}

function sendError(res, status, code, error) {
  return res.status(status).json({ ok: false, code, error });
}

async function contactHandler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (req.method === "OPTIONS") {
    res.setHeader("Allow", "POST, OPTIONS");
    return res.status(204).end();
  }
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST, OPTIONS");
    return sendError(res, 405, "method_not_allowed", "Method not allowed.");
  }

  const requestId = crypto.randomUUID();
  const body = readBody(req);
  if (body.website && String(body.website).trim() !== "") return res.status(200).json({ ok: true });

  const name = clean(body.name, MAX.name);
  // Mobile autocorrect can inject spaces into the address; spaces are never
  // valid in an email, so strip them all before validating.
  const email = clean(body.email, MAX.email).replace(/\s+/g, "");
  const message = clean(body.message, MAX.message);
  if (!name || !email || !message) {
    return sendError(res, 400, "required_fields_missing", "Name, email and project details are required.");
  }
  if (!EMAIL_RE.test(email)) {
    return sendError(res, 400, "invalid_email", "Please provide a valid email address.");
  }

  const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  const verification = await verifyTurnstile(body.turnstileToken, ip);
  if (!verification.ok) {
    console.warn("[contact] verification rejected", {
      requestId,
      reason: verification.reason,
      errorCodes: verification.errorCodes || []
    });
    if (verification.reason === "verification_unavailable" || verification.reason === "misconfigured") {
      return sendError(res, 503, "verification_unavailable", "Security verification is temporarily unavailable. Please try again shortly.");
    }
    return sendError(res, 403, "verification_failed", "Security verification failed. Please retry the check.");
  }

  const config = sanitizeConfig(body.config);
  const firebase = loadFirebaseRuntime();
  let stored = false;

  if (firebase) {
    const { admin, db } = firebase;
    try {
      const rateLimit = await enforceRateLimit(ip, db, admin);
      if (!rateLimit.allowed) {
        return sendError(res, 429, "rate_limited", "Too many requests. Please try again later.");
      }
    } catch (error) {
      console.warn("[contact] rate limit storage unavailable", { requestId, error: error?.message });
    }

    const serverTimestamp = admin.firestore.FieldValue.serverTimestamp();
    try {
      // Client selection and project creation happen after review in Agency.
      const scope = submittedScope(body.config, config);
      await db.collection("messages").add({
        name,
        email,
        message,
        config: scope,
        country: scope?.country || null,
        siteType: scope?.siteType || null,
        projectType: scope?.siteType || null,
        designType: scope?.designType || null,
        pageCount: scope?.pageCount || null,
        features: scope?.features || [],
        selectedAddons: scope?.addons || [],
        deliverySpeed: scope?.deliverySpeed || null,
        maintenanceLevel: scope?.maintenanceLevel || null,
        source: config ? "project-configurator" : "contact-form",
        status: "new",
        read: false,
        requestId,
        createdAt: serverTimestamp,
        timestamp: serverTimestamp
      });
      stored = true;
    } catch (error) {
      console.error("[contact] message write failed", { requestId, error: error?.message });
    }
  } else {
    console.error("[contact] Firestore unavailable, falling back to notifications only", { requestId });
  }

  // Notify the owner first. A customer receipt is only sent after at least one
  // durable delivery channel accepted the request, so the acknowledgement can
  // never claim success for a request that was lost.
  const [telegramResult, emailResult] = await Promise.allSettled([
    notifyTelegram(name, email, message, config),
    notifyEmail(name, email, message, config, requestId)
  ]);

  const telegramSent = telegramResult.status === "fulfilled" && telegramResult.value?.sent === true;
  const emailSent = emailResult.status === "fulfilled" && emailResult.value?.sent === true;
  if (telegramResult.status === "rejected") {
    console.warn("[contact] Telegram notification failed", { requestId, error: telegramResult.reason?.message });
  }
  if (emailResult.status === "rejected") {
    console.warn("[contact] email notification failed", { requestId, error: emailResult.reason?.message });
  }

  if (!stored && !telegramSent && !emailSent) {
    console.error("[contact] request could not be delivered on any channel", { requestId });
    return sendError(res, 503, "contact_backend_unavailable", "Your request could not be delivered right now. Please email info@omeryigitler.com directly.");
  }

  let receiptSent = false;
  try {
    const receiptResult = await sendCustomerReceipt(name, email, config, requestId);
    receiptSent = receiptResult?.sent === true;
  } catch (error) {
    console.warn("[contact] customer receipt failed", { requestId, error: error?.message });
  }

  return res.status(200).json({ ok: true, requestId, stored, receiptSent });
}

module.exports = contactHandler;
module.exports._test = {
  allowedTurnstileHosts,
  rateLimitKey,
  sanitizeConfig,
  submittedScope,
  verifyTurnstile,
  sendResendEmail
};
