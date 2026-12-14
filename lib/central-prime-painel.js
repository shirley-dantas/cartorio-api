const PRIORIDADE = { baixa: 'Baixa', normal: 'Normal', alta: 'Alta', urgente: 'Urgente' };
const STATUS = { aberta: 'Aberta', em_andamento: 'Em andamento', aguarda_validacao: 'Aguardando Shirley', aguarda_conclusao: 'Conclusão a confirmar', concluida: 'Concluída' };
const CATEGORIA = { retorno: 'Cliente aguardando retorno', prazo: 'Prazo', minuta: 'Alteração de minuta', assinatura: 'Assinatura pendente', documentos: 'Documentos faltantes', cobranca: 'Cobrança de cliente', sem_movimento: 'Caso sem movimentação', comercial: 'Nova demanda comercial', outra: 'Orientação' };
const ACAO = { criar: 'Registrou a orientação', atualizar: 'Atualizou a orientação', validar_caso: 'Validou o caso', confirmar_orientacao: 'Confirmou o conteúdo', solicitar_conclusao: 'Solicitou a conclusão', concluir: 'Confirmou a conclusão' };
const ORIGEM = { chatgpt: 'ChatGPT', whatsapp: 'WhatsApp', email: 'E-mail', agenda: 'Agenda', painel: 'Painel' };
const PESSOA = { shirley: 'Shirley', grazi: 'Grazi' };
const SP = 'America/Sao_Paulo';
const dataBR = v => v ? new Date(v.length === 10 ? v + 'T12:00:00-03:00' : v).toLocaleDateString('pt-BR', { timeZone: SP }) : '';
const momento = v => new Date(v).toLocaleString('pt-BR', { timeZone: SP, dateStyle: 'short', timeStyle: 'short' });
const ativa = t => t.status !== 'concluida';
const camposComHistorico = { titulo: 'Título', instrucoes: 'Instruções', responsavel: 'Responsável', prazo: 'Prazo', prioridade: 'Prioridade', documentos: 'Documentos', resultado: 'Resultado esperado', categoria: 'Categoria', status: 'Status', cliente: 'Cliente', casoId: 'Caso', confianca: 'Confirmação', compromissoId: 'Compromisso', ultimaEvidencia: 'Fonte da atualização', notaConclusao: 'Resultado da execução', concluidaEm: 'Concluída em' };
const valorHistorico = (campo, valor) => ({ responsavel: PESSOA, prioridade: PRIORIDADE, categoria: CATEGORIA, status: STATUS }[campo]?.[valor] || (Array.isArray(valor) ? valor.join(', ') : campo === 'ultimaEvidencia' && valor ? [ORIGEM[valor.origem], valor.referencia, momento(valor.em)].filter(Boolean).join(' · ') : valor) || '—');

function el(tag, texto, classe) {
  const elem = document.createElement(tag);
  if (texto) elem.textContent = texto;
  if (classe) elem.className = classe;
  return elem;
}

function botao(texto, acao) {
  const b = el('button', texto, 'cx-btn');
  b.type = 'button';
  b.addEventListener('click', evento => {
    evento.stopPropagation();
    acao();
  });
  return b;
}

function formulario(rotulo, controle) {
  const label = el('label', rotulo);
  label.append(controle);
  return label;
}

function selecionar(opcoes, atual = '') {
  const campo = el('select');
  for (const [valor, nome] of opcoes) {
    const opcao = el('option', nome);
    opcao.value = valor;
    campo.append(opcao);
  }
  campo.value = atual;
  return campo;
}

