import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { criarFirebaseOperacional } from '../lib/firebase-operacional.js';
import acessoOperacional from '../lib/acesso-operacional.js';
const { criarAcessoOperacional } = acessoOperacional;

const env = {
  CARTORIO_FIREBASE_API_KEY: 'chave-ficticia',
  CARTORIO_FIREBASE_EMAIL: 'automacao@example.test',
  CARTORIO_FIREBASE_SENHA: 'senha-ficticia',
  CARTORIO_PAINEL_UIDS: 'conta_ficticia_1,conta_ficticia_2',
  CARTORIO_INTERNO_SEGREDO: 'segredo-ficticio-somente-teste'
};

test('Firebase do bot reutiliza a sessão e não repete gravação que o banco recusou', async () => {
  let logins = 0;
  const operacoes = [];
  const fb = criarFirebaseOperacional({ env, fetcher: async (url, req) => {
    if (url.includes('identitytoolkit')) {
      logins++;
      assert.equal(JSON.parse(req.body).email, env.CARTORIO_FIREBASE_EMAIL);
      return Response.json({ idToken: 'token-ficticio-' + logins, expiresIn: '3600' });
    }
    const pedido = new URL(url);
    assert.equal(pedido.host, 'homologacao.example.test');
    assert.equal(pedido.searchParams.get('auth'), 'token-ficticio-' + logins);
    operacoes.push(req.method);
    return req.method === 'PUT' ? Response.json({}, { status: 401 }) : Response.json({});
  } });
  await Promise.all([1, 2].map(() => fb.requisitar('homologacao.example.test', '/casos.json', 'GET')));
  assert.equal(logins, 1);
  await assert.rejects(fb.requisitar('homologacao.example.test', '/casos.json', 'PUT', {}), /não confirmou/);
  assert.equal(operacoes.filter(m => m === 'PUT').length, 1);
  await fb.requisitar('homologacao.example.test', '/casos.json', 'GET');
  assert.equal(logins, 2);
  assert.throws(() => criarFirebaseOperacional({ env: { CARTORIO_FIREBASE_SENHA: 'isolada' } }).configuracao(), /incompleta/);
});

test('A Vercel só libera as operações da equipe para os dois UIDs autorizados', async () => {
  const acesso = criarAcessoOperacional({ env, fetcher: async (url, req) => {
    if (url.includes('/painel-operacional/restrito.json')) return Response.json(false);
    assert.match(url, /accounts:lookup/);
    const { idToken } = JSON.parse(req.body);
    return Response.json({ users: [{ localId: idToken }] });
  } });
  async function consultar(token) {
    const res = { status(n) { this.codigo = n; return this; }, json(d) { this.dados = d; } };
    const autorizado = await acesso.autorizar({ headers: token ? { authorization: 'Bearer ' + token } : {} }, res);
    return [autorizado, res.codigo];
  }
  assert.deepEqual(await consultar(), [false, 401]);
  assert.deepEqual(await consultar('conta_ficticia_1'), [true, undefined]);
  assert.deepEqual(await consultar('conta_ficticia_2'), [true, undefined]);
  assert.deepEqual(await consultar('conta_ficticia_3'), [false, 403]);
  assert.deepEqual(acesso.camposDrive(), { cartorioInternoSegredo: env.CARTORIO_INTERNO_SEGREDO });
  const incompleto = criarAcessoOperacional({ env: { CARTORIO_INTERNO_SEGREDO: env.CARTORIO_INTERNO_SEGREDO } });
  const no = { status(codigo) { this.codigo = codigo; return this; }, json() {} };
  assert.equal(await incompleto.autorizar({}, no), false);
  assert.equal(no.codigo, 503);
});

test('Apps Script protege ações internas e preserva ações já protegidas pelo código do cliente', () => {
  const fonte = readFileSync(new URL('../apps-script/cartorio-drive-api.js', import.meta.url), 'utf8');
  const props = {};
  const chamadas = [];
  const cache = new Map();
  const ctx = {
    PropertiesService: { getScriptProperties: () => ({ getProperty: chave => props[chave] || null }) },
    CacheService: { getScriptCache: () => ({
      get: chave => cache.get(chave),
      put: (chave, valor) => cache.set(chave, valor)
    }) },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      computeDigest: (_, texto) => createHash('sha256').update(texto).digest(),
      base64EncodeWebSafe: dados => Buffer.from(dados).toString('base64url')
    },
    UrlFetchApp: { fetch: (url, opts) => {
      chamadas.push({ url, opts });
      const d = url.includes('signInWithPassword') ? { idToken: 'token-tecnico', expiresIn: '3600' }
        : url.includes('accounts:lookup') ? { users: [{ localId: JSON.parse(opts.payload).idToken }] } : {};
      return { getResponseCode: () => 200, getContentText: () => JSON.stringify(d) };
    } }
  };
  const inicio = fonte.indexOf('function firebaseConfigOperacional');
  const fim = fonte.indexOf('function firebaseLer(caminho)');
  const igual = fonte.slice(fonte.indexOf('function segredoIgual'), fonte.indexOf('function entradaReceber'));
  vm.runInNewContext('const FIREBASE_URL="https://homologacao.example.test";\n' + fonte.slice(inicio, fim) + igual, ctx);
  assert.equal(ctx.autorizarDriveOperacional('criar-pasta', {}), true);
  Object.assign(props, env);
  assert.equal(ctx.autorizarDriveOperacional('criar-pasta', {}), false);
  assert.equal(ctx.autorizarDriveOperacional('pagamento-ver', { cartorioIdToken: 'conta_ficticia_3' }), false);
  assert.equal(ctx.autorizarDriveOperacional('criar-pasta', { cartorioIdToken: 'conta_ficticia_2' }), true);
  assert.equal(ctx.autorizarDriveOperacional('gerar-e-criar-minuta', { cartorioInternoSegredo: env.CARTORIO_INTERNO_SEGREDO }), true);
  assert.equal(ctx.autorizarDriveOperacional('cliente-arquivo', {}), true);
  ctx.firebaseFetchOperacional('/casos/teste', {});
  ctx.firebaseFetchOperacional('/casos/teste', {});
  assert.equal(chamadas.filter(c => c.url.includes('signInWithPassword')).length, 1);
  assert.equal(chamadas.filter(c => c.url.endsWith('/casos/teste.json?auth=token-tecnico')).length, 2);
});
