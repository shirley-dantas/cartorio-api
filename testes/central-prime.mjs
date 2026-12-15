import test from 'node:test';
import assert from 'node:assert/strict';
import { criarHandler } from '../lib/central-prime-api.js';

const SHIRLEY = 'uid_shirley_teste';
const GRAZI = 'uid_grazi_teste';
const CASO = '-caso-ficticio-alpha';
const OUTRO = '-caso-ficticio-beta';
const CHAVE = 'chave-ficticia-usada-somente-nos-testes-123456';
const TOKENS = { shirley: 's.id.token', grazi: 'g.id.token', outro: 'o.id.token' };
const AGORA = '2026-07-13T15:30:00.000Z';
const base = {
  titulo: 'Revisar dados do instrumento',
  instrucoes: 'Conferir a versão do instrumento e indicar os próximos passos.',
  resultado: 'Registrar o que falta conferir.',
  documentos: ['Minuta de exemplo'],
  responsavel: 'grazi', origem: 'whatsapp', prazo: '2026-08-01',
  prioridade: 'alta', referencia: 'msg:exemplo-1', categoria: 'minuta',
  casoId: CASO, vinculoConfirmado: true, compromissoId: 'agenda-ficticia'
};

function ambiente() {
  let banco = null;
  let versao = 0;
  let conflitos = 0;
  let leituras = 0;
  const env = {
    CENTRAL_PRIME_ATIVA: '1', CENTRAL_PRIME_DB_URL: 'https://exemplo.firebaseio.com',
    CENTRAL_PRIME_FIREBASE_API_KEY: 'publica-ficticia', CENTRAL_PRIME_SERVICO_EMAIL: 'svc@example.com',
    CENTRAL_PRIME_SERVICO_SENHA: 'senha-ficticia', CENTRAL_PRIME_SHIRLEY_UID: SHIRLEY,
    CENTRAL_PRIME_GRAZI_UID: GRAZI, CENTRAL_PRIME_CHATGPT_CHAVE: CHAVE
  };
  const json = (dados, status = 200, headers = {}) => Response.json(dados, { status, headers });
  const fetcher = async (endereco, init = {}) => {
    const url = new URL(endereco);
    if (url.pathname.endsWith(':lookup')) {
      const { idToken } = JSON.parse(init.body);
      const uid = { [TOKENS.shirley]: SHIRLEY, [TOKENS.grazi]: GRAZI, [TOKENS.outro]: 'uid_outra_pessoa' }[idToken];
      return uid ? json({ users: [{ localId: uid }] }) : json({}, 401);
    }
    if (url.pathname.endsWith(':signInWithPassword')) return json({ idToken: 'token_tecnico_ficticio', expiresIn: '3600' });
    const token = url.searchParams.get('auth');
    if (url.pathname === '/painel-operacional/restrito.json') return json(false);
    if (url.pathname === '/acesso/' + SHIRLEY + '.json') return json({ dono: true });
    if (url.pathname === '/acesso/' + GRAZI + '.json') return json({ nome: 'Conta de teste' });
    assert.equal(url.pathname, '/central-prime.json');
    assert.equal(token, 'token_tecnico_ficticio');
    if (init.method !== 'PUT') {
      leituras++;
      return json(banco, 200, { etag: '"' + versao + '"' });
    }
    if (init.headers['If-Match'] !== '"' + versao + '"') {
      conflitos++;
      return json({}, 412);
    }
    banco = JSON.parse(init.body);
    versao++;
    return json(banco);
  };
  const handler = criarHandler({ env, fetcher, relogio: () => new Date(AGORA) });
  const chamar = async (credencial, query, body, tipo = 'application/json') => {
    let status;
    let payload;
    const headers = {};
    const req = {
      method: body ? 'POST' : 'GET', query, body,
      headers: { authorization: credencial ? 'Bearer ' + credencial : '', 'content-type': tipo }
    };
    const res = {
      setHeader(nome, valor) { headers[nome] = valor; },
      status(codigo) { status = codigo; return this; },
      json(dados) { payload = dados; }
    };
    await handler(req, res);
    assert.equal(headers['Cache-Control'], 'private, no-store');
    return { status, ...payload };
  };
  const gravar = (cred, acao, chave, dados) => chamar(cred, {}, { acao, chave, dados });
  const consultar = (cred, acao, extra = {}) => chamar(cred, { acao, ...extra });
  async function cadastrar(casoId = CASO, titulo = 'Abertura — caso de exemplo') {
    return gravar(TOKENS.shirley, 'cadastrar_caso', 'cadastro:' + casoId, {
      casoId, cliente: 'Cliente Exemplo', titulo, tipo: 'Instrumento teste',
      status: 'A conferir', pendencia: 'Conferir os anexos',
      agenda: { id: 'agenda-ficticia', quando: '2026-07-20T14:00' }
    });
  }
  return { env, chamar, gravar, consultar, cadastrar, banco: () => banco, conflitos: () => conflitos, leituras: () => leituras };
}

