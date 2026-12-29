// App de Treinos — service worker (v6.1)
//
// Papel dele: (1) tornar o app instalável de verdade no Android — sem um
// service worker ativo o Chrome não oferece a instalação pelo botão;
// (2) guardar uma cópia do app para ele abrir mesmo sem internet.
//
// Estratégia: REDE PRIMEIRO. Online, o app sempre busca a versão e os dados
// mais novos (professor publica, aluno recebe sem reinstalar); o cache só
// entra como reserva quando a rede falha. Envios do aluno (cargas/cadastro)
// são POST para outro domínio e não passam por aqui.
// v5.3: nome de cache NOVO a cada publicação — é ele que faz o service
// worker antigo ser substituído (o install já chama skipWaiting e o
// activate já chama clients.claim, então a versão nova assume na hora e a
// página aberta recarrega pelo controllerchange).
var CACHE = "apptreinos-v61";
var ESSENCIAIS = [
  "./",
  "./index.html",
  "./dados.js",
  "./manifest.json",
  "./icon-192.png",
  "./icon-512.png",
  "./apple-touch-icon.png"
];

self.addEventListener("install", function (e) {
  e.waitUntil(
    caches.open(CACHE)
      .then(function (c) { return c.addAll(ESSENCIAIS); })
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener("activate", function (e) {
  e.waitUntil(
    caches.keys()
      .then(function (ks) {
        return Promise.all(ks.map(function (k) {
          return k === CACHE ? null : caches.delete(k);
        }));
      })
      .then(function () { return self.clients.claim(); })
  );
});

// ---------- Web Push (v5.8): aviso de fim de descanso com o app fechado ----------
// Quem DISPARA é o serviço de push (Cloudflare Worker em push-worker/, que
// agenda com Durable Object e envia na hora certa usando a chave VAPID
// privada, que fica SÓ lá como secret). Este service worker só RECEBE:
// mostra a notificação do sistema e, no toque, abre/foca o app já na tela
// do treino daquele aluno (a URL vem no corpo do push e preserva
// ?aluno=<token>). Sem o serviço ativo, nenhum push chega e nada muda:
// o alerta com o app aberto (som/tela) segue como sempre foi.
self.addEventListener("push", function (e) {
  var dados = {};
  try { dados = e.data ? e.data.json() : {}; } catch (err) {
    try { dados = { body: e.data ? e.data.text() : "" }; } catch (err2) {}
  }
  var titulo = dados.title || "Descanso acabou ⏰";
  var opcoes = {
    body: dados.body || "Bora pra próxima série!",
    icon: "icon-192.png",
    badge: "icon-192.png",
    tag: dados.tag || "descanso-treino",
    renotify: true,
    data: { url: dados.url || "./" }
  };
  if (dados.vibrate !== false) opcoes.vibrate = [220, 90, 220, 90, 420];
  e.waitUntil(self.registration.showNotification(titulo, opcoes));
});

self.addEventListener("notificationclick", function (e) {
  e.notification.close();
  var alvo = (e.notification.data && e.notification.data.url) || "./";
  var urlAlvo;
  try { urlAlvo = new URL(alvo, self.registration.scope).href; } catch (err) { urlAlvo = self.registration.scope; }
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (janelas) {
      for (var i = 0; i < janelas.length; i++) {
        var j = janelas[i];
        if (j.url.indexOf(self.registration.scope) === 0 && "focus" in j) {
          // Janela do app já aberta: foca e, se ela está noutro aluno/URL,
          // navega para a URL do aviso (preserva o ?aluno=<token>).
          if (j.url !== urlAlvo && "navigate" in j) {
            return j.navigate(urlAlvo).then(function (nj) { return (nj || j).focus(); }).catch(function () { return j.focus(); });
          }
          return j.focus();
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(urlAlvo);
      return null;
    })
  );
});

self.addEventListener("fetch", function (e) {
  var req = e.request;
  if (req.method !== "GET") return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // dados.js (e o index) NUNCA podem vir do cache HTTP do navegador/CDN:
  // o GitHub Pages serve esses arquivos com cache de minutos, e era isso
  // que fazia o painel do professor abrir com cargas antigas mesmo com o
  // SW em "rede primeiro" — o fetch comum respeita o cache HTTP. Com
  // cache:"no-store" a busca ignora qualquer cópia guardada.
  var fresco = url.pathname.endsWith("dados.js") || url.pathname.endsWith("index.html") || url.pathname.endsWith("/");
  e.respondWith(
    fetch(req, fresco ? { cache: "no-store" } : undefined).then(function (resp) {
      var copia = resp.clone();
      caches.open(CACHE).then(function (c) { c.put(req, copia); });
      return resp;
    }).catch(function () {
      return caches.match(req, { ignoreSearch: true });
    })
  );
});
