// Conta Firebase dedicada à integração. O token de curta duração fica em memória.
function criarFirebaseOperacional({ env = process.env, fetcher = globalThis.fetch, agora = Date.now } = {}) {
  let sessao;
  let autenticando;

  function configuracao() {
    const apiKey = env.CARTORIO_FIREBASE_API_KEY;
    const email = env.CARTORIO_FIREBASE_EMAIL;
    const senha = env.CARTORIO_FIREBASE_SENHA;
    if (!apiKey && !email && !senha) return null;
    if (!apiKey || !email || !senha) throw new Error('A conta Firebase do WhatsApp está com a configuração incompleta.');
    return { apiKey, email, senha };
  }

  const chamar = (url, opcoes) => fetcher(url, {
    ...opcoes, redirect: 'error', signal: AbortSignal.timeout(8000)
  });

  async function autenticar(cfg) {
    const r = await chamar('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=' + encodeURIComponent(cfg.apiKey), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: cfg.email, password: cfg.senha, returnSecureToken: true })
    });
    if (!r.ok) throw new Error('A conta Firebase do WhatsApp não conseguiu entrar.');
    const d = await r.json();
    const segundos = Number(d.expiresIn);
    if (typeof d.idToken !== 'string' || !d.idToken || !Number.isFinite(segundos) || segundos <= 0) {
      throw new Error('O Firebase devolveu uma sessão incompleta.');
    }
    sessao = { token: d.idToken, ate: agora() + Math.max(0, segundos - 90) * 1000 };
    return sessao.token;
  }

  async function token(cfg) {
    if (sessao?.ate > agora()) return sessao.token;
    autenticando ||= autenticar(cfg).finally(() => { autenticando = null; });
    return autenticando;
  }

  async function requisitar(host, caminho, metodo, dados) {
    const cfg = configuracao();
    if (!cfg) throw new Error('A conta Firebase do WhatsApp ainda não foi configurada.');
    const url = new URL('https://' + host + caminho);
    url.searchParams.set('auth', await token(cfg));
    const r = await chamar(url.href, {
      method: metodo,
      headers: { 'Content-Type': 'application/json' },
      body: dados === undefined ? undefined : JSON.stringify(dados)
    });
    if (r.status === 401 || r.status === 403) sessao = null;
    if (!r.ok) throw new Error('O Firebase não confirmou a solicitação do WhatsApp.');
    return r.json();
  }

  return { configuracao, requisitar };
}

module.exports = { criarFirebaseOperacional };
