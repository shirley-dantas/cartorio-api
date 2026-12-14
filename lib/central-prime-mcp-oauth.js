const { ErroPrime, exigir } = require('./central-prime');

const ESCOPO = 'prime:orientacoes';

function https(valor) {
  let url;
  try { url = new URL(valor); } catch { /* A configuração é validada abaixo. */ }
  return url?.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash ? url : null;
}

function configurarMcp(env) {
  const recurso = https(env.CENTRAL_PRIME_MCP_URL);
  const emissorConfigurado = env.CENTRAL_PRIME_MCP_EMISSOR;
  const emissor = https(emissorConfigurado);
  const escopo = env.CENTRAL_PRIME_MCP_ESCOPO || ESCOPO;
  const sujeito = env.CENTRAL_PRIME_MCP_SHIRLEY_SUB;
  exigir(env.CENTRAL_PRIME_ATIVA === '1' && env.CENTRAL_PRIME_MCP_ATIVO === '1',
    'A conexão do plugin está desativada.', 'desativada', 503);
  exigir(recurso?.pathname === '/mcp/central-prime' && emissor && typeof sujeito === 'string' && sujeito.length > 0 && /^[A-Za-z0-9_:.-]+$/.test(escopo),
    'Confira a configuração do plugin.', 'configuracao', 503);
  return {
    recurso: recurso.href,
    emissor: emissorConfigurado,
    sujeito,
    escopo,
    metadata: recurso.origin + '/.well-known/oauth-protected-resource' + recurso.pathname
  };
}

function criarOAuth({ fetcher = globalThis.fetch } = {}) {
  let descoberta;

  async function metadadosEmissor(emissor) {
    if (descoberta?.emissor === emissor && descoberta.validoAte > Date.now()) return descoberta.jwks;
    const { createRemoteJWKSet, customFetch } = await import('jose');
    const url = new URL(emissor);
    const caminho = url.pathname === '/' ? '' : url.pathname;
    const opcoes = { redirect: 'error', signal: AbortSignal.timeout(5000) };
    let resposta = await fetcher(url.origin + '/.well-known/oauth-authorization-server' + caminho, opcoes);
    if (resposta.status === 404) {
      resposta = await fetcher(emissor.replace(/\/$/, '') + '/.well-known/openid-configuration', opcoes);
    }
    if (!resposta.ok) throw new ErroPrime(503, 'oauth_indisponivel', 'O serviço de login está indisponível.');
    const d = await resposta.json();
    const jwksUrl = https(d.jwks_uri);
    exigir(d.issuer === emissor && jwksUrl && jwksUrl.origin === new URL(emissor).origin,
      'Os dados do serviço de login não conferem.', 'oauth_configuracao', 503);
    const jwks = createRemoteJWKSet(jwksUrl, { [customFetch]: fetcher });
    descoberta = { emissor, jwks, validoAte: Date.now() + 5 * 60 * 1000 };
    return jwks;
  }

  async function autenticar(cfg, authorization) {
    const token = /^Bearer ([A-Za-z0-9_.-]{1,8192})$/i.exec(authorization || '')?.[1];
    exigir(token, 'Entre com sua conta para conectar a Central Prime.', 'autenticacao', 401);
    const { jwtVerify } = await import('jose');
    const jwks = await metadadosEmissor(cfg.emissor);
    let dados;
    try {
      const { payload } = await jwtVerify(token, jwks, {
        algorithms: ['RS256'],
        issuer: cfg.emissor,
        audience: cfg.recurso,
        requiredClaims: ['sub', 'exp', 'iat'],
        maxTokenAge: '1h',
        clockTolerance: 5
      });
      dados = payload;
    } catch (e) {
      if (e.code === 'ERR_JWKS_TIMEOUT' || e.code === 'ERR_JOSE_GENERIC' || e instanceof TypeError) {
        throw new ErroPrime(503, 'oauth_indisponivel', 'O serviço de login está indisponível.');
      }
      throw new ErroPrime(401, 'autenticacao', 'Sessão inválida ou expirada.');
    }
    exigir(dados.sub === cfg.sujeito, 'Este plugin está autorizado somente para a conta de Shirley.', 'permissao', 403);
    exigir(typeof dados.scope === 'string' && dados.scope.split(' ').includes(cfg.escopo),
      'A conta precisa autorizar o acesso às orientações.', 'escopo', 403);
  }

  return { autenticar };
}

module.exports = { configurarMcp, criarOAuth, ESCOPO };