test('API desativada, autenticação, permissões e validação', async () => {
  const a = ambiente();
  assert.equal((await a.consultar('', 'painel')).status, 401);
  assert.equal((await a.consultar(TOKENS.outro, 'painel')).status, 403);
  assert.equal(a.leituras(), 0);
  assert.equal((await a.consultar(CHAVE, 'painel')).status, 403);
  assert.equal((await a.gravar(CHAVE, 'cadastrar_caso', 'cadastro-bloqueado', { casoId: CASO })).status, 403);
  assert.equal((await a.gravar(TOKENS.grazi, 'criar', 'criacao-grazi', base)).status, 403);
  assert.equal((await a.gravar(CHAVE, 'criar', 'prazo-invalido', { ...base, prazo: '2026-02-30' })).status, 400);
  assert.equal((await a.chamar(CHAVE, {}, { dados: 'x'.repeat(25000) })).status, 413);
  a.env.CENTRAL_PRIME_ATIVA = '0';
  assert.equal((await a.consultar(CHAVE, 'buscar', { termo: 'exemplo' })).codigo, 'desativada');
  assert.equal(a.banco(), null);
});

test('busca, consulta mínima e vínculo ambíguo ficam separados até a revisão humana', async () => {
  const a = ambiente();
  assert.equal((await a.cadastrar()).status, 200);
  assert.equal((await a.cadastrar(OUTRO, 'Encerramento — caso de exemplo')).status, 200);
  const encontrados = await a.consultar(CHAVE, 'buscar', { termo: 'cliente exemplo' });
  assert.equal(encontrados.total, 2);
  assert.equal((await a.consultar(TOKENS.grazi, 'caso', { casoId: CASO })).status, 404);
  const c = await a.gravar(CHAVE, 'criar', 'origem-revisao', {
    ...base, casoId: '', indicacaoCaso: 'Cliente Exemplo', compromissoId: ''
  });
  assert.equal(c.status, 'aguarda_validacao');
  assert.equal(c.casoId, '');
  assert.equal((await a.consultar(TOKENS.grazi, 'painel')).tarefas.length, 0);
  const vinculo = { tarefaId: c.tarefaId, revisao: c.revisao, casoId: CASO };
  assert.equal((await a.gravar(CHAVE, 'validar_caso', 'bloquear-agente', vinculo)).status, 403);
  assert.equal((await a.gravar(TOKENS.shirley, 'validar_caso', 'validar-humano', vinculo)).status, 'aberta');
  const g = await a.consultar(TOKENS.grazi, 'painel');
  assert.equal(g.tarefas[0].cliente, 'Cliente Exemplo');
  assert.equal(g.tarefas[0].confianca, 'sugestao');
  assert.equal(g.casos.length, 0);
  assert.equal((await a.consultar(TOKENS.grazi, 'caso', { casoId: CASO })).status, 200);
  assert.equal((await a.consultar(TOKENS.grazi, 'caso', { casoId: OUTRO })).status, 404);
  const tarefa = { tarefaId: c.tarefaId, revisao: g.tarefas[0].revisao };
  assert.equal((await a.gravar(TOKENS.grazi, 'atualizar', 'mudar-titulo', { ...tarefa, titulo: 'Alteração bloqueada' })).status, 403);
  assert.equal((await a.gravar(TOKENS.grazi, 'atualizar', 'mudar-andamento', { ...tarefa, status: 'em_andamento' })).status, 'em_andamento');
});

