// Os endpoints legados podem ser migrados antes de fechar as regras do banco.
function criarAcessoOperacional({ env = process.env, fetcher = globalThis.fetch } = {}) {
  async function autorizar(req, res) {
    const configurado = env.CARTORIO_PAINEL_UIDS;
    if (!configurado && !env.CARTORIO_INTERNO_SEGREDO) return true;
    const uids = String(configurado || '').split(',').map(uid => uid.trim());
    const apiKey = env.CARTORIO_FIREBASE_API_KEY;
    if (!apiKey || uids.length !== 2 || new Set(uids).size !== 2 || !uids.every(uid => /^[\w-]{8,128}$/.test(uid))) {
      res.status(503).json({ ok: false, erro: 'O acesso da equipe precisa ser configurado.' });
      return false;
    }
    const token = /^Bearer ([A-Za-z0-9_.-]{1,8192})$/i.exec(req.headers?.authorization || '')?.[1];
    if (!token) {
      res.status(401).json({ ok: false, erro: 'Entre com sua conta da equipe.' });
      return false;
    }
    try {
      const resposta = await fetcher('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + encodeURIComponent(apiKey), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: token }),
        redirect: 'error',
        signal: AbortSignal.timeout(5000)
      });
      if (!resposta.ok) {
        res.status(resposta.status < 500 ? 401 : 503).json({ ok: false, erro: 'Não consegui validar sua conta da equipe.' });
        return false;
      }
      const conta = (await resposta.json()).users?.[0];
      if (!conta || conta.disabled || !uids.includes(conta.localId)) {
        res.status(403).json({ ok: false, erro: 'A conta não tem acesso ao painel operacional.' });
        return false;
      }
      return true;
    } catch {
      res.status(503).json({ ok: false, erro: 'O login da equipe está indisponível.' });
      return false;
    }
  }

  function camposDrive() {
    if (env.CARTORIO_INTERNO_SEGREDO) return { cartorioInternoSegredo: env.CARTORIO_INTERNO_SEGREDO };
    if (env.CARTORIO_PAINEL_UIDS) throw new Error('A conexão interna com o Apps Script precisa ser configurada.');
    return {};
  }

  return { autorizar, camposDrive };
}

module.exports = { ...criarAcessoOperacional(), criarAcessoOperacional };
