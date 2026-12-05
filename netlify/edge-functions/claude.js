// Netlify の中の係：ブラウザからの頼みを、Anthropic（Claude）に取りつぐ
// ・キーは Netlify の「環境変数」ANTHROPIC_API_KEY に入れる（ファイルには書かない）
// ・気づき・布置の頼み方と NVC のリストは、この係の中だけで使う（公開するページには入れない）
// ・ログインしている人（Firebase の印を持つ人）の頼みだけを通す

import { journeyLetter } from "../../journey-prompt.js";
import { constellationLetter, constellationText, constellationRules } from "../../constellation-prompt.js";
import { needsList } from "../../nvc-lists.js";
import { firebaseConfig } from "../../firebase-acp.js";

const projectId = firebaseConfig.projectId;
const allowModels = ["claude-haiku-5-5", "claude-sonnet-5-5"];   // 使ってよいモデル
const maxTokens = 16000;                                         // 1回の上限
const allowFields = ["model", "max_tokens", "system", "messages", "output_config"];

// ===== ① ログインの印（Firebase の ID トークン）を確かめる =====
const keysUrl = "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";
let keysCache = null;
let keysTime = 0;

async function googleKeys() {
  if (keysCache && Date.now() - keysTime < 3600 * 1000) return keysCache;   // 1時間は使いまわす
  const res = await fetch(keysUrl);
  keysCache = (await res.json()).keys;
  keysTime = Date.now();
  return keysCache;
}

function fromBase64url(text) {
  const b64 = text.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((text.length + 3) % 4);
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

// 正しい印なら、その人の番号（uid）を返す。だめなら null
async function checkLogin(token) {
  try {
    const [h, p, s] = token.split(".");
    const head = JSON.parse(new TextDecoder().decode(fromBase64url(h)));
    const body = JSON.parse(new TextDecoder().decode(fromBase64url(p)));
    const now = Math.floor(Date.now() / 1000);
    if (head.alg != "RS256") return null;
    if (body.aud != projectId) return null;                                     // このアプリの印か
    if (body.iss != "https://securetoken.google.com/" + projectId) return null;
    if (!body.sub || body.exp < now || body.iat > now + 300) return null;       // 期限が切れていないか
    const jwk = (await googleKeys()).find((k) => k.kid == head.kid);
    if (!jwk) return null;
    const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, fromBase64url(s), new TextEncoder().encode(h + "." + p));
    return ok ? body.sub : null;
  } catch (e) {
    return null;
  }
}

// ===== ② しるし（@@…）を、本物の頼み方に差しかえる =====
// 公開するページには、頼み方の代わりに「しるし」だけが入っている
export function fill(text) {
  if (typeof text != "string") return text;
  // 布置の1回分：「@@constellation:回@@物語」
  const one = text.match(/^@@constellation:(\d)@@([\s\S]*)$/);
  if (one) return constellationLetter(one[2], Number(one[1]), needsList);
  // 布置の3回分の答え → ACP に渡す「内的な根拠」の文
  text = text.replace(/@@CT@@([\s\S]*?)@@\/CT@@/g, function (all, json) {
    try { return constellationText(JSON.parse(json)); } catch (e) { return ""; }
  });
  return text
    .split("@@journey").join(journeyLetter(needsList))
    .split("@@constellationRules").join(constellationRules)
    .split("@@needs").join(needsList.join("、"));
}

function errorJson(message, status) {
  return new Response(JSON.stringify({ type: "error", error: { type: "proxy_error", message: message } }), {
    status: status,
    headers: { "content-type": "application/json" }
  });
}

// ===== ③ 取りつぐ =====
export default async function (req) {
  if (req.method != "POST") return errorJson("POST だけを受けつけます", 405);

  const uid = await checkLogin((req.headers.get("authorization") || "").replace(/^Bearer\s+/i, ""));
  if (!uid) return errorJson("ログインしてください", 401);

  let asked;
  try {
    const raw = await req.text();
    if (raw.length > 400000) return errorJson("頼みが長すぎます", 413);
    asked = JSON.parse(raw);
  } catch (e) {
    return errorJson("頼みの形がちがいます", 400);
  }
  if (!allowModels.includes(asked.model)) return errorJson("このモデルは使えません", 400);

  // 使ってよい項目だけを写す
  const body = {};
  allowFields.forEach(function (k) { if (asked[k] !== undefined) body[k] = asked[k]; });
  body.max_tokens = Math.min(Number(body.max_tokens) || 1000, maxTokens);
  body.system = fill(body.system);
  body.messages = (Array.isArray(body.messages) ? body.messages : []).map(function (m) {
    return { role: m.role, content: fill(m.content) };
  });

  const key = Netlify.env.get("ANTHROPIC_API_KEY");
  if (!key) return errorJson("キーが設定されていません", 500);

  // Anthropic には、ふつうの（流さない）頼み方で送る
  const upstream = fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify(body)
  });

  // ブラウザには、すぐに返し始める（40秒の決まりに当たらないように）。
  // 返事を待つあいだは、5秒ごとに空白を1つ流して、つながりを保つ（JSON の前の空白は、読むときに無視される）
  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const timer = setInterval(function () { controller.enqueue(enc.encode(" ")); }, 5000);
      try {
        const res = await upstream;
        const text = await res.text();
        controller.enqueue(enc.encode(text));            // Anthropic のエラーも、そのまま渡す（type: "error"）
      } catch (e) {
        controller.enqueue(enc.encode(JSON.stringify({ type: "error", error: { type: "proxy_error", message: "Anthropic とつながりませんでした" } })));
      }
      clearInterval(timer);
      controller.close();
    }
  });
  return new Response(stream, { headers: { "content-type": "application/json", "cache-control": "no-store" } });
}

export const config = { path: "/api/claude" };
