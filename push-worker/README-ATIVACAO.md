# Ativação do push do App de Treinos — o único passo do Djonathan

O app (v5.8) já está pronto: pede a permissão com a frase simples no primeiro ✓,
registra a assinatura do aluno no formulário de registros (marcador
`push-inscricao;`) e, a cada série marcada, chama `POST /agendar` deste serviço.
Falta só publicar este Worker na conta gratuita da Cloudflare — **isso só o
Djonathan pode fazer, porque a conta é dele** (não criamos conta em nome dele).

## Passo dele (uma sentada, ~5 toques, gratuito)

1. Criar a conta gratuita em https://dash.cloudflare.com/sign-up (e-mail e senha dele).
2. No painel: **Workers & Pages → Create → Import a repository** (conectar o GitHub
   dele) → escolher o repositório `djonathanfortes2-alt.github.io` e, em
   **Root directory**, indicar `push-worker` → **Deploy**.
   *(Se preferir sem GitHub: Workers & Pages → Create Worker → nome
   `app-treinos-push` → Deploy → Edit code → colar o conteúdo de
   `src/worker.js`… mas aí os bindings do Durable Object precisam ser criados
   à mão em Settings → Bindings; o caminho do repositório já traz tudo do
   `wrangler.toml`, por isso é o recomendado.)*
3. No Worker publicado: **Settings → Variables and Secrets → Add → Secret**,
   nome `VAPID_PRIVATE_KEY`, valor = a chave privada que o Muse passa a ele
   na hora (guardada fora do repositório, em
   `hidden_files/push-vapid.json` do projeto do app). **Nunca** colar essa
   chave em arquivo do repositório.
4. Mandar para o Muse a URL do Worker que aparece no painel
   (formato `https://app-treinos-push.<conta>.workers.dev`).

## Depois disso (Muse faz, sem ele)

- Preencher `PUSH_ENDPOINT` no `app/index.html` com a URL do Worker e republicar
  o app (vira v5.8.1). A partir daí o agendamento sai do modo inerte.
- Teste de ponta a ponta com o Aluno Teste.

## Como funciona (resumo)

- Aluno marca a série (✓) → o app conta o descanso daquele exercício e faz
  `POST /agendar {subscription, delaySeconds, aluno, url}` neste Worker.
- O Worker entrega o pedido ao Durable Object `AgendaPush`, que guarda o
  aviso e programa `setAlarm` para a hora exata.
- Na hora, o alarme acorda o objeto, que monta o Web Push (VAPID + criptografia
  aes128gcm, lib `@block65/webcrypto-web-push`, com a correção do cabeçalho
  `Authorization` para o formato `vapid t=…, k=…`, que o FCM/Android exige)
  e entrega ao serviço de push do navegador (Apple/Google/Mozilla).
- O `sw.js` do app recebe (`push`), mostra "Descanso acabou ⏰ / Bora pra
  próxima série!" com o ícone do app e, no toque (`notificationclick`), abre
  o app já em `?aluno=<token>` daquele aluno.

## Limites honestos

- iPhone: push só no app **instalado na tela inicial** (iOS 16.4+) e com a
  permissão concedida dentro dele. Android: Chrome, instalado ou não.
- Se o aluno negar a permissão, nada muda: vale o alerta atual (som/tela com
  o app aberto + Wake Lock).
- Plano gratuito da Cloudflare: 100 mil requisições/dia no Worker e Durable
  Objects SQLite incluídos — de sobra para a base de alunos.
