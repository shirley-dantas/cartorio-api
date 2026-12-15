const { timingSafeEqual } = require('node:crypto');
const { ErroPrime, exigir, consultar, gravar } = require('./central-prime');

const RAIZ = 'central-prime';
const MAX_CORPO = 24 * 1024;

function configuracao(env) {
  if (env.CENTRAL_PRIME_ATIVA !== '1') throw new ErroPrime(503, 'desativada', 'Integração desativada.');
  const cfg = {
    url: String(env.CENTRAL_PRIME_DB_URL || '').replace(/\/$/, ''),
    apiKey: env.CENTRAL_PRIME_FIREBASE_API_KEY,
    email: env.CENTRAL_PRIME_SERVICO_EMAIL,
    senha: env.CENTRAL_PRIME_SERVICO_SENHA,
    shirley: env.CENTRAL_PRIME_SHIRLEY_UID,
    grazi: env.CENTRAL_PRIME_GRAZI_UID,
    chave: env.CENTRAL_PRIME_CHATGPT_CHAVE
  };
  const uid = /^[\w-]{8,128}$/;
  if (!/^https:\/\/[a-z0-9-]+(?:\.firebaseio\.com|\.[a-z0-9-]+\.firebasedatabase\.app)$/.test(cfg.url) ||
      !cfg.apiKey || !cfg.email || !cfg.senha || !uid.test(cfg.shirley || '') || !uid.test(cfg.grazi || '') ||
      cfg.shirley === cfg.grazi || (cfg.chave && cfg.chave.length < 32)) {
    throw new ErroPrime(503, 'configuracao', 'Confirme a configuração da Central Prime.');
  }
  return cfg;
}

function igual(a, b) {
  if (!b) return false;
  const primeiro = Buffer.from(a);
  const segundo = Buffer.from(b);
  return primeiro.length === segundo.length && timingSafeEqual(primeiro, segundo);
}

async function lerComando(req) {
  exigir(/^application\/json\b/i.test(req.headers['content-type'] || ''), 'Envie JSON.', 'formato', 415);
  let bruto;
  if (req.body !== undefined) {
    bruto = typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
    exigir(Buffer.byteLength(bruto) <= MAX_CORPO, 'Pedido acima do limite de tamanho.', 'tamanho', 413);
  } else {
    const partes = [];
    let bytes = 0;
    for await (const parte of req.iterator({ destroyOnReturn: false })) {
      const bloco = Buffer.from(parte);
      bytes += bloco.length;
      exigir(bytes <= MAX_CORPO, 'Pedido acima do limite de tamanho.', 'tamanho', 413);
      partes.push(bloco);
    }
    bruto = Buffer.concat(partes).toString('utf8');
  }
  try {
    return JSON.parse(bruto);
  } catch {
    throw new ErroPrime(400, 'formato', 'JSON inválido.');
  }
}

