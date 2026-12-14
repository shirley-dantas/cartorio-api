// Domínio da integração. As mutações são aplicadas no servidor sob CAS do Firebase.
const { createHash, randomUUID } = require('node:crypto');

const PESSOAS = ['shirley', 'grazi'];
const PRIORIDADES = ['baixa', 'normal', 'alta', 'urgente'];
const CATEGORIAS = ['retorno', 'prazo', 'minuta', 'assinatura', 'documentos', 'cobranca', 'sem_movimento', 'comercial', 'outra'];
const ORIGENS = ['chatgpt', 'whatsapp', 'email', 'agenda', 'painel'];
const ESTADOS = ['aberta', 'em_andamento', 'aguarda_validacao', 'aguarda_conclusao', 'concluida'];
const CAMPOS = ['titulo', 'instrucoes', 'responsavel', 'prioridade', 'prazo', 'documentos', 'resultado', 'categoria'];

class ErroPrime extends Error {
  constructor(status, codigo, mensagem, detalhes) {
    super(mensagem);
    Object.assign(this, { status, codigo, detalhes });
  }
}

function exigir(condicao, mensagem, codigo = 'entrada_invalida', status = 400, detalhes) {
  if (!condicao) throw new ErroPrime(status, codigo, mensagem, detalhes);
}

function texto(valor, campo, max, obrigatorio = false) {
  if (valor == null && !obrigatorio) return '';
  exigir(typeof valor === 'string' && valor.length <= max && (!obrigatorio || valor.trim()), campo + ' inválido.');
  return valor.trim();
}

function escolha(valor, valores, campo) {
  exigir(valores.includes(valor), campo + ' inválido.');
  return valor;
}

function id(valor, campo = 'Identificador') {
  exigir(typeof valor === 'string' && /^[A-Za-z0-9_-]{8,128}$/.test(valor) && !Object.hasOwn(Object.prototype, valor), campo + ' inválido.');
  return valor;
}

function data(valor, campo) {
  if (!valor) return '';
  exigir(typeof valor === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(valor), campo + ' inválido.');
  const d = new Date(valor);
  exigir(Number.isFinite(+d) && d.toISOString().slice(0, 10) === valor, campo + ' inválido.');
  return valor;
}

function instante(valor, agora) {
  if (valor == null || valor === '') return agora;
  exigir(typeof valor === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/.test(valor) && Number.isFinite(Date.parse(valor)), 'Data da orientação inválida.');
  data(valor.slice(0, 10), 'Data da orientação');
  return new Date(valor).toISOString();
}

function objeto(valor) {
  exigir(!!valor && typeof valor === 'object' && !Array.isArray(valor), 'Use um objeto JSON.');
  return valor;
}

