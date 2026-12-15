const NOMES = { shirley: 'Shirley', grazi: 'Grazi' };

export function criarAcessoDoPainel({ observarBanco, observarAuth, mostrar, recarregar }) {
  const registros = [];
  let pararDados = [];
  let pararPerfil;
  let modo = null;
  let conta;
  let authPronto = false;
  let perfil = null;
  let geracao = 0;
  let sessaoAnterior = null;

  function pararEscutas() {
    for (const cancelar of pararDados) cancelar();
    pararDados = [];
  }

  function mostrarEstado(situacao) {
    mostrar({ situacao, restrito: modo === true, nome: NOMES[perfil] || '' });
  }

  function revisar() {
    if (modo === null) return;
    if (!modo) {
      mostrarEstado('aberto');
    } else {
      const uid = perfil && conta?.uid;
      if (sessaoAnterior && sessaoAnterior !== uid) {
        pararEscutas();
        mostrarEstado('verificando');
        recarregar();
        return;
      }
      if (!uid) {
        pararEscutas();
        mostrarEstado(!authPronto || (conta && perfil === null) ? 'verificando' : conta ? 'recusado' : 'login');
        return;
      }
      sessaoAnterior = uid;
      mostrarEstado('liberado');
    }
    if (!pararDados.length) pararDados = registros.map(ativar => ativar());
  }

  function acompanharConta() {
    pararPerfil?.();
    pararPerfil = null;
    const leitura = ++geracao;
    perfil = null;
    if (modo && conta) {
      const receberPerfil = valor => {
        if (leitura !== geracao) return;
        perfil = Object.hasOwn(NOMES, valor) ? valor : false;
        revisar();
      };
      pararPerfil = observarBanco('painel-operacional/equipe/' + conta.uid, receberPerfil, () => receberPerfil(false));
    }
    revisar();
  }

  function receberModo(valor) {
    const novo = valor === true;
    if (modo !== null && modo !== novo) {
      pararEscutas();
      mostrarEstado('verificando');
      recarregar();
      return;
    }
    if (modo === novo) return;
    modo = novo;
    acompanharConta();
  }

  return {
    observar(ativar) { registros.push(ativar); },
    restrito: () => modo === true,
    iniciar() {
      observarAuth(usuario => {
        if (authPronto && conta?.uid === usuario?.uid) return;
        conta = usuario;
        authPronto = true;
        acompanharConta();
      });
      observarBanco('painel-operacional/restrito', receberModo, erro => {
        // A versão anterior das regras não conhece este caminho.
        if (/permission.denied/i.test(erro?.code || erro?.message || '')) receberModo(false);
        else mostrarEstado('verificando');
      });
    }
  };
}
