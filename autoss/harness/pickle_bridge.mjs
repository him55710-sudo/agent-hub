#!/usr/bin/env node
/**
 * Pickle API bridge for the AUTOSS harness.
 *
 * Talks to the same server the Pickle iOS app talks to
 * (https://character-api-prod.picklemem.com), using the protocol documented by
 * junhoyeo/openpickle (ts/src/client.ts, ts/src/events.ts, ts/src/types.ts):
 *
 *   POST /api/login-sessions/phone-code   text a sign-in code to the phone
 *   POST /api/login-sessions              trade the code for a login session (`ls_…`)
 *   POST /api/login-sessions/refresh      spend the session token, get the next one
 *   GET  /api/sync                        rooms; the room with your own character has kind "character"
 *   GET  /api/rooms/{room}/history        latest messages (used as the wait baseline)
 *   GET  /api/rooms/{room}/history/delta  messages after a sequence number
 *   POST /api/rooms/{room}/messages       send a chat message
 *   GET  /api/events                      server-sent events (chat turns, activity, room cursors)
 *
 * Only Node.js built-ins are used (Node 18+, global fetch), so `git pull` is enough
 * to run it on the Windows PC or the Linux VM.
 *
 * Every refresh spends the login session token: the server answers with the next one and
 * the old one stops working. This bridge therefore writes the new token to disk atomically
 * before anything else, under a lock so two processes never spend the same token twice.
 * On a 401 `token_expired` a request is retried once with a freshly refreshed token.
 *
 * The session file holds a live credential. It lives in .autoss_state/ (gitignored) and is
 * written with mode 0600. Nothing here prints, logs or commits a token.
 *
 * HTTP failures are diagnosed, not just reported: an HTML body is an edge block (CloudFront/WAF),
 * a JSON `detail` is the server refusing, and both come with a `hint` for the next step
 * (`kind`/`status`/`detail`/`hint` in --json output). A 403 at login is a network-front-door
 * problem, not a bad phone number.
 *
 * Commands:
 *   login  --phone <E164> [--carrier lgu|skt|kt]
 *   send   --text "..." [--room <id>] [--wait] [--timeout 120]
 *   status
 *   listen [--timeout <seconds>]
 *
 * Global options: --json, --state-file <path>, --base-url <url>, --help
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline/promises";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

/** The iOS app the captured traffic came from (openpickle IOS_PROFILE). */
const PROFILE = {
  appVersion: "1.1.19",
  appBuild: "202611071128",
  platform: "ios",
  userAgent: "Pickle/202611071128 CFNetwork/3860.700.1 Darwin/25.6.0",
  language: process.env.PICKLE_LANGUAGE || "en",
  languageSource: "device_language",
  acceptLanguage: process.env.PICKLE_ACCEPT_LANGUAGE || "en-US,en;q=0.9",
  storefrontCountry: "KOR",
  deviceRegion: "KR",
  timezone: "Asia/Seoul",
  vocabulary: "6d926b057792cf46",
};

const DEFAULT_BASE_URL = "https://character-api-prod.picklemem.com";
const CARRIERS = new Set(["lgu", "skt", "kt"]);
const LAUNCH_ID = crypto.randomUUID();

const EXIT = { ok: 0, usage: 2, noSession: 3, auth: 4, api: 5, network: 6 };

// ---------------------------------------------------------------- options

const opts = {
  json: false,
  stateFile: process.env.PICKLE_SESSION_FILE || "",
  baseUrl: process.env.PICKLE_API_BASE || DEFAULT_BASE_URL,
  wait: false,
  timeout: 120,
  room: "",
  text: "",
  phone: "",
  carrier: "",
  positional: [],
};

let OUT = []; // extra fields printed with the JSON result

class BridgeError extends Error {
  constructor(reason, message, exitCode = EXIT.api, extra = {}) {
    super(message);
    this.reason = reason;
    this.exitCode = exitCode;
    // Optional diagnosis of an HTTP failure (status, kind, detail, hint) so callers and the CLI
    // can tell a JSON refusal apart from an HTML edge block instead of reporting a bare 403.
    Object.assign(this, extra);
  }
}

const HTML_MARKERS = [/<!doctype html/i, /<html[\s>]/i, /<head[\s>]/i, /<body[\s>]/i];

function looksLikeHtml(text) {
  if (typeof text !== "string" || text.trim() === "") return false;
  const head = text.slice(0, 4096);
  return HTML_MARKERS.some((marker) => marker.test(head));
}

function htmlTitle(text) {
  const match = /<title[^>]*>([\s\S]{0,200}?)<\/title>/i.exec(text || "");
  return match ? match[1].replace(/\s+/g, " ").trim() : "";
}

function htmlEdgeName(text) {
  const hay = String(text || "");
  const names = [];
  if (/cloudfront/i.test(hay)) names.push("CloudFront");
  if (/request blocked/i.test(hay)) names.push("WAF: Request blocked");
  if (/akamai/i.test(hay)) names.push("Akamai");
  const address = /<address>([^<]{0,120})<\/address>/i.exec(hay);
  if (address) names.push(address[1].trim());
  return names.join(", ");
}