export function iniciarCentralPrime({ auth, escutarAuth, obterCasos, abrirCaso, abaNotas, mudou }) {
  let dados = null;
  let usuario = null;
  let leitura = 0;
  let detalhes = 0;
  let falha = '';
  let servicoAtivo = false;
  let visto = new Set();

  const dialogo = el('dialog', '', 'prime-tarefa-dialogo');
  dialogo.setAttribute('aria-labelledby', 'prime-tarefa-titulo');
  const titulo = el('h2');
  titulo.id = 'prime-tarefa-titulo';
  const feedback = el('p');
  feedback.setAttribute('role', 'status');
  const conteudo = el('div');
  dialogo.append(titulo, feedback, conteudo, botao('Fechar', fecharDialogo));
  function limparDialogo() {
    detalhes++;
    titulo.textContent = '';
    feedback.textContent = '';
    conteudo.replaceChildren();
  }
  function fecharDialogo() {
    if (dialogo.open) dialogo.close();
    limparDialogo();
  }
  dialogo.addEventListener('close', () => { if (!dialogo.open) limparDialogo(); });
  document.body.append(dialogo);

  async function api(consulta, comando) {
    const conta = usuario;
    if (!conta) throw new Error('Entre com sua conta da equipe.');
    const token = await conta.getIdToken();
    if (usuario !== conta) throw new Error('A conta mudou.');
    const r = await fetch('/api/central-prime?' + new URLSearchParams(consulta), {
      method: comando ? 'POST' : 'GET',
      headers: { Authorization: 'Bearer ' + token, ...(comando ? { 'Content-Type': 'application/json' } : {}) },
      body: comando ? JSON.stringify(comando) : undefined,
      cache: 'no-store'
    });
    const d = await r.json();
    if (usuario !== conta) throw new Error('A conta mudou.');
    if (!r.ok) throw Object.assign(new Error(d.mensagem || 'Não consegui acessar as tarefas.'), { codigo: d.codigo, status: r.status });
    return d;
  }

  async function carregar() {
    if (!usuario) return;
    const ordem = ++leitura;
    try {
      const novo = await api({ acao: 'painel' });
      if (ordem !== leitura) return;
      const primeira = !dados;
      dados = novo;
      falha = '';
      servicoAtivo = true;
      const minhas = dados.tarefas.filter(t => ativa(t) && (t.responsavel === dados.pessoa || t.status === 'aguarda_validacao'));
      const novas = minhas.filter(t => !visto.has(t.id));
      minhas.forEach(t => visto.add(t.id));
      if (!primeira && novas.length) {
        window.joaninhaInstancia?.falar(novas.length === 1 ? 'Há uma nova orientação no seu Bloco de Notas.' : 'Há ' + novas.length + ' novas orientações no seu Bloco de Notas.', 6500);
      }
    } catch (erro) {
      if (ordem !== leitura) return;
      falha = servicoAtivo && erro.codigo !== 'desativada' && erro.status !== 401 && erro.status !== 403 ? erro.message : '';
      dados = null;
      fecharDialogo();
    }
    renderizar();
    mudou?.();
  }

  escutarAuth(auth, conta => {
    leitura++;
    detalhes++;
    usuario = conta;
    dados = null;
    falha = '';
    servicoAtivo = false;
    visto = new Set();
    fecharDialogo();
    renderizar();
    mudou?.();
    carregar();
  });
  window.setInterval(() => { if (!document.hidden) carregar(); }, 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) carregar(); });

  function abrirDialogo(nome) {
    titulo.textContent = nome;
    feedback.textContent = '';
    conteudo.replaceChildren();
    if (!dialogo.open) dialogo.showModal();
  }

  function enviar(rotulo, acao, obterDados, aoSalvar) {
    let pendente;
    const b = botao(rotulo, async () => {
      const conta = usuario;
      const ordem = detalhes;
      try {
        const payload = obterDados();
        if (!payload) return;
        const assinatura = JSON.stringify(payload);
        if (!pendente || pendente.assinatura !== assinatura) {
          pendente = { assinatura, comando: { acao, chave: crypto.randomUUID(), dados: payload } };
        }
        b.disabled = true;
        feedback.textContent = 'Salvando…';
        const resposta = await api({}, pendente.comando);
        if (usuario !== conta) return;
        pendente = null;
        carregar();
        if (ordem !== detalhes || !dialogo.open) return;
        aoSalvar?.(resposta);
      } catch (erro) {
        if (usuario === conta && ordem === detalhes && dialogo.open) feedback.textContent = erro.message;
      } finally {
        b.disabled = false;
      }
    });
    return b;
  }

  function registrarCaso(id, aoSalvar) {
    if (dados?.pessoa !== 'shirley') return;
    const caso = obterCasos()[id];
    if (!caso) return;
    ++detalhes;
    abrirDialogo('Validar caso para a integração');
    const cliente = el('input');
    cliente.maxLength = 160;
    cliente.value = dados.casos.find(c => c.id === id)?.cliente || String(caso.nome || '').split('|')[0].trim();
    conteudo.append(el('p', caso.nome), formulario('Cliente', cliente));
    const pendencia = el('textarea');
    pendencia.maxLength = 400;
    pendencia.value = dados.casos.find(c => c.id === id)?.pendencia || '';
    conteudo.append(formulario('Pendência ou próximo passo para consulta no ChatGPT', pendencia));
    const compromisso = caso.calendarEventId && caso.agendado ? { id: caso.calendarEventId, quando: caso.agendado } : null;
    if (compromisso) conteudo.append(el('p', 'Assinatura na Agenda · ' + String(compromisso.quando).replace('T', ' ')));
    conteudo.append(enviar('Confirmar cadastro', 'cadastrar_caso', () => ({
      casoId: id, cliente: cliente.value, titulo: caso.nome, tipo: caso.tipo,
      responsavel: caso.resp, prazo: /^\d{4}-\d\d-\d\d$/.test(caso.prazo || '') ? caso.prazo : '',
      status: caso.concluido ? 'Concluído' : caso.status, pendencia: pendencia.value, agenda: compromisso
    }), r => {
      if (aoSalvar) aoSalvar(r.caso);
      else fecharDialogo();
    }));
  }

  function textoTarefa(t) {
    const pessoa = PESSOA[t.responsavel];
    const caso = t.cliente || t.indicacaoCaso || 'Caso a validar';
    return [caso, pessoa, PRIORIDADE[t.prioridade], t.prazo && 'Prazo ' + dataBR(t.prazo), STATUS[t.status], t.confianca === 'sugestao' && 'Sugestão da IA'].filter(Boolean).join(' · ');
  }

  function historico(t) {
    const secao = el('details');
    secao.append(el('summary', 'Histórico de atualizações'));
    const lista = el('ol');
    for (const h of Object.values(t.historico || {}).sort((a, b) => b.em.localeCompare(a.em))) {
      const item = el('li', [momento(h.em), PESSOA[h.por], ACAO[h.acao], h.canal === 'chatgpt' ? 'ChatGPT' : 'Painel'].join(' · '));
      if (h.mudancas && !Array.isArray(h.mudancas)) {
        const campos = el('ul');
        for (const [k, v] of Object.entries(h.mudancas)) {
          campos.append(el('li', (camposComHistorico[k] || k) + ' · ' + valorHistorico(k, v.anterior) + ' → ' + valorHistorico(k, v.atual)));
        }
        item.append(campos);
      }
      lista.append(item);
    }
    secao.append(lista);
    return secao;
  }

  function editor(t, base, depois) {
    const form = el('details');
    form.append(el('summary', 'Editar orientação'));
    const controles = {
      titulo: el('input'), instrucoes: el('textarea'), responsavel: selecionar(Object.entries(PESSOA), t.responsavel),
      prioridade: selecionar(Object.entries(PRIORIDADE), t.prioridade), prazo: el('input'),
      resultado: el('textarea'), documentos: el('textarea'), categoria: selecionar(Object.entries(CATEGORIA), t.categoria)
    };
    if (['aberta', 'em_andamento'].includes(t.status)) {
      controles.status = selecionar([['aberta', STATUS.aberta], ['em_andamento', STATUS.em_andamento]], t.status);
    }
    const compromisso = dados.casos.find(c => c.id === t.casoId)?.agenda;
    if (compromisso) controles.compromissoId = selecionar([['', 'Sem vínculo'], [compromisso.id, compromisso.quando]], t.compromissoId || '');
    controles.prazo.type = 'date';
    for (const [k, campo] of Object.entries(controles)) {
      if (k === 'documentos') campo.value = (t.documentos || []).join('\n');
      else if (campo.tagName !== 'SELECT') campo.value = t[k] || '';
      form.append(formulario(k === 'documentos' ? 'Documentos (um por linha)' : camposComHistorico[k], campo));
    }
    form.append(enviar('Salvar atualização', 'atualizar', () => ({
      ...base,
      ...Object.fromEntries(Object.entries(controles).map(([k, campo]) => [k, k === 'documentos' ? campo.value.split('\n').map(s => s.trim()).filter(Boolean) : campo.value]))
    }), depois));
    return form;
  }

  async function abrirTarefa(id) {
    if (!dados) return;
    const ordem = ++detalhes;
    abrirDialogo('Orientação');
    feedback.textContent = 'Carregando…';
    try {
      const { tarefa: t } = await api({ acao: 'tarefa', tarefaId: id });
      if (ordem !== detalhes || !dialogo.open || !dados) return;
      titulo.textContent = t.titulo;
      feedback.textContent = textoTarefa(t);
      conteudo.append(el('p', t.instrucoes, 'prime-instrucoes'));
      if (t.resultado) conteudo.append(el('p', 'Resultado esperado · ' + t.resultado));
      if (t.documentos?.length) conteudo.append(el('p', 'Documentos · ' + t.documentos.join(', ')));
      conteudo.append(el('p', [CATEGORIA[t.categoria], ORIGEM[t.origem], PESSOA[t.solicitante], momento(t.orientadaEm), t.referencia].filter(Boolean).join(' · ')));
      if (t.notaConclusao) conteudo.append(el('p', 'Resultado da execução · ' + t.notaConclusao));
      if (t.concluidaEm) conteudo.append(el('p', 'Concluída em ' + momento(t.concluidaEm)));
      if (t.casoId) conteudo.append(botao('Abrir caso', () => { fecharDialogo(); abrirCaso(t.casoId); }));
      if (t.compromissoId) conteudo.append(el('p', 'Vinculada a um compromisso do caso.'));
      conteudo.append(historico(t));
      if (!ativa(t)) return;
      const base = { tarefaId: id, revisao: t.revisao };
      const reabrir = () => abrirTarefa(id);
      if (dados.pessoa === 'shirley') {
        if (t.status === 'aguarda_validacao') {
          const lista = Object.entries(obterCasos()).filter(([, c]) => c?.nome)
            .sort((a, b) => a[1].nome.localeCompare(b[1].nome, 'pt-BR'));
          const escolha = selecionar([['', 'Selecione o caso correto'], ...lista.map(([idCaso, c]) => [idCaso, c.nome])]);
          const valida = el('div', '', 'prime-validacao');
          valida.append(formulario('Vincular orientação a um caso', escolha));
          const vincular = enviar('Confirmar vínculo', 'validar_caso', () => {
            if (!escolha.value) { feedback.textContent = 'Selecione um caso.'; return null; }
            return { ...base, casoId: escolha.value };
          }, reabrir);
          valida.append(vincular, botao('Validar cadastro do caso selecionado', () => {
            if (!escolha.value) { feedback.textContent = 'Selecione um caso.'; return; }
            registrarCaso(escolha.value, reabrir);
          }));
          conteudo.append(valida);
        } else if (t.confianca === 'sugestao') {
          conteudo.append(enviar('Confirmar orientação', 'confirmar_orientacao', () => base, reabrir));
        }
        conteudo.append(editor(t, base, reabrir));
      } else if (t.status === 'aberta') {
        conteudo.append(enviar('Marcar em andamento', 'atualizar', () => ({ ...base, status: 'em_andamento' }), reabrir));
      }
      if (t.casoId && t.confianca === 'confirmada') {
        const campo = el('textarea');
        campo.maxLength = 1500;
        campo.value = t.notaConclusao || '';
        const secao = el('details');
        secao.open = t.status === 'aguarda_conclusao';
        secao.append(el('summary', 'Concluir tarefa'), formulario('Resultado da execução', campo), enviar('Confirmar conclusão', 'concluir', () => {
          if (!campo.value.trim()) { feedback.textContent = 'Informe o resultado da execução.'; return null; }
          return window.confirm('Confirmar a conclusão desta tarefa?') ? { ...base, confirmada: true, nota: campo.value } : null;
        }, reabrir));
        conteudo.append(secao);
      }
    } catch (erro) {
      if (ordem === detalhes && dialogo.open) feedback.textContent = erro.message;
    }
  }

  function linha(t, detalhe = false) {
    const item = el('article', '', 'atencao-item prime-orientacao');
    item.append(el('small', textoTarefa(t)), el('h4', t.titulo));
    if (detalhe) item.append(el('p', t.instrucoes, 'prime-instrucoes'));
    item.append(botao('Abrir orientação', () => abrirTarefa(t.id)));
    if (t.casoId && detalhe) item.append(botao('Abrir caso', () => abrirCaso(t.casoId)));
    return item;
  }

  function montar(no, lista, rotulo, detalhe = false) {
    if (!no) return;
    no.replaceChildren();
    no.hidden = !lista.length;
    if (!lista.length) return;
    no.append(el('h3', rotulo));
    for (const t of lista) no.append(linha(t, detalhe));
  }

  function renderizar() {
    const tarefas = dados?.tarefas || [];
    const notas = document.getElementById('prime-notas');
    const aba = abaNotas();
    montar(notas, tarefas.filter(t => ativa(t) && (t.status === 'aguarda_validacao' ? aba === 'shirley' : t.responsavel === aba)), 'Orientações', true);
    if (falha && notas) {
      notas.hidden = false;
      const aviso = el('p', falha);
      aviso.setAttribute('role', 'status');
      notas.append(aviso, botao('Tentar novamente', carregar));
    }
    const hoje = new Intl.DateTimeFormat('sv-SE', { timeZone: SP }).format(new Date());
    const breve = new Date(hoje + 'T12:00:00Z');
    breve.setUTCDate(breve.getUTCDate() + 3);
    const limite = breve.toISOString().slice(0, 10);
    const atencoes = tarefas.filter(t => ativa(t) && (t.status.startsWith('aguarda_') || t.prioridade === 'urgente' || (t.prazo && t.prazo <= limite) || t.categoria !== 'outra'));
    montar(document.getElementById('prime-atencoes'), atencoes, 'Demandas acompanhadas pela Joaninha');
    for (const no of document.querySelectorAll('[data-prime-caso]')) {
      const id = no.dataset.primeCaso;
      const ehAgenda = Object.hasOwn(no.dataset, 'primeAgenda');
      const lista = tarefas.filter(t => t.casoId === id && (!ehAgenda || (ativa(t) && t.compromissoId && t.compromissoId === no.dataset.primeAgenda)));
      if (!ehAgenda) lista.sort((a, b) => a.orientadaEm.localeCompare(b.orientadaEm));
      montar(no, lista, ehAgenda ? 'Orientações da assinatura' : 'Orientações e tarefas');
      if (!ehAgenda && dados?.pessoa === 'shirley') {
        no.hidden = false;
        no.append(botao(dados.casos.some(c => c.id === id) ? 'Atualizar cadastro da integração' : 'Validar caso para a integração', () => registrarCaso(id)));
      }
    }
  }

  function montarJoaninha(no, casoId, fechar) {
    const lista = (dados?.tarefas || []).filter(t => casoId ? t.casoId === casoId : ativa(t) && (t.responsavel === dados.pessoa || t.status === 'aguarda_validacao'));
    if (!lista.length) return;
    const box = el('div', '', 'jnc-result prime-joaninha');
    box.append(el('strong', casoId ? 'Orientações deste caso' : PESSOA[dados.pessoa] + ', você tem ' + lista.length + (lista.length === 1 ? ' orientação em acompanhamento.' : ' orientações em acompanhamento.')));
    for (const t of lista) {
      box.append(botao(t.titulo + ' · ' + (t.cliente || 'A validar'), () => { fechar(); abrirTarefa(t.id); }));
    }
    no.prepend(box);
  }

  return { renderizar, montarJoaninha };
}
