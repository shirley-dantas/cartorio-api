import { initializeApp } from 'https://www.gstatic.com/firebasejs/12.14.0/firebase-app.js';
import { getAuth, inMemoryPersistence, setPersistence, onAuthStateChanged, signInWithEmailAndPassword, signOut } from 'https://www.gstatic.com/firebasejs/12.14.0/firebase-auth.js';
import { iniciarCentralPrime } from './lib/central-prime-painel.js';

const estado = document.getElementById('estado');
const form = document.getElementById('entrar');
const painel = document.getElementById('painel');
const espacoCasos = document.getElementById('casos');
const abas = [...document.querySelectorAll('[data-aba]')];
let aba = 'shirley';
let casos = {};
let leitura = 0;

async function iniciar() {
  const r = await fetch('/api/configuracao', { cache: 'no-store' });
  const config = await r.json();
  if (!r.ok) throw new Error(config.mensagem || 'A configuração ainda está pendente.');
  if (config.projectId !== 'central-prime-teste' || config.databaseURL !== 'https://central-prime-teste-default-rtdb.firebaseio.com') {
    throw new Error('Endereço de homologação inesperado.');
  }

  if (config.enderecoPlugin) {
    document.getElementById('url-plugin').textContent = config.enderecoPlugin;
    document.getElementById('endereco').hidden = false;
  }

  const auth = getAuth(initializeApp(config));
  await setPersistence(auth, inMemoryPersistence);
  const prime = iniciarCentralPrime({
    auth, escutarAuth: onAuthStateChanged, obterCasos: () => casos,
    abrirCaso: id => document.getElementById('teste-' + id)?.scrollIntoView({ block: 'center' }),
    abaNotas: () => aba
  });

  function escolher(nome) {
    aba = nome;
    for (const b of abas) b.setAttribute('aria-pressed', String(b.dataset.aba === nome));
    prime.renderizar();
  }
  for (const b of abas) b.onclick = () => escolher(b.dataset.aba);
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const botao = form.querySelector('button');
    botao.disabled = true;
    try {
      const email = form.elements.email.value.trim().toLowerCase();
      if (!['shirley-teste@example.com', 'grazi-teste@example.com'].includes(email)) {
        estado.textContent = 'Use a conta de teste da Shirley ou da Grazi.';
        return;
      }
      await signInWithEmailAndPassword(auth, email, form.elements.senha.value);
    } catch {
      estado.textContent = 'Confira o e-mail e a senha da conta de teste.';
    } finally {
      form.elements.senha.value = '';
      botao.disabled = false;
    }
  });
  document.getElementById('sair').onclick = () => signOut(auth);
  onAuthStateChanged(auth, async usuario => {
    const ordem = ++leitura;
    casos = {};
    espacoCasos.replaceChildren();
    form.hidden = !!usuario;
    painel.hidden = !usuario;
    if (!usuario) {
      estado.textContent = 'Entre com a conta de teste da Shirley ou da Grazi.';
      return;
    }
    const nome = usuario.email === 'grazi-teste@example.com' ? 'grazi' : 'shirley';
    escolher(nome);
    estado.textContent = 'Carregando o caso fictício…';
    try {
      const token = await usuario.getIdToken();
      const url = new URL(config.databaseURL + '/casos.json');
      url.searchParams.set('auth', token);
      const resposta = await fetch(url, { cache: 'no-store' });
      if (!resposta.ok) throw new Error();
      const dados = await resposta.json();
      if (ordem !== leitura) return;
      casos = dados || {};
      for (const [id, caso] of Object.entries(casos)) {
        const ficha = document.createElement('article');
        ficha.id = 'teste-' + id;
        const nome = document.createElement('h3');
        nome.textContent = caso.nome;
        const orientacoes = document.createElement('div');
        orientacoes.dataset.primeCaso = id;
        orientacoes.hidden = true;
        ficha.append(nome, orientacoes);
        espacoCasos.append(ficha);
      }
      estado.textContent = 'Conta de teste conectada.';
      prime.renderizar();
    } catch {
      if (ordem === leitura) estado.textContent = 'O Firebase recusou a leitura dos casos de teste.';
    }
  });
}

iniciar().catch(erro => { estado.textContent = erro.message; });
