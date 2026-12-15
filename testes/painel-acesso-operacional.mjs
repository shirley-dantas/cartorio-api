import assert from 'node:assert/strict';
import test from 'node:test';
import { criarAcessoDoPainel } from '../lib/painel-acesso-operacional.js';

function ambiente() {
  const banco = new Map();
  const estados = [];
  let usuario;
  let aberturas = 0;
  let cancelamentos = 0;
  let recargas = 0;
  const sessao = criarAcessoDoPainel({
    observarBanco(caminho, ok, erro) {
      banco.set(caminho, { ok, erro });
      return () => banco.delete(caminho);
    },
    observarAuth(fn) { usuario = fn; },
    mostrar(estado) { estados.push(estado); },
    recarregar() { recargas++; }
  });
  sessao.observar(() => {
    aberturas++;
    return () => { cancelamentos++; };
  });
  sessao.iniciar();
  return {
    sessao, banco, usuario: valor => usuario(valor),
    atual: () => estados.at(-1),
    contagem: () => ({ aberturas, cancelamentos, recargas })
  };
}

test('modo restrito aguarda o Firebase, exige conta autorizada e refaz login após a saída', () => {
  const m = ambiente();
  m.banco.get('painel-operacional/restrito').ok(true);
  assert.equal(m.atual().situacao, 'verificando');
  m.usuario(null);
  assert.equal(m.atual().situacao, 'login');
  m.usuario({ uid: 'conta-nao-autorizada' });
  m.banco.get('painel-operacional/equipe/conta-nao-autorizada').ok(null);
  assert.equal(m.atual().situacao, 'recusado');
  assert.equal(m.contagem().aberturas, 0);
  m.usuario({ uid: 'conta-da-grazi' });
  m.banco.get('painel-operacional/equipe/conta-da-grazi').ok('grazi');
  assert.deepEqual(m.atual(), { situacao: 'liberado', restrito: true, nome: 'Grazi' });
  assert.equal(m.contagem().aberturas, 1);
  m.usuario(null);
  assert.deepEqual(m.contagem(), { aberturas: 1, cancelamentos: 1, recargas: 1 });
});

test('regras antigas abrem os listeners, transição para restrito descarta a tela anterior', () => {
  const m = ambiente();
  const modo = m.banco.get('painel-operacional/restrito');
  modo.erro({ code: 'PERMISSION_DENIED' });
  assert.equal(m.atual().situacao, 'aberto');
  assert.deepEqual(m.contagem(), { aberturas: 1, cancelamentos: 0, recargas: 0 });
  modo.ok(true);
  assert.equal(m.atual().situacao, 'verificando');
  assert.deepEqual(m.contagem(), { aberturas: 1, cancelamentos: 1, recargas: 1 });
});
