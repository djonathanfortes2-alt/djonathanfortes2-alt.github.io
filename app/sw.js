// App de Treinos — service worker (v5.7)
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
var CACHE = "apptreinos-v57";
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