const HTML_BLOCK_HINT = [
  "403 + HTML 은 서버 앞단(CloudFront/WAF)이 API 요청 자체를 막았다는 뜻입니다 — 요청이 앱이 아니라고 판단됐거나, 허용 지역(한국) 밖이거나, 그 IP가 막힌 경우입니다.",
  "확인 순서: (1) 이 기기가 한국 IP인지(해외 VM·VPN·프록시면 차단됨), (2) 앱과 같은 헤더로 가는지(이 브리지는 앱 프로필을 그대로 씁니다), (3) 한국 IP PC에서 login 을 한 번 성공시킨 뒤 그 세션 파일을 쓰는 방법.",
  "세션 파일은 토큰 로테이션 때문에 두 기기에서 동시에 쓰면 서로를 죽입니다. 옮겨 쓸 때는 한 기기에서만 쓰세요.",
].join(" ");

/**
 * Explains a non-2xx response: was it JSON (server said why) or an HTML block page in front of
 * the API? Returns { kind, detail, status, summary, hint } so the CLI can say what to do next.
 */
function diagnoseHttpFailure({ method, requestPath, status, text, parsed }) {
  const html = looksLikeHtml(text);
  const object = parsed && typeof parsed === "object" ? parsed : null;
  const rawDetail = object ? object.detail ?? object.error ?? object.message : undefined;
  const detail = rawDetail === undefined || rawDetail === null ? null : String(rawDetail);
  const kind = html ? "html_block" : object ? (detail ? "json_detail" : "json") : text ? "text" : "empty";
  const loginPath = requestPath.startsWith("/api/login-sessions");
  let summary = "";
  let hint = "";

  if (kind === "html_block") {
    const title = htmlTitle(text);
    const edge = htmlEdgeName(text);
    summary = `응답이 JSON이 아니라 HTML 차단 페이지입니다${title ? ` (title: ${title})` : ""}${edge ? ` [${edge}]` : ""}`;
    if (status === 403) {
      hint = HTML_BLOCK_HINT;
      if (loginPath) {
        hint += " login 단계에서 막히면 번호·SMS 문제가 아니라 네트워크 앞단 문제이므로, SMS 를 기다리지 말고 위 (1)~(3)을 먼저 확인하세요.";
      }
    } else if (status === 429) {
      hint = "요청이 너무 잦습니다. 1~2분 뒤 다시 시도하세요.";
    } else if (status >= 500) {
      hint = "서버(또는 앞단) 오류입니다. 잠시 뒤 재시도하고, 계속되면 앱에서도 같은지 확인하세요.";
    } else {
      hint = `서버 앞단이 ${status} 로 막았습니다. 잠시 뒤 재시도하고, 계속되면 응답 본문의 문구를 확인하세요.`;
    }
  } else if (kind === "json_detail" || kind === "json") {
    if (kind === "json") summary = `JSON 오류 응답: ${JSON.stringify(object).slice(0, 160)}`;
    if (status === 403) {
      hint = "403 + JSON 은 서버가 요청을 읽고 거절한 경우입니다: 세션·가입 상태·요청 본문(번호·carrier·code)을 확인하고, 필요하면 login 을 다시 실행하세요.";
    } else if (status === 429) {
      hint = "요청이 너무 잦습니다. 1~2분 뒤 다시 시도하세요.";
    } else if (status >= 500) {
      hint = "서버 오류입니다. 잠시 뒤 재시도하고, 계속되면 앱에서도 같은지 확인하세요.";
    }
  } else {
    summary = text ? `본문: ${String(text).replace(/\s+/g, " ").slice(0, 160)}` : "응답 본문이 비어 있습니다";
  }

  return { kind, detail, status, summary, hint };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------------------------------------------------------------- state

function stateDir() {
  if (opts.stateFile) return path.dirname(path.resolve(opts.stateFile));
  if (process.env.PICKLE_STATE_DIR) return path.resolve(process.env.PICKLE_STATE_DIR);
  return path.join(REPO_ROOT, ".autoss_state");
}

function sessionPath() {
  if (opts.stateFile) return path.resolve(opts.stateFile);
  return path.join(stateDir(), "pickle_session.json");
}

function readSession({ optional = false } = {}) {
  const file = sessionPath();
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") {
      if (optional) return null;
      throw new BridgeError(
        "no_session",
        `Pickle 세션이 없습니다: ${file}\n먼저 "node pickle_bridge.mjs login --phone +82..." 를 한 번 실행하세요 (SMS 인증).`,
        EXIT.noSession,
      );
    }
    throw error;
  }
  try {
    const session = JSON.parse(text);
    if (!session || typeof session !== "object" || Array.isArray(session)) throw new Error("not an object");
    return session;
  } catch {
    throw new BridgeError(
      "session_corrupt",
      `세션 파일을 읽을 수 없습니다(JSON 아님): ${file}`,
      EXIT.noSession,
    );
  }
}

