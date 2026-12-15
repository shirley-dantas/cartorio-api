# Acesso operacional do painel oficial

As contas humanas da operação são Shirley e Grazi. O teste da integração ChatGPT → Central Prime → Bloco de Notas da Grazi foi aprovado em ambiente separado. Este ramo prepara os clientes Firebase, a tela de login operacional e a regra que permite ativar a proteção após ensaiar as contas. O painel oficial só muda quando o administrador publicar as regras e ativar a proteção no Firebase.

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

## Cadastro administrativo no Firebase

Os registros abaixo são feitos pelo administrador no console. Mantenha `restrito` ausente ou `false` durante a preparação.

| Local | Valor |
| --- | --- |
| `/painel-operacional/equipe/{uid-shirley}` | texto `shirley` |
| `/painel-operacional/equipe/{uid-grazi}` | texto `grazi` |
| `/painel-operacional/servicos/{uid-whatsapp}/whatsapp` | booleano `true` |
| `/painel-operacional/servicos/{uid-apps-script}/appsScript` | booleano `true` |
| `/central-prime-servico/{uid-central-prime}` | booleano `true` |
| `/painel-operacional/restrito` | booleano `true` somente no momento da ativação |

A leitura do modo é pública. Cada operadora pode consultar seu próprio perfil, e nenhuma delas pode escrever na lista de permissões pelo painel. As contas técnicas têm permissões próprias para casos, minutas ou orientações. O plugin confirma o perfil associado ao login quando a restrição estiver ativa.

## Antes de fechar as regras

1. Verifique a autenticação da Shirley e da Grazi com seus UIDs, incluindo ao chegar por uma URL direta, trocar de conta e sair. A tela abre as escutas dos casos apenas após confirmar o perfil quando `restrito` está ativo.
2. Valide os pedidos internos da Vercel e do Apps Script com a autenticação nova. Execute uma rodada fictícia da entrada de WhatsApp, uma minuta simples, uma continuação de job, a seleção e a baixa do arquivo, e um teste de assinatura na agenda de teste.
3. Ensaie os links privados de `/pedidos` e `/cobrancas`. Na proposta, o cliente com o código mantém a leitura e envia suas ações ao Apps Script. A equipe e o Apps Script são os únicos que podem gravar diretamente esses registros quando a proteção está ativa.
4. Confirme que uma conta fora da equipe e um acesso sem login são recusados. As regras propostas protegem casos, entradas, notas, minutas e estado do bot conforme os papéis, com a mesma consulta de demonstração no emulador.
5. Salve a versão atual das regras e dos deploys antes da troca. Publique primeiro os clientes já ensaiados, mantenha `restrito=false` enquanto confere a implantação, e ative a proteção no final. Recarregue as abas que ainda estiverem na versão anterior do painel. Em caso de falha, mantenha o plugin desativado enquanto estabiliza os fluxos e trate qualquer reversão das regras como reabertura temporária dos caminhos legados.

## Validação local desta etapa

```sh
node --test testes/acesso-operacional.mjs testes/minuta-acompanhamento.mjs testes/painel-acesso-operacional.mjs
node testes/joaninha-tela.mjs
```

Os testes simulam o Firebase, a conta técnica, o Apps Script e as APIs externas. As regras também foram verificadas com `node testes/firebase-operacional-emulador.mjs` nos emuladores locais do projeto `demo-painel-operacional`, com Auth na porta 19199, RTDB na porta 19100 e as regras desta branch. A configuração nas contas reais, o teste do Apps Script implantado e o fechamento das regras ainda são etapas de homologação e ativação.
