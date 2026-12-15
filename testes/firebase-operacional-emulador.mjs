// Execute apenas com os emuladores Auth (19199) e RTDB (19100) do projeto
// demo-painel-operacional. Os dados descartáveis ficam exclusivamente no localhost.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const AUTH = 'http://127.0.0.1:19199/identitytoolkit.googleapis.com/v1';
const BANCO = 'http://127.0.0.1:19100';
const NS = 'demo-painel-operacional-default-rtdb';
const run = randomUUID();

async function cadastrar(papel) {
  const r = await fetch(AUTH + '/accounts:signUp?key=ficticia', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: papel + '-' + run + '@example.invalid', password: 'senha-ficticia', returnSecureToken: true })
  });
  assert.ok(r.ok, await r.clone().text());
  return r.json();
}

function banco(caminho, { token, metodo = 'GET', corpo, admin } = {}) {
  const url = new URL(BANCO + '/' + caminho + '.json');
  url.searchParams.set('ns', NS);
  if (token) url.searchParams.set('auth', token);
  return fetch(url, {
    method: metodo,
    headers: { 'Content-Type': 'application/json', ...(admin ? { Authorization: 'Bearer owner' } : {}) },
    body: corpo === undefined ? undefined : JSON.stringify(corpo)
  });
}

async function confirmar(caminho, opcoes, esperado) {
  const r = await banco(caminho, opcoes);
  assert.equal(r.ok, esperado, caminho + ' (' + r.status + ') ' + await r.text());
}

const [s, g, estranha, google, bot, prime] = await Promise.all(
  ['shirley', 'grazi', 'estranha', 'google', 'bot', 'prime'].map(cadastrar)
);
const mock = {
  'painel-operacional': {
    restrito: false,
    equipe: { [s.localId]: 'shirley', [g.localId]: 'grazi' },
    servicos: { [google.localId]: { appsScript: true }, [bot.localId]: { whatsapp: true } }
  },
  acesso: { [s.localId]: { nome: 'Shirley', dono: true }, [g.localId]: { nome: 'Grazi' } },
  'central-prime-servico': { [prime.localId]: true },
  casos: { ficticio: { nome: 'Somente teste' } },
  entrada: { ficticia: { status: 'teste' } },
  pedidos: { codigoficticio: { caso: 'ficticio' } }
};
await confirmar('', { admin: true, metodo: 'PUT', corpo: mock }, true);
await confirmar('casos', {}, true);
await confirmar('painel-operacional/restrito', { admin: true, metodo: 'PUT', corpo: true }, true);

for (const caminho of ['casos', 'entrada', 'jobs', 'modelos', 'geracao-estado', 'focos', 'lembretes', 'sessao_ativa']) {
  await confirmar(caminho, {}, false);
  await confirmar(caminho, { token: estranha.idToken }, false);
}
for (const conta of [s, g]) {
  await confirmar('casos', { token: conta.idToken }, true);
  await confirmar('focos/tarefa', { token: conta.idToken, metodo: 'PUT', corpo: { titulo: 'Teste' } }, true);
  await confirmar('sessao_ativa', { token: conta.idToken }, false);
  await confirmar('painel-operacional/equipe/' + conta.localId, { token: conta.idToken }, true);
  await confirmar('painel-operacional/restrito', { token: conta.idToken, metodo: 'PUT', corpo: false }, false);
}
await confirmar('jobs/lote', { token: google.idToken, metodo: 'PUT', corpo: { etapa: 'teste' } }, true);
await confirmar('entrada', { token: google.idToken }, true);
await confirmar('financeiro', { token: google.idToken }, false);
await confirmar('entrada', { token: bot.idToken }, false);
await confirmar('casos', { token: bot.idToken }, true);
await confirmar('sessao_ativa', { token: bot.idToken }, true);
await confirmar('jobs', { token: bot.idToken }, false);
await confirmar('painel-operacional/equipe/' + s.localId, { token: prime.idToken }, true);
await confirmar('central-prime', { token: prime.idToken }, true);
await confirmar('casos', { token: prime.idToken }, false);
await confirmar('pedidos', {}, false);
await confirmar('pedidos/codigoficticio', {}, true);
await confirmar('pedidos/codigoficticio', { metodo: 'PUT', corpo: { alterado: true } }, false);
await confirmar('pedidos/codigoficticio', { token: google.idToken, metodo: 'PUT', corpo: { aprovado: true } }, true);
console.log('Regras conferidas no Firebase Emulator para equipe, serviços, links e ativação.');