/** Writes the session atomically (tmp file + rename) with mode 0600. */
function saveSession(patch) {
  const file = sessionPath();
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  let previous = {};
  try {
    previous = readSession({ optional: true }) || {};
  } catch {
    previous = {}; // a corrupt file is replaced, not merged
  }
  const next = { ...previous, ...patch, version: 1, updated_at: new Date().toISOString() };
  const temporary = path.join(dir, `.pickle_session.${process.pid}.${crypto.randomUUID()}.tmp`);
  try {
    fs.writeFileSync(temporary, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
    fs.chmodSync(temporary, 0o600);
    fs.renameSync(temporary, file);
  } catch (error) {
    try {
      fs.rmSync(temporary, { force: true });
    } catch {}
    throw error;
  }
  return next;
}

/**
 * Exclusive lock around read-token → refresh → write-token, so two bridge processes never
 * spend the same login session token. A lock older than two minutes is treated as stale
 * (a refresh normally takes under a second; the lock is never held while waiting for a
 * reply).
 */
async function withSessionLock(fn) {
  const dir = stateDir();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const lock = `${sessionPath()}.lock`;
  const deadline = Date.now() + 20_000;
  let held = false;
  while (!held) {
    try {
      fs.mkdirSync(lock, { mode: 0o700 });
      held = true;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      let stale = false;
      try {
        stale = Date.now() - fs.statSync(lock).mtimeMs > 120_000;
      } catch {}
      if (stale) {
        try {
          fs.rmdirSync(lock);
        } catch {}
        continue;
      }
      if (Date.now() > deadline) {
        throw new BridgeError(
          "session_locked",
          `세션 잠금이 풀리지 않습니다: ${lock}\n다른 브리지 프로세스가 없으면 이 폴더를 지우세요.`,
          EXIT.noSession,
        );
      }
      await sleep(100);
    }
  }
  try {
    return await fn();
  } finally {
    try {
      fs.rmdirSync(lock);
    } catch {}
  }
}

// ---------------------------------------------------------------- http

function identityHeaders() {
  const headers = {
    "X-Client-Version": PROFILE.appVersion,
    "X-Client-Build": PROFILE.appBuild,
    "X-Client-Launch-Id": LAUNCH_ID,
    "X-Pickle-Language": PROFILE.language,
    "X-Pickle-Language-Source": PROFILE.languageSource,
    "X-Pickle-Device-Region": PROFILE.deviceRegion,
    "X-Pickle-Store-Country-Resolved": String(PROFILE.storefrontCountry !== null),
  };
  if (PROFILE.storefrontCountry !== null) headers["X-Pickle-Storefront-Country"] = PROFILE.storefrontCountry;
  return headers;
}

function signInHeaders() {
  return {
    "X-Pickle-Onboarding-Flow": "4",
    "X-Pickle-Sign-In-Flow": "2",
    "X-Client-Timezone": PROFILE.timezone,
    "X-Client-Platform": PROFILE.platform,
  };
}

function baseHeaders() {
  return {
    Accept: "*/*",
    "Accept-Language": PROFILE.acceptLanguage,
    "User-Agent": PROFILE.userAgent,
    Pragma: "no-cache",
    "Cache-Control": "no-cache",
  };
}

function buildUrl(baseUrl, requestPath, query) {
  const root = (baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, "");
  const pairs = Object.entries(query || {}).filter(([, value]) => value !== undefined && value !== null);
  const encoded = pairs
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value)).replace(/%2C/g, ",")}`)
    .join("&");
  return root + requestPath + (encoded ? `${requestPath.includes("?") ? "&" : "?"}${encoded}` : "");
}

function decodeJwtExp(token) {
  try {
    const payload = String(token).replace(/^Bearer\s+/i, "").split(".")[1];
    if (!payload) return undefined;
    const json = Buffer.from(payload.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
    const claims = JSON.parse(json);
    return Number.isFinite(claims.exp) ? claims.exp : undefined;
  } catch {
    return undefined;
  }
}

function tokenUsable(exp) {
  // Refresh a minute early, as the app does, so clock skew and slow requests do not meet 401.
  return Number.isFinite(exp) && exp - 60 > Date.now() / 1000;
}

let cachedAccess; // { token, exp } for this process only
let cachedBaseUrl;

/** A session may have been created against a non-default base URL (--base-url). */
function sessionBaseUrl() {
  if (cachedBaseUrl) return cachedBaseUrl;
  try {
    const session = readSession({ optional: true });
    cachedBaseUrl = (session && session.base_url) || opts.baseUrl;
  } catch {
    cachedBaseUrl = opts.baseUrl;
  }
  return cachedBaseUrl;
}

async function refreshLoginSession(sessionToken, baseUrl) {
  const response = await fetch(buildUrl(baseUrl, "/api/login-sessions/refresh"), {
    method: "POST",
    headers: {
      ...baseHeaders(),
      ...identityHeaders(),
      ...signInHeaders(),
      "Content-Type": "application/json",
      "X-Pickle-Login-Session-Rotation": "1",
    },
    body: JSON.stringify({ login_session_token: sessionToken }),
    signal: AbortSignal.timeout(30_000),
  }).catch((error) => {
    throw new BridgeError("network", `Pickle 서버에 연결하지 못했습니다: ${error.message}`, EXIT.network);
  });
  const text = await response.text();
  let body;
  try {
    body = text === "" ? {} : JSON.parse(text);
  } catch {
    body = text;
  }
  if (!response.ok) {
    const detail = body && typeof body === "object" ? body.detail : undefined;
    if (response.status === 401) {
      throw new BridgeError(
        "session_dead",
        `로그인 세션이 끝났습니다 (refresh 401${detail ? `: ${detail}` : ""}).\n` +
          `"node pickle_bridge.mjs login --phone +82..." 로 다시 로그인하세요.`,
        EXIT.noSession,
      );
    }
    const diagnosis = diagnoseHttpFailure({
      method: "POST",
      requestPath: "/api/login-sessions/refresh",
      status: response.status,
      text,
      parsed: body,
    });
    throw new BridgeError(
      "refresh_failed",
      `세션 갱신 실패: POST /api/login-sessions/refresh → ${response.status}` +
        (detail ? `: ${detail}` : diagnosis.summary ? ` — ${diagnosis.summary}` : ""),
      EXIT.api,
      { status: response.status, kind: diagnosis.kind, detail: diagnosis.detail, hint: diagnosis.hint },
    );
  }
  if (!body || typeof body.login_session_token !== "string" || body.login_session_token === "") {
    throw new BridgeError("refresh_failed", "세션 갱신 응답에 login_session_token 이 없습니다.", EXIT.api);
  }
  return body;
}

/**
 * Returns an access token (5-minute JWT), refreshing the login session when needed.
 * `staleToken` is the token a request just got 401 `token_expired` with; if another
 * process already rotated the session, its newer access token is reused instead of
 * spending the login token again.
 */
async function getAccessToken({ staleToken } = {}) {
  if (!staleToken && cachedAccess && tokenUsable(cachedAccess.exp)) return cachedAccess.token;
  return withSessionLock(async () => {
    const session = readSession();
    if (staleToken && session.access_token !== staleToken && tokenUsable(session.access_exp)) {
      cachedAccess = { token: session.access_token, exp: session.access_exp };
      return cachedAccess.token;
    }
    if (!staleToken && session.access_token && tokenUsable(session.access_exp)) {
      cachedAccess = { token: session.access_token, exp: session.access_exp };
      return cachedAccess.token;
    }
    if (typeof session.login_session_token !== "string" || session.login_session_token === "") {
      throw new BridgeError(
        "no_session",
        `세션 파일에 login_session_token 이 없습니다: ${sessionPath()}\nlogin 을 다시 실행하세요.`,
        EXIT.noSession,
      );
    }
    const refresh = await refreshLoginSession(session.login_session_token, session.base_url || opts.baseUrl);
    // The sent token is spent: store the next one before using anything else.
    const accessExp = decodeJwtExp(refresh.login_session_jwt) ?? Math.floor(Date.now() / 1000) + 240;
    saveSession({
      login_session_token: refresh.login_session_token,
      expires_at: refresh.expires_at ?? session.expires_at,
      access_token: refresh.login_session_jwt,
      access_exp: accessExp,
      base_url: session.base_url || opts.baseUrl,
    });
    cachedAccess = { token: refresh.login_session_jwt, exp: accessExp };
    return cachedAccess.token;
  });
}

/**
 * One API call. `auth`: "bearer" (identity headers + device bearer token), "app" (identity
 * headers only, used by sign-in), "none".
 */
async function api(method, requestPath, { body, auth = "bearer", headers = {}, query, baseUrl, signal, retried = false, staleToken } = {}) {
  const root = baseUrl || (auth === "app" ? opts.baseUrl : sessionBaseUrl());
  const requestHeaders = { ...baseHeaders(), ...headers };
  if (auth === "bearer" || auth === "app") Object.assign(requestHeaders, identityHeaders());
  if (body !== undefined) requestHeaders["Content-Type"] = "application/json";

  let token;
  if (auth === "bearer") token = await getAccessToken({ staleToken });
  if (token) requestHeaders.Authorization = `Bearer ${token}`;

  const timeout = signal ? undefined : AbortSignal.timeout(45_000);
  const response = await fetch(buildUrl(root, requestPath, query), {
    method,
    headers: requestHeaders,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: signal ?? timeout,
  }).catch((error) => {
    if (error.name === "TimeoutError" || error.name === "AbortError") {
      throw new BridgeError("network", `${method} ${requestPath} 시간 초과`, EXIT.network);
    }
    throw new BridgeError("network", `${method} ${requestPath} 연결 실패: ${error.message}`, EXIT.network);
  });

  const text = await response.text();
  let parsed;
  try {
    parsed = text === "" ? {} : JSON.parse(text);
  } catch {
    parsed = text;
  }

  if (!response.ok) {
    const detail = parsed && typeof parsed === "object" ? parsed.detail : undefined;
    if (response.status === 401 && !retried) {
      if (detail === "token_expired") {
        return api(method, requestPath, {
          body,
          auth,
          headers,
          query,
          baseUrl,
          signal,
          retried: true,
          staleToken: token,
        });
      }
      if (detail === "session_not_found" || detail === "session_expired" || detail === "unauthenticated") {
        throw new BridgeError(
          "session_dead",
          `로그인 세션이 만료되었습니다 (401: ${detail}). login 을 다시 실행하세요.`,
          EXIT.noSession,
        );
      }
    }
    const diagnosis = diagnoseHttpFailure({ method, requestPath, status: response.status, text, parsed });
    const suffix = detail ? `: ${detail}` : diagnosis.summary ? ` — ${diagnosis.summary}` : "";
    throw new BridgeError(
      "api_error",
      `${method} ${requestPath} → ${response.status}${suffix}`,
      response.status === 401 ? EXIT.noSession : EXIT.api,
      {
        status: response.status,
        kind: diagnosis.kind,
        detail: diagnosis.detail,
        hint: diagnosis.hint,
      },
    );
  }
  return parsed;
}

/** Opens `GET /api/events` and calls `onFrame` for each parsed frame until aborted. */
async function eventStream({ onFrame, signal, baseUrl }) {
  const token = await getAccessToken();
  const response = await fetch(buildUrl(baseUrl || opts.baseUrl, "/api/events"), {
    headers: {
      ...baseHeaders(),
      ...identityHeaders(),
      Accept: "text/event-stream",
      Authorization: `Bearer ${token}`,
    },
    signal,
  });
  if (!response.ok || !response.body) {
    throw new BridgeError("events_failed", `GET /api/events → ${response.status}`, EXIT.api);
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  const parser = new SseParser();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return "closed";
      for (const frame of parser.push(value)) onFrame(frame);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

class SseParser {
  constructor() {
    this.buffer = "";
  }

  push(chunk) {
    this.buffer += chunk;
    const frames = [];
    const separator = /\r\n\r\n|\n\n|\r\r/;
    let match;
    while ((match = separator.exec(this.buffer))) {
      const raw = this.buffer.slice(0, match.index);
      this.buffer = this.buffer.slice(match.index + match[0].length);
      const frame = parseFrame(raw);
      if (frame) frames.push(frame);
    }
    return frames;
  }
}

function parseFrame(raw) {
  const frame = { event: "message", data: "" };
  const dataLines = [];
  let retry;
  for (const line of raw.split(/\r\n|\n|\r/)) {
    if (line === "" || line.startsWith(":")) continue;
    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "event") frame.event = value;
    else if (field === "data") dataLines.push(value);
    else if (field === "retry" && /^\d+$/.test(value)) retry = Number(value);
  }
  frame.data = dataLines.join("\n");
  if (retry !== undefined) frame.retry = retry;
  if (frame.data === "" && retry === undefined) return null;
  return frame;
}

function parseEventData(frame) {
  if (!frame.data) return undefined;
  try {
    return JSON.parse(frame.data);
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------- helpers

function characterRoom(rooms) {
  return (rooms || []).find((room) => room && room.kind === "character");
}

async function resolveRoom(roomId) {
  const sync = await api("GET", "/api/sync");
  const rooms = Array.isArray(sync.rooms) ? sync.rooms : [];
  let room;
  if (roomId) {
    room = rooms.find((candidate) => candidate.room_id === roomId);
    if (!room) {
      throw new BridgeError("room_not_found", `방을 찾을 수 없습니다: ${roomId}`, EXIT.api);
    }
  } else {
    room = characterRoom(rooms);
    if (!room) {
      throw new BridgeError(
        "room_not_found",
        "GET /api/sync 응답에 kind=\"character\" 방이 없습니다. Pickle 앱에서 대화가 한 번은 있어야 합니다.",
        EXIT.api,
      );
    }
  }
  return { room, rooms, sync };
}

/** `<bubble>…</bubble>` wrappers are how character replies carry chat bubbles. */
function bubblesToText(text) {
  if (typeof text !== "string") return "";
  const bubbles = [...text.matchAll(/<bubble>([\s\S]*?)<\/bubble>/g)].map((match) => match[1].trim());
  return (bubbles.length > 0 ? bubbles : [text]).join("\n\n").trim();
}

async function baselineSeq(room) {
  let baseline = Number(room.last_seq) || 0;
  try {
    const history = await api("GET", `/api/rooms/${encodeURIComponent(room.room_id)}/history`);
    for (const item of history.messages || history.items || []) {
      if (Number.isFinite(item.seq) && item.seq > baseline) baseline = item.seq;
    }
  } catch {
    // The sync cursor is a usable baseline on its own.
  }
  return baseline;
}

function replyFrom(delta) {
  const items = Array.isArray(delta.items) ? delta.items : Array.isArray(delta.messages) ? delta.messages : [];
  const assistant = items.filter((item) => item && item.role === "assistant" && typeof item.text === "string");
  if (assistant.length === 0) return null;
  const last = assistant[assistant.length - 1];
  return {
    id: last.id,
    seq: last.seq,
    at: last.at,
    text: bubblesToText(last.text),
    bubbles: assistant.map((item) => bubblesToText(item.text)).filter(Boolean),
  };
}

/**
 * Waits for the character's reply after `baseline`. The event stream is watched for live
 * progress (typing / activity / a reply that arrives while connected); the room's history
 * delta is the authority for the final text, so a reply is not missed when the stream
 * connects a moment after the send.
 */
function waitForReply({ roomId, baseline, timeoutSeconds }) {
  const started = Date.now();
  const deadline = started + timeoutSeconds * 1000;
  const controller = new AbortController();
  const progress = [];
  let streamReady = false;

  const streaming = eventStream({
    signal: controller.signal,
    onFrame: (frame) => {
      streamReady = true;
      const data = parseEventData(frame);
      if (!data) return;
      if (frame.event === "chat" && data.kind === "activity") {
        progress.push(`${data.state}${data.label ? `: ${data.label}` : ""}`);
        if (opts.json === false) process.stderr.write(`· ${data.state}${data.label ? ` (${data.label})` : ""}\n`);
      } else if (frame.event === "chat" && data.kind === "assistant_partial" && data.text) {
        progress.push("assistant_partial");
      }
    },
  }).catch(() => "unavailable");

  const done = (async () => {
    let delay = 700;
    while (Date.now() < deadline) {
      await sleep(delay);
      delay = Math.min(2000, Math.round(delay * 1.4));
      let delta;
      try {
        delta = await api(
          "GET",
          `/api/rooms/${encodeURIComponent(roomId)}/history/delta`,
          { query: { after_seq: baseline, limit: 200 } },
        );
      } catch (error) {
        if (error.exitCode === EXIT.noSession) throw error;
        continue; // transient; keep waiting until the deadline
      }
      const reply = replyFrom(delta);
      if (reply) return { reply, timed_out: false };
      // A stream that already closed is not worth reconnecting here; polling covers it.
    }
    return { reply: null, timed_out: true };
  })();

  return done.then((result) => {
    controller.abort();
    return { ...result, progress, stream_ready: streamReady, elapsed_s: Math.round((Date.now() - started) / 100) / 10 };
  }).catch((error) => {
    controller.abort();
    throw error;
  });
}

// ---------------------------------------------------------------- commands

async function cmdLogin() {
  const phone = (opts.phone || opts.positional[0] || "").trim();
  if (!phone) throw new BridgeError("usage", 'login --phone <E.164, 예: +821012345678>', EXIT.usage);
  if (!/^\+[1-9]\d{6,14}$/.test(phone)) {
    throw new BridgeError(
      "usage",
      `전화번호는 E.164 형식이어야 합니다 (예: +821012345678). 받은 값: ${phone.replace(/\d(?=\d{4})/g, "*")}`,
      EXIT.usage,
    );
  }
  const carrier = (opts.carrier || opts.positional[1] || "").trim().toLowerCase();
  if (carrier && !CARRIERS.has(carrier)) {
    throw new BridgeError("usage", "--carrier 는 lgu, skt, kt 중 하나입니다.", EXIT.usage);
  }

  try {
    if (readSession({ optional: true })) {
      process.stderr.write("이미 세션 파일이 있습니다. 새 로그인으로 덮어씁니다.\n");
    }
  } catch {
    process.stderr.write("기존 세션 파일을 읽을 수 없습니다. 새 로그인으로 덮어씁니다.\n");
  }

  const requested = await api("POST", "/api/login-sessions/phone-code", {
    auth: "app",
    body: { phone, region: PROFILE.deviceRegion, carrier: carrier || undefined },
    headers: signInHeaders(),
  });
  if (!requested || typeof requested.pending_id !== "string") {
    throw new BridgeError("login_failed", "인증번호 요청 응답에 pending_id 가 없습니다.", EXIT.api);
  }
  const expiresIn = Number(requested.expires_in) || 600;

  const rl = createInterface({ input: process.stdin, output: process.stderr });
  let code;
  try {
    code = (await rl.question(`SMS 인증번호 (${Math.round(expiresIn / 60)}분 유효): `)).trim();
  } finally {
    rl.close();
  }
  if (!/^\d{4,8}$/.test(code)) {
    throw new BridgeError("usage", "인증번호가 올바르지 않습니다.", EXIT.usage);
  }

  const issued = await api("POST", "/api/login-sessions", {
    auth: "app",
    body: { pending_id: requested.pending_id, code, kind: "phone_code" },
    headers: signInHeaders(),
  });
  if (!issued || typeof issued.login_session_token !== "string" || issued.login_session_token === "") {
    throw new BridgeError("login_failed", "로그인 응답에 login_session_token 이 없습니다.", EXIT.api);
  }

  let previous = {};
  try {
    previous = readSession({ optional: true }) || {};
  } catch {
    previous = {};
  }
  const saved = saveSession({
    base_url: opts.baseUrl,
    user_id: issued.user_id,
    phone_tail: phone.slice(-4),
    device_id: previous.device_id || crypto.randomUUID().toUpperCase(),
    login_session_token: issued.login_session_token,
    expires_at: issued.expires_at,
    access_token: issued.login_session_jwt,
    access_exp: decodeJwtExp(issued.login_session_jwt),
    created_at: previous.created_at || new Date().toISOString(),
  });

  const result = {
    ok: true,
    user_id: saved.user_id,
    expires_at: saved.expires_at,
    saved_to: sessionPath(),
    session_file_mode: fs.statSync(sessionPath()).mode & 0o777,
  };
  emit(result);
  return EXIT.ok;
}

async function cmdStatus() {
  const file = sessionPath();
  const session = readSession({ optional: true });
  if (!session) {
    const result = {
      ok: false,
      reason: "no_session",
      session_file: file,
      hint: `node pickle_bridge.mjs login --phone +82... (SMS 인증 1회)`,
    };
    emit(result);
    process.stderr.write(`Pickle 세션 없음: ${file}\n`);
    return EXIT.noSession;
  }
  const result = {
    ok: true,
    session_file: file,
    user_id: session.user_id ?? null,
    expires_at: session.expires_at ?? null,
    expires_in_hours: session.expires_at
      ? Math.round(((new Date(session.expires_at).getTime() - Date.now()) / 3_600_000) * 10) / 10
      : null,
    base_url: session.base_url ?? opts.baseUrl,
    updated_at: session.updated_at ?? null,
  };
  try {
    const sync = await api("GET", "/api/sync", { baseUrl: session.base_url || opts.baseUrl });
    const room = characterRoom(sync.rooms);
    Object.assign(result, {
      sync_ok: true,
      rev: sync.rev,
      rooms: Array.isArray(sync.rooms) ? sync.rooms.length : 0,
      character_room_id: room ? room.room_id : null,
      character_room_title: room ? room.title : null,
      last_seq: room ? room.last_seq : null,
    });
  } catch (error) {
    result.sync_ok = false;
    result.sync_error = error.message;
    result.ok = false;
    if (error.hint) result.hint = error.hint;
    if (error.kind) result.failure_kind = error.kind;
    if (error.status) result.http_status = error.status;
    if (error.exitCode === EXIT.noSession) result.reason = "session_dead";
  }
  emit(result);
  return result.ok ? EXIT.ok : result.reason === "session_dead" ? EXIT.noSession : EXIT.api;
}

async function cmdSend() {
  const text = (opts.text || opts.positional.join(" ")).trim();
  if (!text) throw new BridgeError("usage", 'send --text "보낼 내용" [--wait] [--timeout 120]', EXIT.usage);
  const timeoutSeconds = Number.isFinite(opts.timeout) && opts.timeout > 0 ? opts.timeout : 120;

  const { room } = await resolveRoom(opts.room);
  const baseline = await baselineSeq(room);

  let waiter;
  if (opts.wait) {
    waiter = waitForReply({ roomId: room.room_id, baseline, timeoutSeconds });
    waiter.catch(() => {}); // if the send below fails, the waiter must not surface as unhandled
    // Give the event stream a moment to connect so early progress is not missed.
    await sleep(150);
  }

  const clientMsgId = crypto.randomUUID();
  const ack = await api("POST", `/api/rooms/${encodeURIComponent(room.room_id)}/messages`, {
    body: { text, client_msg_id: clientMsgId, in_call: false },
  });

  const result = {
    ok: true,
    sent: true,
    room_id: room.room_id,
    room_title: room.title ?? null,
    client_msg_id: clientMsgId,
    seq: ack && Number.isFinite(ack.seq) ? ack.seq : null,
    responder: ack ? ack.responder ?? null : null,
    baseline,
  };

  if (waiter) {
    const waited = await waiter;
    result.wait = waited;
    result.reply = waited.reply;
    result.timed_out = waited.timed_out;
    if (!opts.json) {
      console.log(`✅ 전송 → "${room.title ?? room.room_id}" (seq ${result.seq ?? "?"})`);
      if (waited.reply) {
        console.log(`💬 Pickle:\n${waited.reply.text}`);
      } else {
        console.log(`⏳ ${timeoutSeconds}초 안에 응답이 오지 않았습니다. 메시지는 전달되었습니다.`);
      }
    }
  } else if (!opts.json) {
    console.log(`✅ 전송 → "${room.title ?? room.room_id}" (seq ${result.seq ?? "?"}, ${result.client_msg_id})`);
  }

  emit(result);
  return EXIT.ok;
}

async function cmdListen() {
  const timeoutSeconds = Number.isFinite(opts.timeout) && opts.timeout > 0 ? opts.timeout : 0;
  const deadline = timeoutSeconds ? Date.now() + timeoutSeconds * 1000 : Number.POSITIVE_INFINITY;
  let frames = 0;
  let reconnects = 0;

  process.stderr.write(
    `Pickle 이벤트 스트림 구독 중 (${timeoutSeconds ? `${timeoutSeconds}초` : "Ctrl+C 까지"})…\n`,
  );

  while (Date.now() < deadline) {
    const controller = new AbortController();
    const stopAtDeadline = setTimeout(() => controller.abort(), Math.max(0, deadline - Date.now()));
    let retryDelay = 2000;
    try {
      await eventStream({
        signal: controller.signal,
        onFrame: (frame) => {
          if (Number.isFinite(frame.retry)) retryDelay = Math.max(500, frame.retry);
          const data = parseEventData(frame);
          if (!data) return;
          frames += 1;
          if (opts.json) {
            console.log(JSON.stringify({ received_at: new Date().toISOString(), event: frame.event, data }));
            return;
          }
          if (frame.event === "chat") {
            if (data.kind === "assistant" && data.text) console.log(`💬 ${bubblesToText(data.text)}`);
            else if (data.kind === "user" && data.text) console.log(`🙋 ${data.text}`);
            else if (data.kind === "activity") console.log(`· ${data.state}${data.label ? ` (${data.label})` : ""}`);
            else if (data.kind === "assistant_partial" && data.text) console.log(`… ${bubblesToText(data.text)}`);
            else console.log(`· chat ${data.kind}`);
          } else if (frame.event === "sync") {
            console.log(`· sync rev ${data.rev}`);
          } else if (frame.event === "room") {
            console.log(`· room ${data.room_id} seq ${data.last_seq}`);
          }
        },
      });
    } catch (error) {
      if (controller.signal.aborted) break;
      if (error.exitCode === EXIT.noSession) throw error;
      process.stderr.write(`스트림 끊김: ${error.message} — ${Math.round(retryDelay)}ms 후 재연결\n`);
    } finally {
      clearTimeout(stopAtDeadline);
    }
    if (Date.now() >= deadline) break;
    reconnects += 1;
    await sleep(retryDelay);
  }

  const summary = { ok: true, frames, reconnects, timed_out: timeoutSeconds > 0 };
  if (opts.json) {
    // Events are one JSON object per line on stdout; the summary goes to stderr to keep that stream parsable.
    process.stderr.write(`${JSON.stringify(summary)}\n`);
  } else {
    emit(summary);
    console.log(`구독 종료 · 이벤트 ${frames}개 · 재연결 ${reconnects}회`);
  }
  return EXIT.ok;
}

// ---------------------------------------------------------------- main

function emit(value) {
  if (opts.json) {
    console.log(JSON.stringify(value, null, 2));
    return;
  }
  if (value && value.ok === false) {
    const detail = value.message || value.sync_error || value.hint || "";
    console.log(`❌ ${value.reason || "error"}${detail ? `: ${detail}` : ""}`);
    return;
  }
  if (value && Object.prototype.hasOwnProperty.call(value, "session_file") && value.ok) {
    const lines = [`Pickle 세션: ${value.session_file}`, `user_id: ${value.user_id ?? "-"}`];
    if (value.expires_at) lines.push(`만료: ${value.expires_at} (${value.expires_in_hours}h 남음)`);
    if (value.sync_ok !== undefined) {
      lines.push(
        value.sync_ok
          ? `sync 정상 · 방 ${value.rooms}개 · character room ${value.character_room_id} (last_seq ${value.last_seq})`
          : `sync 실패: ${value.sync_error}`,
      );
    }
    console.log(lines.join("\n"));
  }
}

function parseArgs(argv) {
  const args = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg.startsWith("--")) {
      args.push(arg);
      continue;
    }
    const [rawKey, inline] = arg.slice(2).split("=", 2);
    const key = rawKey.trim();
    const next = () => {
      if (inline !== undefined) return inline;
      index += 1;
      return argv[index];
    };
    switch (key) {
      case "json":
        opts.json = true;
        break;
      case "wait":
        opts.wait = true;
        break;
      case "help":
        opts.help = true;
        break;
      case "no-wait":
        opts.wait = false;
        break;
      case "text":
        opts.text = next() ?? "";
        break;
      case "phone":
        opts.phone = next() ?? "";
        break;
      case "carrier":
        opts.carrier = next() ?? "";
        break;
      case "room":
        opts.room = next() ?? "";
        break;
      case "state-file":
        opts.stateFile = next() ?? "";
        break;
      case "base-url":
        opts.baseUrl = next() ?? DEFAULT_BASE_URL;
        break;
      case "timeout":
        opts.timeout = Number(next());
        if (!Number.isFinite(opts.timeout) || opts.timeout < 0) {
          throw new BridgeError("usage", "--timeout 은 초 단위 숫자입니다.", EXIT.usage);
        }
        break;
      default:
        throw new BridgeError("usage", `알 수 없는 옵션: --${key}`, EXIT.usage);
    }
  }
  opts.positional = args.filter((arg) => arg !== "--");
}

const USAGE = `Pickle 브리지 (openpickle 프로토콜, Node 18+, 의존성 없음)

  node pickle_bridge.mjs login --phone +821012345678 [--carrier lgu|skt|kt]
      SMS 인증번호 1회 → .autoss_state/pickle_session.json (0600) 저장

  node pickle_bridge.mjs send --text "..." [--room <id>] [--wait] [--timeout 120]
      character 방으로 전송, --wait 이면 응답까지 대기해 출력

  node pickle_bridge.mjs status
      세션 파일·만료일·sync 상태 확인

  node pickle_bridge.mjs listen [--timeout 600]
      /api/events 실시간 구독 (Ctrl+C 로 종료)

  공통: --json  (기계 판독용 JSON)   --state-file <path>   --base-url <url>
  환경: PICKLE_STATE_DIR, PICKLE_SESSION_FILE, PICKLE_API_BASE
        PICKLE_LANGUAGE (기본 en, 앱 캡처값), PICKLE_ACCEPT_LANGUAGE