function normalizar(valor) {
  return String(valor || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function sha(valor) {
  return createHash('sha256').update(valor).digest('hex');
}

function canonico(valor) {
  if (Array.isArray(valor)) return '[' + valor.map(canonico).join(',') + ']';
  if (valor === null || typeof valor !== 'object') return JSON.stringify(valor);
  return '{' + Object.keys(valor).sort().map(k => JSON.stringify(k) + ':' + canonico(valor[k])).join(',') + '}';
}

function camposTarefa(d, criando) {
  const validadores = {
    titulo: v => texto(v, 'Título', 160, true),
    instrucoes: v => texto(v, 'Instruções', 6000, true),
    responsavel: v => escolha(v, PESSOAS, 'Responsável'),
    prioridade: v => escolha(v ?? 'normal', PRIORIDADES, 'Prioridade'),
    prazo: v => data(v, 'Prazo'),
    documentos: v => {
      if (v == null) return [];
      exigir(Array.isArray(v) && v.length <= 20, 'Informe até 20 nomes de documentos.');
      return v.map(x => texto(x, 'Documento', 200, true));
    },
    resultado: v => texto(v, 'Resultado esperado', 1500),
    categoria: v => escolha(v ?? 'outra', CATEGORIAS, 'Categoria')
  };
  return Object.fromEntries(CAMPOS.filter(k => criando || Object.hasOwn(d, k)).map(k => [k, validadores[k](d[k])]));
}

function autorPodeVer(tarefa, ator) {
  return ator.pessoa === 'shirley' || (tarefa.responsavel === ator.pessoa && tarefa.status !== 'aguarda_validacao');
}

function exigirHumano(ator, dono = false) {
  exigir(ator.canal === 'painel' && (!dono || ator.pessoa === 'shirley'), 'Esta confirmação é feita pela equipe no painel.', 'permissao', 403);
}

function registro(mapa, chave) {
  return Object.hasOwn(mapa, chave) ? mapa[chave] : null;
}

function resumoCaso(c) {
  const { id, cliente, titulo, tipo, responsavel, prazo, status, pendencia, atualizadoEm, agenda } = c;
  return { id, cliente, titulo, tipo, responsavel, prazo, status, pendencia, atualizadoEm, agenda };
}

function consultar(estado, q, ator) {
  const tarefas = Object.values(estado.tarefas || {}).filter(t => autorPodeVer(t, ator));
  const casos = estado.casos || {};
  if (q.acao === 'painel') {
    exigirHumano(ator);
    return {
      pessoa: ator.pessoa,
      tarefas: tarefas.map(t => ({ ...t, historico: undefined })).sort((a, b) => b.atualizadoEm.localeCompare(a.atualizadoEm)),
      casos: ator.pessoa === 'shirley' ? Object.values(casos).map(resumoCaso) : []
    };
  }
  if (q.acao === 'buscar') {
    exigir(ator.pessoa === 'shirley', 'Busca restrita à Shirley.', 'permissao', 403);
    const termos = normalizar(texto(q.termo, 'Busca', 160, true)).split(' ').filter(Boolean);
    exigir(termos.join('').length >= 3, 'Informe pelo menos três letras ou números.');
    const encontrados = Object.values(casos).filter(c => {
      const resumo = normalizar([c.cliente, c.titulo, c.tipo].join(' '));
      return termos.every(t => resumo.includes(t));
    });
    return { casos: encontrados.slice(0, 20).map(resumoCaso), total: encontrados.length };
  }
  if (q.acao === 'caso') {
    const chave = id(q.casoId, 'Caso');
    const c = registro(casos, chave);
    exigir(c && (ator.pessoa === 'shirley' || tarefas.some(t => t.casoId === chave)), 'Caso indisponível.', 'nao_encontrado', 404);
    return { caso: resumoCaso(c), tarefas: tarefas.filter(t => t.casoId === chave).map(t => ({ ...t, historico: undefined })) };
  }
  if (q.acao === 'tarefa') {
    const tarefa = registro(estado.tarefas || {}, id(q.tarefaId, 'Tarefa'));
    exigir(tarefa && autorPodeVer(tarefa, ator), 'Tarefa indisponível.', 'nao_encontrado', 404);
    return { tarefa };
  }
  throw new ErroPrime(400, 'entrada_invalida', 'Consulta inválida.');
}

function vinculo(caso, compromisso) {
  if (!caso || !compromisso) return '';
  exigir(caso.agenda?.id === compromisso, 'Selecione um compromisso já cadastrado neste caso.', 'agenda_invalida', 409);
  return compromisso;
}

function gravar(estado, comando, ator, agora, gerarId = randomUUID) {
  const { acao, chave, dados = {} } = objeto(comando);
  objeto(dados);
  texto(chave, 'Chave de idempotência', 150, true);
  exigir(chave.trim().length >= 8, 'A chave de idempotência precisa de pelo menos oito caracteres.');
  const assin = sha(canonico({ acao, dados }));
  const operacaoId = sha(ator.uid + ':' + ator.canal + ':' + chave);
  estado.operacoes ||= {};
  const anterior = registro(estado.operacoes, operacaoId);
  if (anterior) {
    exigir(anterior.assin === assin, 'A chave já foi usada com outros dados.', 'conflito_idempotencia', 409);
    return { ...anterior.resposta, repetida: true };
  }
  estado.tarefas ||= {};
  estado.casos ||= {};
  const casos = estado.casos;
  let resposta;
  if (acao === 'cadastrar_caso') {
    exigirHumano(ator, true);
    const casoId = id(dados.casoId, 'Caso');
    const agenda = dados.agenda ? {
      id: texto(dados.agenda.id, 'Compromisso', 200, true),
      quando: texto(dados.agenda.quando, 'Data do compromisso', 40, true)
    } : null;
    const c = {
      id: casoId, cliente: texto(dados.cliente, 'Cliente', 160, true),
      titulo: texto(dados.titulo, 'Caso', 200, true), tipo: texto(dados.tipo, 'Tipo', 100),
      responsavel: texto(dados.responsavel, 'Responsável', 32), status: texto(dados.status, 'Status do caso', 80),
      pendencia: texto(dados.pendencia, 'Pendência', 400), prazo: data(dados.prazo, 'Prazo do caso'),
      agenda, atualizadoEm: agora
    };
    casos[casoId] = c;
    resposta = { caso: resumoCaso(c) };
  } else if (acao === 'criar') {
    exigir(ator.pessoa === 'shirley', 'Somente Shirley pode registrar orientações.', 'permissao', 403);
    const campos = camposTarefa(dados, true);
    const casoId = dados.casoId ? id(dados.casoId, 'Caso') : '';
    const caso = casoId && dados.vinculoConfirmado === true && registro(casos, casoId);
    const indicacaoCaso = texto(dados.indicacaoCaso, 'Caso indicado', 200);
    exigir(caso || indicacaoCaso || casoId, 'Informe o caso ou uma indicação para Shirley validar.');
    const origem = escolha(dados.origem, ORIGENS, 'Origem');
    const referencia = texto(dados.referencia, 'Referência', 500);
    const similares = Object.values(estado.tarefas).filter(t => {
      const mesmoCaso = caso ? t.casoId === caso.id : !t.casoId && normalizar(t.indicacaoCaso) === normalizar(indicacaoCaso || casoId);
      const mesmaOrigem = referencia && ((t.origem === origem && t.referencia === referencia) ||
        (t.ultimaEvidencia?.origem === origem && t.ultimaEvidencia?.referencia === referencia));
      return mesmoCaso && normalizar(t.titulo) === normalizar(campos.titulo) && (t.status !== 'concluida' || mesmaOrigem);
    });
    exigir(!similares.length, 'Já existe uma orientação semelhante. Confira a tarefa antes de registrar outra.', 'tarefa_semelhante', 409, { tarefas: similares.slice(0, 10).map(t => ({ id: t.id, titulo: t.titulo, status: t.status, revisao: t.revisao })) });
    const tarefaId = gerarId();
    const tarefa = {
      ...campos, id: tarefaId, solicitante: ator.pessoa, origem, referencia,
      orientadaEm: instante(dados.orientadaEm, agora), criadaEm: agora,
      confianca: ator.canal === 'painel' ? 'confirmada' : 'sugestao', casoId: caso ? caso.id : '',
      cliente: caso ? caso.cliente : '', indicacaoCaso: indicacaoCaso || (caso ? '' : casoId),
      compromissoId: vinculo(caso, texto(dados.compromissoId, 'Compromisso', 200)),
      status: caso ? 'aberta' : 'aguarda_validacao', revisao: 0, historico: {}
    };
    estado.tarefas[tarefaId] = tarefa;
    resposta = registrarHistorico(tarefa, ator, acao, operacaoId, agora, Object.keys(campos));
  } else {
    const tarefa = registro(estado.tarefas, id(dados.tarefaId, 'Tarefa'));
    exigir(tarefa && autorPodeVer(tarefa, ator), 'Tarefa indisponível.', 'nao_encontrado', 404);
    exigir(tarefa.status !== 'concluida', 'Esta tarefa já foi concluída.', 'tarefa_concluida', 409);
    exigir(dados.revisao === tarefa.revisao, 'A tarefa mudou. Consulte antes de atualizar.', 'revisao_desatualizada', 409);
    let alteracoes;
    if (acao === 'validar_caso') {
      exigirHumano(ator, true);
      exigir(tarefa.status === 'aguarda_validacao', 'O caso desta tarefa já foi validado.', 'estado_invalido', 409);
      const caso = registro(casos, id(dados.casoId, 'Caso'));
      exigir(caso, 'Valide primeiro o cadastro do caso no painel.', 'nao_encontrado', 404);
      alteracoes = { casoId: caso.id, cliente: caso.cliente, status: 'aberta' };
    } else if (acao === 'atualizar') {
      if (ator.pessoa !== 'shirley') {
        exigirHumano(ator);
        exigir(Object.keys(dados).every(campo => ['tarefaId', 'revisao', 'status'].includes(campo)), 'A responsável pode atualizar o andamento da tarefa.', 'permissao', 403);
      }
      alteracoes = camposTarefa(dados, false);
      if (Object.hasOwn(dados, 'compromissoId')) alteracoes.compromissoId = vinculo(registro(casos, tarefa.casoId), texto(dados.compromissoId, 'Compromisso', 200));
      if (dados.status !== undefined) {
        exigir(tarefa.status !== 'aguarda_validacao' && tarefa.status !== 'aguarda_conclusao', 'A tarefa está aguardando confirmação.', 'estado_invalido', 409);
        alteracoes.status = escolha(dados.status, ESTADOS.slice(0, 2), 'Status');
      }
      if (dados.origem !== undefined || dados.referencia !== undefined || dados.orientadaEm !== undefined) {
        alteracoes.ultimaEvidencia = {
          origem: escolha(dados.origem ?? tarefa.origem, ORIGENS, 'Origem'),
          referencia: texto(dados.referencia, 'Referência', 500),
          em: instante(dados.orientadaEm, agora)
        };
      }
      if (ator.canal !== 'painel' && Object.keys(alteracoes).some(k => k !== 'status')) alteracoes.confianca = 'sugestao';
      exigir(Object.keys(alteracoes).length, 'Informe os campos a atualizar.');
    } else if (acao === 'confirmar_orientacao') {
      exigirHumano(ator, true);
      exigir(tarefa.casoId && tarefa.confianca === 'sugestao', 'A orientação precisa de um caso validado e de uma sugestão pendente.', 'estado_invalido', 409);
      alteracoes = { confianca: 'confirmada' };
    } else if (acao === 'solicitar_conclusao' || acao === 'concluir') {
      exigir(tarefa.casoId, 'Valide o caso antes da conclusão.', 'estado_invalido', 409);
      if (acao === 'solicitar_conclusao') {
        exigir(tarefa.status !== 'aguarda_conclusao', 'A conclusão já está aguardando confirmação.', 'estado_invalido', 409);
        alteracoes = { status: 'aguarda_conclusao', notaConclusao: texto(dados.nota, 'Resultado da execução', 1500, true) };
      } else {
        exigirHumano(ator);
        exigir(tarefa.confianca === 'confirmada', 'Confirme a orientação antes de concluir.', 'estado_invalido', 409);
        exigir(dados.confirmada === true, 'Confirme expressamente a conclusão.');
        alteracoes = {
          status: 'concluida', concluidaEm: agora,
          notaConclusao: texto(dados.nota ?? tarefa.notaConclusao, 'Resultado da execução', 1500, true)
        };
      }
    } else {
      throw new ErroPrime(400, 'entrada_invalida', 'Ação inválida.');
    }
    const mudancas = {};
    for (const [campo, valor] of Object.entries(alteracoes)) {
      if (canonico(tarefa[campo]) !== canonico(valor)) {
        mudancas[campo] = { anterior: tarefa[campo] ?? null, atual: valor };
        tarefa[campo] = valor;
      }
    }
    exigir(Object.keys(mudancas).length, 'A tarefa já está com os dados informados.', 'sem_alteracao', 409);
    resposta = registrarHistorico(tarefa, ator, acao, operacaoId, agora, mudancas);
  }
  estado.operacoes[operacaoId] = { assin, acao, por: ator.pessoa, canal: ator.canal, em: agora, resposta };
  return resposta;
}

function registrarHistorico(tarefa, ator, acao, operacaoId, agora, mudancas) {
  tarefa.revisao++;
  tarefa.atualizadoEm = agora;
  tarefa.historico ||= {};
  tarefa.historico[operacaoId] = { acao, por: ator.pessoa, canal: ator.canal, em: agora, mudancas };
  return { tarefaId: tarefa.id, casoId: tarefa.casoId, status: tarefa.status, revisao: tarefa.revisao, confianca: tarefa.confianca };
}

module.exports = { ErroPrime, exigir, consultar, gravar };
