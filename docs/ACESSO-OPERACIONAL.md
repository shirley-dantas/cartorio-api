# Acesso operacional do painel oficial

As contas humanas da operação são Shirley e Grazi. O teste da integração ChatGPT → Central Prime → Bloco de Notas da Grazi foi aprovado em ambiente separado. Este ramo prepara os clientes Firebase e a autenticação das chamadas ao Google. As regras de produção aguardam a migração dos clientes e uma validação isolada.

## Preparação das contas

- Identifique os UIDs Firebase das contas reais de Shirley e Grazi; os UIDs do ambiente de teste são de outro projeto.
- Crie identidades técnicas separadas para o WhatsApp e o Apps Script, fora de `/acesso`. Mantenha o cadastro da conta de serviço da Central Prime separado dessas identidades.
- Gere segredos independentes para a ligação do webhook da Evolution à Vercel e da Vercel ao Apps Script. O webhook operacional precisa enviar o primeiro segredo como cabeçalho `x-cartorio-webhook-secret`; a entrada de arquivos da Joaninha já tem sua autenticação em `ENTRADA_SEGREDO`.
- O código anterior tinha uma credencial da Evolution em uma versão pública. O valor saiu do código neste ramo. Providencie a rotação na Evolution e a troca sincronizada do valor usado pelas funções da Vercel. O histórico original deve ser considerado exposto.

## Configuração para ensaiar as chamadas autenticadas

| Local | Configuração |
| --- | --- |
| Vercel | `CARTORIO_PAINEL_UIDS` com os dois UIDs separados por vírgula; `CARTORIO_FIREBASE_API_KEY` do projeto de ensaio; `CARTORIO_FIREBASE_EMAIL` e `CARTORIO_FIREBASE_SENHA` da conta técnica do WhatsApp |
| Vercel | `EVOLUTION_API_KEY`, `CARTORIO_WHATSAPP_SEGREDO` e `CARTORIO_INTERNO_SEGREDO` em variáveis de ambiente |
| Apps Script | `CARTORIO_PAINEL_UIDS`, `CARTORIO_FIREBASE_API_KEY` e o mesmo `CARTORIO_INTERNO_SEGREDO` da Vercel em Propriedades do script |
| Apps Script | `CARTORIO_FIREBASE_EMAIL` e `CARTORIO_FIREBASE_SENHA` da conta técnica exclusiva do Google |

Para ensaiar fora de produção, use ambiente e instância da Evolution de teste, painel apontado para o Firebase de teste e uma implantação separada do Apps Script com pastas e agenda de teste. Os endereços usados pelo sistema oficial ainda precisam de configuração própria nessa cópia. Nenhum teste com cliente, assinatura, minuta ou e-mail real é necessário.

## Antes de fechar as regras

1. Verifique a autenticação da Shirley e da Grazi com seus UIDs e habilite a leitura do painel após login, incluindo ao chegar por uma URL direta e após sair da conta. Os listeners legados ainda precisam ser reabertos quando a conta entrar ou mudar.
2. Valide os pedidos internos da Vercel e do Apps Script com a autenticação nova. Execute uma rodada fictícia da entrada de WhatsApp, uma minuta simples, uma continuação de job, a seleção e a baixa do arquivo, e um teste de assinatura na agenda de teste.
3. Revise as regras efetivas de `/pedidos` e `/cobrancas`. Clientes devem continuar recebendo links privados válidos. A criação e modificação dos registros de origem devem exigir uma conta autorizada, e o Apps Script deve continuar conferindo o código para cada ação do cliente.
4. Prepare as permissões dos caminhos privados do Firebase por função. Caso e entrada só podem ser lidos pela equipe e pelas integrações que os usam. O estado de minutas, as tarefas internas e a sessão do bot também precisam de regras específicas. Confirme que uma conta fora da equipe e um acesso sem login são recusados.
5. Salve a versão atual das regras e dos deploys antes da troca. Publique primeiro os clientes já ensaiados e somente depois restrinja os caminhos do Firebase. Em caso de falha, use a versão anterior do cliente e mantenha o plugin desativado até estabilizar os fluxos.

## Validação local desta etapa

```sh
node --test testes/acesso-operacional.mjs testes/minuta-acompanhamento.mjs
node testes/joaninha-tela.mjs
```

Os testes simulam o Firebase, a conta técnica, o Apps Script e as APIs externas. A configuração nas contas reais, o teste do Apps Script implantado e o fechamento das regras ainda são etapas de homologação e ativação.
