import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { criarHandler } from '../lib/central-prime-mcp.js';
import { consultar, gravar } from '../lib/central-prime.js';

const RECURSO = 'https://prime.example.invalid/mcp/central-prime';
const ISSUER = 'https://login.example.invalid';
const SUB = 'conta-ficticia-shirley';
const AGO = '2026-07-13T15:30:00.000Z';
const ATOR = { uid: 'uid_ficticio_shirley', pessoa: 'shirley', canal: 'chatgpt' };
const CASO = '-caso-ficticio-mcp';

test('MCP usa OAuth por conta, aplica a API ao painel e confirma gravações idempotentes', async t => {
  const { privateKey, publicKey } = await generateKeyPair('RS256', { extractable: true });
  const intruso = await generateKeyPair('RS256');
  const jwk = { ...await exportJWK(publicKey), kid: 'chave-ficticia', alg: 'RS256', use: 'sig' };
  const env = {
    CENTRAL_PRIME_ATIVA: '1', CENTRAL_PRIME_MCP_ATIVO: '1', CENTRAL_PRIME_MCP_URL: RECURSO,
    CENTRAL_PRIME_MCP_EMISSOR: ISSUER, CENTRAL_PRIME_MCP_SHIRLEY_SUB: SUB
  };
  const estado = {};
  const contatos = { chamadas: 0 };
  gravar(estado, {
    acao: 'cadastrar_caso', chave: 'cadastro-ficticio-mcp',
    dados: { casoId: CASO, cliente: 'Pessoa Fictícia', titulo: 'Inventário Alfa' }
  }, { ...ATOR, canal: 'painel' }, AGO);

  const fetcher = async (url) => {
    if (String(url) === ISSUER + '/.well-known/oauth-authorization-server') {
      return Response.json({ issuer: ISSUER, jwks_uri: ISSUER + '/jwks' });
    }
    assert.equal(String(url), ISSUER + '/jwks');
    return Response.json({ keys: [jwk] });
  };
  const servico = {
    configurar: () => ({}),
    atorIntegracao: async () => { contatos.chamadas++; return ATOR; },
    ler: async (_cfg, q, ator) => consultar(estado, q, ator),
    gravar: async (_cfg, c, ator) => gravar(estado, c, ator, AGO)
  };
  const handler = criarHandler({ env, fetcher, servico });
  const server = createServer((req, res) => {
    const rota = req.url.startsWith('/.well-known/') ? 'central-prime-mcp-metadata' : 'central-prime-mcp';
    req.query = { rota };
    res.status = code => { res.statusCode = code; return res; };
    res.json = data => { res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify(data)); };
    return handler(req, res);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const dominio = 'http://127.0.0.1:' + server.address().port;
  const endereco = dominio + '/mcp/central-prime';

  function oauth({ sub = SUB, aud = RECURSO, iss = ISSUER, scope = 'prime:orientacoes', exp = '5m', chave = privateKey } = {}) {
    return new SignJWT({ scope })
      .setProtectedHeader({ alg: 'RS256', kid: 'chave-ficticia' })
      .setIssuer(iss).setSubject(sub).setAudience(aud).setIssuedAt().setExpirationTime(exp)
      .sign(chave);
  }
  const request = (token, mensagem = { jsonrpc: '2.0', method: 'tools/list', id: 1 }) => fetch(endereco, {
    method: 'POST', body: JSON.stringify(mensagem),
    headers: {
      'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
      ...(token ? { Authorization: 'Bearer ' + token } : {})
    }
  });

  const metadata = await fetch(dominio + '/.well-known/oauth-protected-resource/mcp/central-prime');
  assert.equal(metadata.status, 200);
  assert.deepEqual(await metadata.json(), {
    resource: RECURSO, authorization_servers: [ISSUER], scopes_supported: ['prime:orientacoes'],
    bearer_methods_supported: ['header'], resource_name: 'Central de Gestão Prime'
  });
  const acesso = await request('');
  assert.equal(acesso.status, 401);
  assert.match(acesso.headers.get('www-authenticate'), /resource_metadata="https:\/\/prime.example.invalid\/\.well-known\/oauth-protected-resource\/mcp\/central-prime"/);
  assert.equal((await request(await oauth({ aud: 'https://outra.example.invalid/mcp' }))).status, 401);
  assert.equal((await request(await oauth({ iss: 'https://outro.example.invalid/' }))).status, 401);
  assert.equal((await request(await oauth({ exp: '1m ago' }))).status, 401);
  assert.equal((await request(await oauth({ chave: intruso.privateKey }))).status, 401);
  assert.equal((await request(await oauth({ sub: 'conta-ficticia-estranha' }))).status, 403);
  const escopo = await request(await oauth({ scope: 'openid' }));
  assert.equal(escopo.status, 403);
  assert.match(escopo.headers.get('www-authenticate'), /insufficient_scope/);
  assert.equal(contatos.chamadas, 0, 'requisições recusadas não acessam o painel');

  const token = await oauth();
  const transporte = new StreamableHTTPClientTransport(new URL(endereco), {
    requestInit: { headers: { Authorization: 'Bearer ' + token } }
  });
  const client = new Client({ name: 'cliente-mcp-teste', version: '1.0.0' });
  await client.connect(transporte);
  t.after(() => client.close());
  const { tools } = await client.listTools();
  assert.equal(tools.length, 6);
  assert.equal(tools.find(x => x.name === 'buscar_casos').annotations.readOnlyHint, true);
  assert.equal(tools.find(x => x.name === 'criar_orientacao').annotations.readOnlyHint, false);
  assert.ok(!tools.some(x => x.name === 'concluir' || x.name.includes('enviar')));
  const r = await client.callTool({ name: 'buscar_casos', arguments: { termo: 'inventário alfa' } });
  assert.equal(r.structuredContent.casos[0].id, CASO);
  const args = {
    chave: 'mensagem-ficticia-whatsapp-1', casoId: CASO, vinculoConfirmado: true,
    titulo: 'Conferir dados do inventário', instrucoes: 'Revisar o endereço fictício na minuta.',
    responsavel: 'grazi', origem: 'chatgpt', prazo: '2026-07-16', prioridade: 'alta'
  };
  const criada = await client.callTool({ name: 'criar_orientacao', arguments: args });
  const repetida = await client.callTool({ name: 'criar_orientacao', arguments: args });
  assert.equal(criada.structuredContent.status, 'aberta');
  assert.ok(repetida.structuredContent.repetida);
  assert.equal(criada.structuredContent.tarefaId, repetida.structuredContent.tarefaId);
  const painel = consultar(estado, { acao: 'painel' }, { pessoa: 'grazi', canal: 'painel', uid: 'uid_ficticio_grazi' });
  assert.equal(painel.tarefas.length, 1);
  assert.equal(painel.tarefas[0].confianca, 'sugestao');
  assert.equal(painel.tarefas[0].cliente, 'Pessoa Fictícia');
  const tentativa = await client.callTool({ name: 'solicitar_conclusao', arguments: {
    chave: 'solicitar-conclusao-ficticia', tarefaId: criada.structuredContent.tarefaId,
    revisao: criada.structuredContent.revisao, nota: 'Minuta fictícia revisada'
  } });
  assert.equal(tentativa.structuredContent.status, 'aguarda_conclusao');

  env.CENTRAL_PRIME_MCP_ATIVO = '0';
  assert.equal((await request(token)).status, 503);
});