function criarServico({ env = process.env, fetcher = globalThis.fetch, relogio = () => new Date() } = {}) {
  let sessao;
  const chamar = (url, init = {}) => fetcher(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(8500) });

  function identidade(cfg, acao, dados) {
    return chamar('https://identitytoolkit.googleapis.com/v1/accounts:' + acao + '?key=' + encodeURIComponent(cfg.apiKey), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(dados)
    });
  }

  function banco(cfg, caminho, token, init) {
    return chamar(cfg.url + '/' + caminho + '.json?auth=' + encodeURIComponent(token), init);
  }

  async function conferirEquipeOperacional(cfg, uid, pessoa, token) {
    const modo = await banco(cfg, 'painel-operacional/restrito', token);
    if (modo.status === 401 || modo.status === 403) return;
    exigir(modo.ok, 'Não consegui consultar o acesso operacional.', 'banco_indisponivel', 503);
    if (await modo.json() !== true) return;
    const acesso = await banco(cfg, 'painel-operacional/equipe/' + uid, token);
    exigir(acesso.ok && await acesso.json() === pessoa, 'Conta sem acesso ao painel operacional.', 'permissao', 403);
  }

  async function obterAtor(cfg, req) {
    const token = /^Bearer ([A-Za-z0-9_.~-]{1,8192})$/i.exec(req.headers.authorization || '')?.[1];
    exigir(token, 'Autenticação obrigatória.', 'autenticacao', 401);
    if (igual(token, cfg.chave)) return atorIntegracao(cfg);
    exigir(token.split('.').length === 3, 'Credencial inválida.', 'autenticacao', 401);
    const verificado = await identidade(cfg, 'lookup', { idToken: token });
    exigir(verificado.ok, 'Sessão inválida ou expirada.', 'autenticacao', 401);
    const usuario = (await verificado.json()).users?.[0];
    exigir(!!usuario && !usuario.disabled, 'Sessão inválida ou expirada.', 'autenticacao', 401);
    const pessoa = usuario.localId === cfg.shirley ? 'shirley' : usuario.localId === cfg.grazi ? 'grazi' : '';
    exigir(pessoa, 'Conta sem acesso à integração.', 'permissao', 403);
    const resposta = await banco(cfg, 'acesso/' + usuario.localId, token);
    const acesso = resposta.ok && await resposta.json();
    exigir(acesso && acesso.centralPrimeServico !== true && (pessoa !== 'shirley' || acesso.dono === true), 'Conta sem acesso à integração.', 'permissao', 403);
    await conferirEquipeOperacional(cfg, usuario.localId, pessoa, token);
    return { pessoa, uid: usuario.localId, canal: 'painel' };
  }

  async function atorIntegracao(cfg) {
    const token = await tokenServico(cfg);
    const resposta = await banco(cfg, 'acesso/' + cfg.shirley, token);
    const acesso = resposta.ok && await resposta.json();
    exigir(acesso?.dono === true && acesso.centralPrimeServico !== true, 'Conta da Shirley sem acesso à integração.', 'permissao', 403);
    await conferirEquipeOperacional(cfg, cfg.shirley, 'shirley', token);
    return { pessoa: 'shirley', uid: cfg.shirley, canal: 'chatgpt' };
  }

  async function tokenServico(cfg) {
    if (sessao?.ate > Date.now()) return sessao.token;
    const r = await identidade(cfg, 'signInWithPassword', {
      email: cfg.email, password: cfg.senha, returnSecureToken: true
    });
    if (!r.ok) throw new ErroPrime(503, 'servico_indisponivel', 'A conta de serviço da integração está indisponível.');
    const dados = await r.json();
    if (!dados.idToken || !Number.isFinite(Number(dados.expiresIn))) throw new Error('Sessão de serviço incompleta');
    sessao = { token: dados.idToken, ate: Date.now() + Math.max(0, Number(dados.expiresIn) - 90) * 1000 };
    return sessao.token;
  }

  async function lerEstado(cfg, token, transacao) {
    const resposta = await banco(cfg, RAIZ, token, transacao ? { headers: { 'X-Firebase-ETag': 'true' } } : undefined);
    if (!resposta.ok) throw new ErroPrime(503, 'banco_indisponivel', 'Não foi possível acessar os registros privados.');
    const etag = resposta.headers.get('etag');
    if (transacao && !etag) throw new ErroPrime(503, 'banco_indisponivel', 'O banco não confirmou a versão dos registros.');
    return { estado: (await resposta.json()) || {}, etag };
  }

  async function executar(cfg, token, comando, ator) {
    const agora = relogio().toISOString();
    for (let tentativa = 0; tentativa < 5; tentativa++) {
      const { estado, etag } = await lerEstado(cfg, token, true);
      const resultado = gravar(estado, comando, ator, agora);
      if (resultado.repetida) return resultado;
      const salvo = await banco(cfg, RAIZ, token, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'If-Match': etag },
        body: JSON.stringify(estado)
      });
      if (salvo.ok) return resultado;
      if (salvo.status !== 412) throw new ErroPrime(503, 'banco_indisponivel', 'O banco não confirmou a gravação. Repita com a mesma chave.');
    }
    throw new ErroPrime(409, 'concorrencia', 'Outra atualização está em andamento. Repita com a mesma chave.');
  }

  return {
    configurar: () => configuracao(env),
    obterAtor,
    atorIntegracao,
    async ler(cfg, consulta, ator) {
      const { estado } = await lerEstado(cfg, await tokenServico(cfg), false);
      return consultar(estado, consulta, ator);
    },
    async gravar(cfg, comando, ator) {
      return executar(cfg, await tokenServico(cfg), comando, ator);
    }
  };
}

function criarHandler(opcoes) {
  const servico = criarServico(opcoes);
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    try {
      if (!['GET', 'POST'].includes(req.method)) {
        res.setHeader('Allow', 'GET, POST');
        throw new ErroPrime(405, 'metodo', 'Método indisponível.');
      }
      const cfg = servico.configurar();
      const ator = await servico.obterAtor(cfg, req);
      if (req.method === 'GET') {
        return res.status(200).json(await servico.ler(cfg, req.query || {}, ator));
      }
      const comando = await lerComando(req);
      return res.status(200).json(await servico.gravar(cfg, comando, ator));
    } catch (erro) {
      if (erro instanceof ErroPrime) {
        return res.status(erro.status).json({ codigo: erro.codigo, mensagem: erro.message, detalhes: erro.detalhes });
      }
      return res.status(503).json({ codigo: 'indisponivel', mensagem: 'A Central Prime está indisponível. Para repetir uma gravação, use a mesma chave.' });
    }
  };
}

module.exports = criarHandler();
module.exports.criarHandler = criarHandler;
module.exports.criarServico = criarServico;
module.exports.lerComando = lerComando;
