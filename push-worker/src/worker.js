// App de Treinos — serviço de disparo do Web Push (Cloudflare Worker)
// =====================================================================
// Papel: receber do app o pedido "avisa este aluno daqui a X segundos"
// (fim do descanso), SEGURAR o pedido até a hora certa e então enviar o
// Web Push de verdade — é isso que faz a notificação chegar com a tela
// bloqueada / app fechado (iPhone instalado na tela inicial, iOS 16.4+;
// Android no Chrome).
//
// Como agenda sem servidor sempre ligado: um Durable Object (classe
// AgendaPush, armazenamento SQLite — incluído no plano GRATUITO da
// Cloudflare) guarda os avisos e programa um alarme (setAlarm) para o
// aviso mais próximo; o alarme acorda o objeto na hora e ele envia.
//
// Custo: plano Workers Free (100 mil requisições/dia; Durable Objects
// SQLite incluídos). Para ~15 alunos, é folga de sobra.
//
// Segredos (NUNCA neste código nem no repositório):
//   VAPID_PRIVATE_KEY — secret do Worker (painel da Cloudflare ou
//                       `wrangler secret put VAPID_PRIVATE_KEY`).
// Variáveis (wrangler.toml, sem segredo):
//   VAPID_PUBLIC_KEY  — a mesma chave pública que está no app.
//   VAPID_SUBJECT     — URL do app (identificação VAPID).
//
// Endpoints:
//   POST /agendar  { subscription, delaySeconds, aluno, url }
//                  -> 202 { ok, disparaEm }  (delaySeconds: 5..1800)
//   GET  /         -> texto de saúde ("app-treinos-push ok")
import { buildPushPayload } from "@block65/webcrypto-web-push";

var TITULO = "Descanso acabou ⏰";
var CORPO = "Bora pra próxima série!";
var ORIGENS = ["https://djonathanfortes2-alt.github.io"];

function cors(req) {
  var origem = req.headers.get("Origin") || "";
  var h = {
    "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  };
  if (ORIGENS.indexOf(origem) !== -1) h["Access-Control-Allow-Origin"] = origem;
  return h;
}
function json(req, status, obj) {
  var h = cors(req); h["Content-Type"] = "application/json";
  return new Response(JSON.stringify(obj), { status: status, headers: h });
}

// Envia UM push. Devolve o status HTTP do serviço de push do navegador
// (201/200 = entregue ao serviço; 404/410 = assinatura morta).
async function enviarPush(env, subscription, dados) {
  var vapid = {
    subject: env.VAPID_SUBJECT,
    publicKey: env.VAPID_PUBLIC_KEY,
    privateKey: env.VAPID_PRIVATE_KEY
  };
  var mensagem = {
    data: JSON.stringify(dados),
    options: { ttl: 600, urgency: "high" }
  };
  var reqPush = await buildPushPayload(mensagem, subscription, vapid);
  // A lib pode devolver { endpoint, init } (v1) ou direto o RequestInit
  // (v2) — normaliza os dois formatos.
  var endpoint = reqPush.endpoint || subscription.endpoint;
  var init = reqPush.init || reqPush;
  // Correção conhecida: versões antigas da lib emitem o cabeçalho VAPID no
  // rascunho antigo ("Authorization: WebPush <jwt>"), que o FCM (Android)
  // rejeita com 403. Reescreve para o formato atual "vapid t=<jwt>, k=<pub>".
  try {
    var headers = new Headers(init.headers || {});
    var auth = headers.get("Authorization") || headers.get("authorization");
    if (auth) {
      var m = /^WebPush\s+(.+)$/i.exec(auth.trim());
      if (m) headers.set("Authorization", "vapid t=" + m[1].trim() + ", k=" + env.VAPID_PUBLIC_KEY);
      init = Object.assign({}, init, { headers: headers });
    }
  } catch (e) {}
  var resp = await fetch(endpoint, init);
  return resp.status;
}

export class AgendaPush {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
  }
  // Guarda o aviso e (re)programa o alarme para o aviso mais próximo.
  async fetch(req) {
    var corpo = await req.json();
    var disparaEm = Date.now() + corpo.delaySeconds * 1000;
    var id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    var chave = "job:" + String(disparaEm).padStart(16, "0") + ":" + id;
    await this.ctx.storage.put(chave, {
      subscription: corpo.subscription,
      url: corpo.url || "https://djonathanfortes2-alt.github.io/app/"
    });
    var atual = await this.ctx.storage.getAlarm();
    if (atual === null || disparaEm < atual) await this.ctx.storage.setAlarm(disparaEm);
    return new Response(JSON.stringify({ ok: true, disparaEm: disparaEm }), {
      headers: { "Content-Type": "application/json" }
    });
  }
  // Acordado pelo alarme: envia tudo que já venceu e agenda o próximo.
  async alarm() {
    var agora = Date.now();
    var todos = await this.ctx.storage.list({ prefix: "job:" });
    var proximo = null;
    for (var entrada of todos) {
      var chave = entrada[0], job = entrada[1];
      var quando = parseInt(chave.split(":")[1], 10);
      if (quando <= agora + 500) {
        try {
          await enviarPush(this.env, job.subscription, {
            title: TITULO, body: CORPO, url: job.url, tag: "descanso-treino"
          });
        } catch (e) { /* assinatura morta/erro de rede: descarta o aviso */ }
        await this.ctx.storage.delete(chave);
      } else if (proximo === null || quando < proximo) {
        proximo = quando;
      }
    }
    if (proximo !== null) await this.ctx.storage.setAlarm(proximo);
  }
}

export default {
  async fetch(req, env) {
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(req) });
    var url = new URL(req.url);
    if (req.method === "GET" && url.pathname === "/") {
      return new Response("app-treinos-push ok", { headers: { "Content-Type": "text/plain" } });
    }
    if (req.method === "POST" && url.pathname === "/agendar") {
      var corpo;
      try { corpo = await req.json(); } catch (e) { return json(req, 400, { ok: false, erro: "json invalido" }); }
      var sub = corpo && corpo.subscription;
      if (!sub || typeof sub.endpoint !== "string" || sub.endpoint.indexOf("https://") !== 0 ||
          !sub.keys || typeof sub.keys.p256dh !== "string" || typeof sub.keys.auth !== "string") {
        return json(req, 400, { ok: false, erro: "subscription invalida" });
      }
      var seg = Math.round(Number(corpo.delaySeconds) || 0);
      if (!(seg >= 5 && seg <= 1800)) return json(req, 400, { ok: false, erro: "delaySeconds fora de 5..1800" });
      var id = env.AGENDA.idFromName("global");
      var stub = env.AGENDA.get(id);
      var resp = await stub.fetch("https://agenda/agendar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subscription: sub, delaySeconds: seg, url: typeof corpo.url === "string" ? corpo.url : "" })
      });
      var dados = await resp.json();
      return json(req, 202, dados);
    }
    return json(req, 404, { ok: false, erro: "rota nao encontrada" });
  }
};