`;

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  try {
    parseArgs(rest);
  } catch (error) {
    process.stderr.write(`pickle_bridge: ${error.message}\n\n${USAGE}`);
    return EXIT.usage;
  }
  if (!command || command === "--help" || opts.help) {
    process.stdout.write(USAGE);
    return command ? EXIT.ok : EXIT.usage;
  }
  switch (command) {
    case "login":
      return await cmdLogin();
    case "status":
      return await cmdStatus();
    case "send":
      return await cmdSend();
    case "listen":
      return await cmdListen();
    default:
      process.stderr.write(`pickle_bridge: 알 수 없는 명령: ${command}\n\n${USAGE}`);
      return EXIT.usage;
  }
}

main()
  .then((code) => {
    process.exitCode = code ?? 0;
  })
  .catch((error) => {
    if (error instanceof BridgeError) {
      process.stderr.write(`pickle_bridge: ${error.message}\n`);
      if (error.hint) process.stderr.write(`힌트: ${error.hint}\n`);
      if (opts.json) {
        const payload = { ok: false, reason: error.reason, message: error.message };
        if (error.status) payload.status = error.status;
        if (error.kind) payload.kind = error.kind;
        if (error.detail) payload.detail = error.detail;
        if (error.hint) payload.hint = error.hint;
        console.log(JSON.stringify(payload, null, 2));
      }
      process.exitCode = error.exitCode;
      return;
    }
    process.stderr.write(`pickle_bridge: 예기치 못한 오류: ${error && error.stack ? error.stack : error}\n`);
    if (opts.json) console.log(JSON.stringify({ ok: false, reason: "unexpected", message: String(error && error.message) }, null, 2));
    process.exitCode = EXIT.api;
  });