test('reenvios concorrentes, duplicidade, atualização incremental e auditoria', async () => {
  const a = ambiente();
  await a.cadastrar();
  const [um, dois] = await Promise.all([
    a.gravar(CHAVE, 'criar', 'evento-ficticio-1', base),
    a.gravar(CHAVE, 'criar', 'evento-ficticio-1', base)
  ]);
  assert.ok(a.conflitos() > 0);
  assert.equal(um.tarefaId, dois.tarefaId);
  assert.equal(Object.keys(a.banco().tarefas).length, 1);
  assert.equal((await a.gravar(CHAVE, 'criar', 'evento-ficticio-1', { ...base, titulo: 'Outro título' })).codigo, 'conflito_idempotencia');
  assert.equal((await a.gravar(CHAVE, 'criar', 'evento-ficticio-2', { ...base, titulo: 'REVISAR dados do instrumênto' })).codigo, 'tarefa_semelhante');
  const patch = { tarefaId: um.tarefaId, revisao: um.revisao, referencia: 'msg:exemplo-2', prazo: '2026-08-05' };
  assert.equal((await a.gravar(CHAVE, 'atualizar', 'incremento-ficticio-1', patch)).revisao, 2);
  assert.equal((await a.gravar(CHAVE, 'atualizar', 'incremento-ficticio-2', patch)).codigo, 'revisao_desatualizada');
  const { tarefa } = await a.consultar(CHAVE, 'tarefa', { tarefaId: um.tarefaId });
  assert.equal(tarefa.instrucoes, base.instrucoes);
  assert.equal(tarefa.orientadaEm, AGORA);
  assert.equal(tarefa.prazo, patch.prazo);
  assert.equal(tarefa.ultimaEvidencia.referencia, patch.referencia);
  assert.equal(tarefa.referencia, base.referencia);
  assert.equal(tarefa.compromissoId, 'agenda-ficticia');
  assert.equal(Object.values(tarefa.historico).find(h => h.acao === 'atualizar').mudancas.prazo.anterior, base.prazo);
  assert.equal(Object.keys(a.banco().operacoes).length, 3);
});

test('conclusão expressa, tarefa concluída preservada e agenda sem mutações', async () => {
  const a = ambiente();
  await a.cadastrar();
  const c = await a.gravar(CHAVE, 'criar', 'criar-ficticio-1', base);
  const d = { tarefaId: c.tarefaId, revisao: c.revisao, nota: 'Revisão concluída', confirmada: true };
  assert.equal((await a.gravar(CHAVE, 'concluir', 'conclusao-agente', d)).status, 403);
  assert.equal((await a.gravar(TOKENS.grazi, 'concluir', 'conclusao-por-revisar', d)).codigo, 'estado_invalido');
  const p = await a.gravar(CHAVE, 'solicitar_conclusao', 'pedido-conclusao', d);
  assert.equal(p.status, 'aguarda_conclusao');
  const conf = await a.gravar(TOKENS.shirley, 'confirmar_orientacao', 'revisao-conclusao', { ...d, revisao: p.revisao });
  const fim = await a.gravar(TOKENS.grazi, 'concluir', 'conclusao-painel', { ...d, revisao: conf.revisao });
  assert.equal(fim.status, 'concluida');
  assert.equal((await a.gravar(CHAVE, 'atualizar', 'reabrir-vetado', { ...d, revisao: fim.revisao, status: 'aberta' })).codigo, 'tarefa_concluida');
  assert.equal((await a.gravar(CHAVE, 'criar', 'repetir-concluida', base)).codigo, 'tarefa_semelhante');
  assert.equal((await a.gravar(CHAVE, 'criar', 'novo-compromisso', { ...base, referencia: 'msg:12', compromissoId: 'evento-inventado' })).codigo, 'agenda_invalida');
  assert.equal((await a.gravar(CHAVE, 'criar', 'nova-orientacao', { ...base, referencia: 'msg:12' })).status, 'aberta');
  assert.equal(a.banco().casos[CASO].agenda.id, 'agenda-ficticia');
  assert.equal(a.banco().tarefas[c.tarefaId].concluidaEm, AGORA);
});
