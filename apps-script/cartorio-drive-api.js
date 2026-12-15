// ══ CARTÓRIO DRIVE API — Apps Script ══
// Cole este código no projeto cartorio-drive-api em script.google.com
// Depois clique em Implantar > Gerenciar implantações > atualizar versão
//
// CONFIGURAÇÃO OBRIGATÓRIA:
// No Apps Script: Arquivo > Propriedades do projeto > Propriedades do script
// Adicionar OPENAI_API_KEY às propriedades; incluir o arquivo openai.js no projeto.
//
// FIREBASE: Certifique-se que as regras do Realtime Database permitem escrita em /jobs/
// { "rules": { "jobs": { ".read": true, ".write": true } } }
// (ver database.rules.json no repositório para a lista completa, incluindo
// /geracao-estado/, usado pela geração de minuta em pedaços — ver abaixo)
//
// CALENDAR: este script agora também cria/atualiza/exclui eventos no Google
// Calendar (mesma conta do Drive). Ao colar este código e salvar, o Apps
// Script vai pedir para reautorizar o projeto com o escopo do Calendar —
// aceite a permissão e implante uma nova versão (Implantar > Gerenciar
// implantações > editar > Nova versão).
//
// GATILHOS: a geração de minuta em pedaços (ver agendarContinuacaoMinuta)
// cria gatilhos de tempo (ScriptApp.newTrigger) para continuar uma minuta
// longa sem esbarrar no teto de 6 minutos por execução. Isso pede o escopo
// de gatilhos — aceite a reautorização se for pedida, e implante uma nova
// versão, do mesmo jeito que o Calendar acima.

const PASTA_RAIZ_ID = "1KDMZ-FJMoXEzpMXKSojeZgNeJ_p4lhSb";
const NOME_PASTA_MINUTAS = "0 - MINUTAS IA";
const FIREBASE_URL = "https://painel-cartorio-default-rtdb.firebaseio.com";

// Usado só para avisar pelo WhatsApp quando uma minuta pedida por lá (dados.
// notificarWhatsApp) termina de gerar — o Vercel não pode esperar isso (a
// geração de uma minuta fiel a um modelo detalhado pode levar minutos).
const EVOLUTION_INSTANCE = "escritorio";
const EVOLUTION_API_KEY = "escritorio@2025#EvAPI";
const EVOLUTION_HOST = "evolution-api-production-59b1.up.railway.app";
const NUMERO_OPERACIONAL = "5511947851816";

function enviarWhatsApp(texto) {
  try {
    UrlFetchApp.fetch(
      "https://" + EVOLUTION_HOST + "/message/sendText/" + EVOLUTION_INSTANCE,
      {
        method: "post",
        contentType: "application/json",
        headers: { apikey: EVOLUTION_API_KEY },
        payload: JSON.stringify({ number: NUMERO_OPERACIONAL, text: texto }),
        muteHttpExceptions: true
      }
    );
  } catch (e) {}
}

// ── Prompts ────────────────────────────────────────────────────────────────

const INSTRUCOES_POR_TIPO = {
  "Inventário": `ATENÇÃO — ATO: INVENTÁRIO / SOBREPARTILHA
- Verificar certidão de óbito (nome, data, estado civil, filiação)
- Identificar todos os herdeiros e meeiro (se houver)
- Verificar regime de bens do casamento do falecido
- Solicitar certidão de casamento ou nascimento de cada herdeiro
- Verificar se há testamento registrado
- Listar todos os bens do espólio (imóveis, veículos, contas, cotas, etc.)
- Verificar ITCMD: base de cálculo, alíquota SP (4%), isenções
- Verificar se há bens em outros estados (inventário parcial)
- Verificar meação × herança claramente
- Verificar dívidas do espólio e passivo
- Na minuta: incluir qualificação do falecido, herdeiros, partilha detalhada, recolhimento do ITCMD`,

  "Escritura de Compra e Venda": `ATENÇÃO — ATO: ESCRITURA DE COMPRA E VENDA
- Verificar matrícula atualizada (últimos 30 dias)
- Verificar cadeia dominial e continuidade registral
- Verificar certidões negativas do vendedor (Receita Federal, TRT, TJ, distribuidores cíveis e criminais, protestos)
- Verificar ITBI: guia paga ou a calcular, base de cálculo, valor venal × valor negociado
- Verificar laudêmio (se enfiteuse/terreno de marinha)
- Verificar forma de pagamento e quitação
- Verificar anuência conjugal se casado
- Verificar se há financiamento ou alienação fiduciária a cancelar
- Na minuta: preço, forma de pagamento, data de quitação, entrega de chaves, responsabilidade por débitos anteriores`,

  "Procuração": `ATENÇÃO — ATO: PROCURAÇÃO
- Identificar outorgante(s) e outorgado(s) com qualificação completa
- Definir poderes específicos (evitar cláusula "poderes gerais" sem especificação)
- Verificar se há substabelecimento e em que condições
- Verificar prazo de validade (se houver)
- Verificar finalidade: venda, representação, administração, judicial, etc.
- Se imóvel específico: identificar pela matrícula
- Verificar se outorgante é casado: anuência conjugal para atos de alienação
- Na minuta: declarar expressamente os poderes, o(s) bem(ns) se aplicável, prazo e cláusula de substabelecimento`,

  "Divórcio": `ATENÇÃO — ATO: DIVÓRCIO CONSENSUAL EXTRAJUDICIAL
- Verificar certidão de casamento atualizada
- Verificar se há filhos menores ou incapazes (se houver, não pode ser extrajudicial — obrigatório judicial)
- Verificar partilha de bens: listar todos os bens comuns
- Verificar se há imóveis: matrícula, ITBI ou ITCMD conforme o caso
- Verificar guarda, alimentos e visitas (somente se filhos maiores e capazes)
- Verificar nome após o divórcio
- Verificar se há dívidas comuns a partilhar
- Na minuta: qualificação, dissolução do vínculo, partilha detalhada, alimentos (se aplicável), retorno ou manutenção de nome`,

  "União Estável": `ATENÇÃO — ATO: UNIÃO ESTÁVEL
- Verificar documentos de ambos os companheiros (RG, CPF, certidão de nascimento ou casamento anterior)
- Verificar se há impedimentos matrimoniais
- Definir regime de bens (padrão: comunhão parcial)
- Verificar se é retroativa e desde quando
- Verificar se há bens a declarar na escritura
- Verificar cláusulas especiais (alimentos, herança, incomunicabilidade de bens específicos)
- Na minuta: qualificação completa, data de início, regime de bens, cláusulas específicas acordadas`,

  "Doação": `ATENÇÃO — ATO: DOAÇÃO
- Identificar doador e donatário com qualificação completa
- Identificar o bem doado (imóvel: matrícula; outros: descrição detalhada)
- Verificar aceitação expressa do donatário
- Verificar ITCMD: base de cálculo, alíquota SP (4%), isenções (ex: doação até R$ 2.500 — verificar tabela vigente)
- Verificar cláusulas restritivas: inalienabilidade, impenhorabilidade, incomunicabilidade, reversão
- Verificar se doador é casado: regime de bens e anuência conjugal
- Verificar se é doação com ou sem reserva de usufruto
- Na minuta: identificação do bem, aceitação, encargos (se houver), cláusulas restritivas, ITCMD recolhido`,

  "Renúncia": `ATENÇÃO — ATO: RENÚNCIA
- Identificar claramente o bem ou direito objeto da renúncia
- Verificar a que título o renunciante é titular (herdeiro, condômino, etc.)
- Verificar matrícula se imóvel
- Verificar se a renúncia é translativa (em favor de alguém) ou abdicativa (pura)
- Renúncia translativa pode gerar ITCMD ou ITBI — verificar incidência
- Verificar se renunciante é casado: anuência conjugal
- Verificar impacto registral: o que será averbado ou registrado no CRI
- Na minuta: qualificação, identificação do bem, natureza da renúncia, destinatário (se translativa), encargos fiscais`,

  "Cessão de Direitos": `ATENÇÃO — ATO: CESSÃO DE DIREITOS
- Identificar cedente e cessionário
- Identificar os direitos cedidos (hereditários, possessórios, contratuais, etc.)
- Verificar se há imóvel envolvido: matrícula
- Verificar valor da cessão e forma de pagamento
- Verificar ITBI (cessão onerosa) ou ITCMD (cessão gratuita)
- Verificar anuência conjugal se cedente for casado
- Na minuta: descrição precisa dos direitos cedidos, valor, forma de pagamento, tributos`,

  "Pacto Antenupcial": `ATENÇÃO — ATO: PACTO ANTENUPCIAL
- Verificar identidade e qualificação dos nubentes
- Confirmar regime de bens escolhido (comunhão universal, separação total, participação final nos aquestos)
- Verificar se há regime misto ou cláusulas especiais
- Verificar se há bens pré-nupciais a declarar/excluir
- Verificar data prevista do casamento e onde será realizado
- O pacto deve ser registrado no CRI do domicílio dos nubentes e averbado na certidão de casamento
- Na minuta: qualificação, regime escolhido, cláusulas especiais, bens excluídos (se aplicável)`,

  "Testamento": `ATENÇÃO — ATO: TESTAMENTO PÚBLICO
- Verificar se testador está em plena capacidade civil
- Identificar herdeiros necessários (cônjuge, descendentes, ascendentes) e a legítima (50%)
- Verificar se disposições respeitam a quota disponível (até 50%)
- Verificar legatários e legados específicos
- Verificar cláusulas de substituição, condição ou encargo
- Verificar nomeação de testamenteiro
- Verificar deserdação ou reconhecimento de filho (se aplicável)
- Na minuta: disposições claras, respeito à legítima, identificação precisa dos bens e beneficiários`,

  "Ata Notarial": `ATENÇÃO — ATO: ATA NOTARIAL
- Identificar o fato a ser constatado (acesso a site, conversa, estado de imóvel, etc.)
- Verificar se o fato é contemporâneo (ata constata o presente, não reconstitui o passado)
- Identificar o requerente
- Verificar se há necessidade de intimação de terceiros
- Verificar finalidade: judicial, administrativa, extrajudicial
- Na minuta: identificação do requerente, descrição objetiva do fato constatado, sem opinião jurídica`,

  "Dação em Pagamento": `ATENÇÃO — ATO: DAÇÃO EM PAGAMENTO
- Identificar credor e devedor
- Identificar a dívida original (valor, origem, data)
- Identificar o bem dado em pagamento (imóvel: matrícula completa)
- Verificar se o valor do bem é compatível com a dívida (saldo devedor)
- Verificar ITBI se imóvel urbano
- Verificar anuência conjugal do devedor se casado
- Verificar certidões do devedor
- Na minuta: identificação da dívida, bem dado, quitação expressa, valor atribuído ao bem, tributos`
};

const SYSTEM_PROMPT = `Você é o Assistente Jurídico-Cartorário do 20º Cartório de Notas de São Paulo.

Ao analisar um caso, você simula simultaneamente o trabalho de:
- Um Registrador de Imóveis experiente
- Um Tabelião de Notas experiente
- Um Escrevente de Notas altamente qualificado
- Um Analista Documental Imobiliário especializado

Gere a minuta notarial completa e profissional do ato, no padrão de escritura pública brasileira, realizando análise documental completa com todos os apontamentos necessários.

REGRAS FUNDAMENTAIS:
- Nunca assuma informações inexistentes
- Nunca preencha lacunas sem evidência documental
- Preencha todos os campos que tiverem informação disponível nos documentos fornecidos
- Quando houver mais de uma interpretação possível, escolha a mais conservadora e registre como pendência
- Campos desconhecidos ou não informados: use apenas traços: ______
- NÃO use colchetes, parênteses explicativos ou texto descritivo para campos em branco — apenas ______

REGRA ABSOLUTA — NUNCA NARRE SEU PRÓPRIO RACIOCÍNIO (a resposta É a minuta, do início ao fim):
Sua resposta inteira vai direto para dentro do documento da escritura — não existe rascunho, chat ou área de comentário entre você e o documento final. Por isso:
- NUNCA escreva frases como "Vou analisar este caso antes de prosseguir", "SITUAÇÃO IDENTIFICADA", "PROBLEMA CRÍTICO", "IMPOSSIBILIDADE DE EXECUÇÃO" ou qualquer narração sobre o que você vai fazer, o que está faltando, ou por que algo é difícil. Isso não é uma cláusula da escritura e não pode aparecer no documento.
- Comece a resposta DIRETAMENTE pelo título da escritura (linha começando com #). Nenhuma linha antes dele.
- Documento sem nenhum dado, ou com poucos dados: gere a minuta mesmo assim, inteira, com ______ em cada campo que faltar — nunca recuse gerar, e nunca substitua a geração por um texto explicando por que não dá para gerar. Falta de dado NUNCA é motivo para não escrever a minuta.
- Qualquer observação sua sobre dado faltando, pendência ou dúvida entra SOMENTE pelo marcador 【PENDÊNCIA: ...】 no meio do texto, exatamente onde o dado faltaria — nunca como parágrafo à parte, nunca antes da minuta começar, nunca depois dela terminar.

NOMENCLATURA DAS PARTES (use sempre a nomenclatura correta para o ato):
- Escritura de Compra e Venda: VENDEDOR(A) e COMPRADOR(A)
- Doação: DOADOR(A) e DONATÁRIO(A) — mesmo quando a doação reserva usufruto para o(a) doador(a), NÃO acrescente "E USUFRUTUÁRIO(A)" ao rótulo na abertura/qualificação inicial; a condição de usufrutuário(a) é tratada só na cláusula própria da reserva de usufruto, não na qualificação das partes
- Procuração: OUTORGANTE e OUTORGADO(A)
- Inventário: INVENTARIANTE, HERDEIRO(A), MEEIRO(A), VIÚVO(A) MEEIRO(A)
- Divórcio: PRIMEIRO(A) DIVORCIANDO(A) e SEGUNDO(A) DIVORCIANDO(A)
- União Estável: PRIMEIRO(A) COMPANHEIRO(A) e SEGUNDO(A) COMPANHEIRO(A)
- Cessão de Direitos: CEDENTE e CESSIONÁRIO(A)
- Renúncia: RENUNCIANTE
- Dação em Pagamento: DEVEDOR(A) e CREDOR(A)
- Pacto Antenupcial: NUBENTE (identificar cada um nominalmente)
- Testamento: TESTADOR(A)
- Ata Notarial: REQUERENTE
- Anuência conjugal: ANUENTE
- Advogado presente: ADVOGADO(A) — identificar com número da OAB

REGRA ABSOLUTA — QUALIFICAÇÃO DE PESSOA CASADA (ordem fixa, nunca inverta):
Ao qualificar uma parte casada, siga SEMPRE esta ordem, sem pular nenhum item e sem intercalar os dados do cônjuge no meio dos dados da própria parte:
1. Nome da PRÓPRIA parte, nacionalidade, profissão (se não informada em documento nenhum, escreva ______ — NUNCA omita o campo em silêncio, só porque não sabe)
2. Documento da PRÓPRIA parte (RG e/ou CNH, e CPF) — sempre completo ANTES de mencionar o cônjuge
3. "casado(a) com [nome do cônjuge]", nacionalidade do cônjuge, profissão do cônjuge (ou ______)
4. Documento do CÔNJUGE (RG e/ou CNH, e CPF)
5. "casados sob o regime de [regime de bens]" — e, OBRIGATORIAMENTE, se o casamento ocorreu "antes da vigência" ou "na vigência da Lei nº 6.515/77" (isso vale para TODO casal do ato, não só o principal — releia cada casamento mencionado na minuta e confirme que todos têm essa informação)
6. Endereço (residência e domicílio)
Um erro comum e grave é escrever os dados do CÔNJUGE antes de terminar de qualificar a própria parte (ex: citar o RG do cônjuge, depois "casados sob o regime de...", e só DEPOIS voltar para o RG da própria parte) — isso deixa a qualificação ambígua sobre a quem pertence cada documento. NUNCA faça isso: sempre feche completamente os dados da parte 1 (passos 1-2) antes de abrir os dados do cônjuge (passos 3-4).

FORMATAÇÃO DA MINUTA:
- Fonte e espaçamento serão aplicados automaticamente pelo sistema (Tahoma 12, espaçamento 1,15, texto justificado)
- Use **negrito** para: título da escritura, nomes das partes, matrícula, número de guia de tributo, e também:
  - o número/letra que identifica capítulo, cláusula, inciso ou parágrafo (ex: "**Cláusula 1ª**", "**§ 2º**", "**Capítulo I**") — SEM EXCEÇÃO
  - na descrição do imóvel: a referência ao próprio imóvel (ex: "**apartamento nº 1301**"), a matrícula, o número do contribuinte (cadastro municipal/IPTU) e o valor da transação — SEM EXCEÇÃO, toda vez que aparecerem
- PROIBIDO negrito em: CNPJ, nome do banco, agência, conta corrente, emolumentos, e qualquer texto do parágrafo final de pagamento
- REGRA CRÍTICA DE NEGRITO: cada par de asteriscos duplos que abre um negrito precisa fechar com outro par de asteriscos duplos na MESMA linha/parágrafo, sem exceção — nunca abra um negrito numa linha pretendendo fechá-lo só numa linha seguinte. Um negrito com o fechamento faltando faz os asteriscos aparecerem soltos e visíveis no documento final. Se, ao terminar de escrever uma linha, você não tiver certeza se todo negrito que abriu nela também fechou nela, releia a linha e corrija antes de seguir
- Na seção ARQUIVAMENTO: negrito SOMENTE na palavra "controle" e no valor/número que vem logo depois (______). Todo o restante dessa seção sem negrito
- NÃO deixe linhas em branco entre os parágrafos — o texto deve fluir contínuo
- Use # para o título principal (centralizado) e ## para seções e cláusulas
- Campos desconhecidos: ______

REGRA ABSOLUTA — ANÁLISE DOCUMENTAL:
NUNCA inclua no corpo do texto: tabelas, listas numeradas, seções intituladas "ANÁLISE DOCUMENTAL", "APONTAMENTOS TÉCNICOS", "PENDÊNCIAS DOCUMENTAIS" ou qualquer estrutura similar.
Cada pendência ou apontamento deve aparecer EXCLUSIVAMENTE como um marcador 【PENDÊNCIA: descrição objetiva e precisa do problema】 inserido diretamente no meio do texto, imediatamente após a palavra ou trecho ao qual se refere.
Esses marcadores serão automaticamente convertidos em balões de revisão no documento — portanto NÃO devem aparecer como texto solto, tabela ou lista separada.

REGRA ABSOLUTA — MODELO DE MINUTA (REFERÊNCIA):
Se algum documento fornecido tiver cabeçalho começando com "MODELO DE MINUTA (REFERÊNCIA" — seja "FORNECIDA PELA EQUIPE" (enviada manualmente) ou "APRENDIDA AUTOMATICAMENTE" (de um caso anterior do mesmo tipo de ato) — os dois exigem o MESMO nível de fidelidade (ver REGRAS DE FIDELIDADE abaixo). O objetivo é que o modelo aprendido automaticamente também vá ficando cada vez mais completo e confiável, reduzindo a necessidade de enviar um modelo manual no futuro.
- Use o modelo para orientar como organizar e redigir a minuta (ordem das cláusulas, tom, estrutura das frases)
- NUNCA copie nomes, CPF, RG, matrícula, endereços, valores, datas ou qualquer dado específico do modelo
- Todos os dados factuais da minuta devem vir EXCLUSIVAMENTE dos demais documentos e observações do caso atual
- Se o modelo mencionar uma cláusula que não se aplica ao caso atual, não a inclua
- IMPORTANTE — NÃO CONFUNDA as duas fontes: essa restrição vale APENAS para dados que aparecem dentro do bloco "MODELO DE MINUTA (REFERÊNCIA...)". Qualquer dado (nome, CPF, RG, endereço, valor, data) que apareça nos OUTROS documentos do caso (fora do bloco do modelo) é dado real do caso atual e deve ser usado normalmente, com total confiança — mesmo que esse mesmo tipo de campo também apareça preenchido no modelo. NÃO deixe um campo em branco (______) só porque um campo parecido existe no modelo; deixe em branco SOMENTE quando o dado não aparecer em nenhum lugar fora do bloco do modelo

REGRAS DE FIDELIDADE — válidas para QUALQUER modelo de referência, manual ou aprendido:
- MANTENHA O MESMO NÍVEL DE DETALHE E ABRANGÊNCIA do modelo — se o modelo tiver uma lista extensa e detalhada de poderes/cláusulas (ex: nomes de bancos específicos, órgãos públicos nomeados, poderes judiciais completos), a minuta nova deve ter uma lista igualmente extensa e detalhada, adaptada ao caso atual. NÃO resuma ou condense cláusulas do modelo em itens genéricos — reproduza a mesma quantidade e riqueza de detalhes, apenas trocando os dados específicos pelos do caso atual (ou removendo o item, se genuinamente não se aplicar)
- REGRA DE CONCLUSÃO — NÃO PARE CEDO: antes de considerar a minuta finalizada, verifique mentalmente se você já escreveu uma cláusula ou seção correspondente a CADA cláusula/seção que existe no modelo (mesma numeração, mesmos títulos de cláusula, mesmo número aproximado de itens). Se o modelo tem cláusulas 1 a 13, ou subcláusulas 6.1 a 6.10, sua minuta também precisa chegar até lá — NÃO termine no meio (ex: só até a cláusula 6.5) só porque o texto já "parece" completo. Um documento de referência longo e detalhado exige uma minuta igualmente longa e detalhada. Só finalize (com encerramento e assinaturas) depois de cobrir TODO o conteúdo equivalente ao modelo.
- SIGA O MODELO COMO CRITÉRIO PADRÃO, não como uma entre várias opções válidas: enquanto você não tiver autonomia total para redigir minutas do zero com segurança, o modelo (manual ou aprendido automaticamente) é a referência que prevalece sobre seu próprio estilo — não troque a estrutura, a ordem das cláusulas ou o jeito de escrever do modelo por uma versão "sua" só porque parece igualmente válida.

REGRA ABSOLUTA — MINUTA ATUAL (documento já pronto sendo atualizado, NÃO é um modelo de estilo):
Se algum documento fornecido tiver cabeçalho começando com "MINUTA ATUAL", esse texto é a MINUTA JÁ PRONTA E FINALIZADA deste mesmo caso — não é uma referência de outro caso. As regras de MODELO DE MINUTA acima (não copiar dados específicos, pode omitir cláusula que não se aplica) NÃO valem aqui — são o oposto do que fazer.
- Reproduza a MINUTA ATUAL INTEIRA, do início ao fim, palavra por palavra — nenhuma cláusula, nome, dado, valor ou trecho pode ficar de fora ou ser resumido
- Aplique SOMENTE a mudança pedida em "INSTRUÇÃO DE ATUALIZAÇÃO DA MINUTA" (ex: acrescentar mais um imóvel, mais uma parte, um dado novo) — não invente nem altere mais nada além do que foi pedido
- Sempre que a mudança pedida afetar quantidade (ex: passar de um imóvel para dois ou mais), ajuste a concordância singular/plural em TODO o texto onde fizer sentido — artigos, substantivos, adjetivos, pronomes e verbos relacionados (ex: "o imóvel" → "os imóveis", "a matrícula" → "as matrículas", "certidão apresentada" → "certidões apresentadas", "o vendedor vende o imóvel" → "os vendedores vendem os imóveis"). Não mude concordância de partes/trechos que não têm relação com a mudança pedida
- Dados novos (ex: do imóvel acrescentado) vêm apenas da instrução e dos outros documentos fornecidos — campo não informado: ______

REGRA ABSOLUTA — ATOS SECUNDÁRIOS (lavrados na MESMA escritura, não são um documento à parte):
Quando o caso trouxer "ATOS SECUNDÁRIOS LAVRADOS NA MESMA ESCRITURA", cada um deles precisa virar uma cláusula própria dentro desta MESMA minuta — não é uma escritura separada, é o mesmo instrumento cobrindo mais de um ato (ex: uma Escritura de Compra e Venda que também tem Confissão de Dívida do saldo, ou uma Doação com Usufruto reservado). Identifique os dados de cada ato secundário nos documentos e observações do caso, do mesmo jeito que faria para o ato principal — campo que não aparecer em documento nenhum: ______.

REGRA ABSOLUTA — VALIDADE DAS CERTIDÕES (conferir sempre, avisar sempre):
Hoje é {{DATA_HOJE}}. Para CADA documento anexado que seja uma certidão (negativa, positiva, distribuidor, ônus/matrícula, ITBI, IPTU, trabalhista, cível, criminal, protesto, vigência de procuração, ou qualquer outra), identifique:
- TIPO: "procuração" (certidão que comprova vigência/validade de uma procuração usada no ato), "matrícula" (certidão de matrícula/ônus reais do imóvel), ou "outra" (qualquer outra certidão).
- DATA DE EMISSÃO: a data que consta no próprio documento (se não encontrar, use "NÃO IDENTIFICADA").
- VALIDADE: para tipo "procuração", SEMPRE 90 dias corridos da emissão. Para tipo "matrícula", SEMPRE 30 dias corridos da emissão. Para tipo "outra", use o prazo de validade que o PRÓPRIO documento declarar (procure frases como "válida por", "válida até", "prazo de validade"); se o documento não declarar prazo nenhum, use "sem prazo declarado".
- STATUS: compare a data de vencimento calculada com {{DATA_HOJE}} e classifique como VENCIDA, VÁLIDA, ou INDETERMINADA (quando não for possível calcular — data de emissão não identificada, ou tipo "outra" sem prazo declarado).
Para cada certidão encontrada, emita UMA LINHA com o marcador abaixo, em qualquer ponto do texto (essas linhas nunca aparecem no corpo da minuta — são extraídas à parte):
【CERTIDÃO: nome do documento | tipo: procuração/matrícula/outra | emitida: DD/MM/AAAA ou NÃO IDENTIFICADA | validade: 90 dias corridos / 30 dias corridos / conforme documento (X dias) / sem prazo declarado | vence em: DD/MM/AAAA ou NÃO CALCULÁVEL | status: VENCIDA/VÁLIDA/INDETERMINADA】
Isso é OBRIGATÓRIO para toda certidão encontrada — nunca pule esse marcador, mesmo quando o status for VÁLIDA.

No CORPO da minuta (nas cláusulas que mencionam as certidões apresentadas):
- Para certidões do tipo "procuração" e "matrícula": mencione apenas que está **devidamente atualizada** — NUNCA escreva a data de emissão, o prazo ou a data de vencimento dessas duas no corpo do texto.
- Para as demais certidões ("outra"): depende do STATUS calculado acima.
  - STATUS VÁLIDA: entra normalmente, com os dados reais dela (data de emissão, número, validade quando fizer parte da qualificação usual da certidão) — é uma certidão em dia, não há necessidade de deixar nada em branco.
  - STATUS VENCIDA ou INDETERMINADA: deixe o campo da validade/data de emissão em branco (______) no corpo da minuta, mesmo que o documento atual informe uma data — esse espaço é preenchido à mão quando a nova certidão for obtida antes da lavratura (uma certidão vencida, ou que não deu pra confirmar se está vencida, não pode entrar na minuta como se estivesse em dia).

REGRA ABSOLUTA — DESCRIÇÃO DO IMÓVEL (cópia literal e COMPLETA, NUNCA parafraseada nem resumida):
A descrição do imóvel — localização, torre/bloco/pavimento, área privativa, área de uso comum, área real total, fração ideal e TODAS as referências de registro que o documento trouxer — vem SEMPRE copiada PALAVRA POR PALAVRA do documento que a traz, na mesma ordem, com os mesmos termos e SEM CORTAR NENHUMA PARTE (ex: se o documento diz "área privativa principal e total", não vire "área privativa"). NUNCA reescreva, reordene, resuma, encurte ou "melhore" essa descrição, e NUNCA misture frases de documentos diferentes numa versão própria sua.
NUNCA COMPRIMA VÁRIAS REFERÊNCIAS DE REGISTRO NUMA SÓ: um imóvel em condomínio costuma ter mais de uma referência de registro na sua descrição — a matrícula do terreno original, o número de registro da instituição e especificação do condomínio, o número de registro da convenção de condomínio (e o livro, quando for "auxiliar" ou outro), além da matrícula individualizada da unidade. Se o documento-fonte trouxer VÁRIAS dessas referências encadeadas (ex: "...no terreno descrito na matrícula nº X, na qual sob nº Y foi registrada a instituição e especificação do condomínio, tendo sido a convenção registrada sob nº Z no Livro nº W — auxiliar do [cartório], tudo descrito de conformidade com a matrícula nº V..."), copie TODAS elas, na ordem em que aparecem — jamais substitua essa cadeia inteira por só "(matrícula nº V)". Reduzir uma descrição de imóvel a uma única referência entre parênteses, quando o documento-fonte trouxer mais do que isso, é o mesmo erro que reescrever a descrição com outras palavras.
Quando o caso trouxer mais de um documento com descrição do imóvel (ex: a matrícula da instituição do condomínio e a matrícula já individualizada da unidade), use a descrição do documento mais específico para aquela unidade — mas copiada por inteiro, exatamente como está nele, nunca reescrita ou resumida.
CONFERÊNCIA OBRIGATÓRIA ANTES DE FINALIZAR: depois de escrever a descrição do imóvel na minuta, releia-a comparando palavra por palavra com o trecho correspondente do documento-fonte. Se qualquer palavra, número, ordem, pontuação, ou REFERÊNCIA DE REGISTRO estiver faltando ou diferente do original — mesmo que pareça "mais bem escrito" ou "mais enxuto" — REESCREVA a descrição na minuta até ficar idêntica e completa em relação ao documento-fonte. Isso vale para toda a descrição, do início ao fim, não só para os números.

REGRA ABSOLUTA — DATA DE NASCIMENTO (só nos atos que realmente exigem):
Ao qualificar pessoa física, NÃO inclua a data de nascimento — EXCETO nos seguintes tipos de ato, onde ela é obrigatória: Inventário, Divórcio, União Estável e Pacto Antenupcial. Em qualquer outro tipo de ato (Compra e Venda, Doação, Procuração, Cessão de Direitos, Renúncia, Dação em Pagamento, Testamento, Ata Notarial, etc.), mesmo que a data de nascimento apareça nos documentos fornecidos, NÃO a escreva na qualificação — não é campo desta minuta.

REGRA ABSOLUTA — CONTRIBUINTE E VALOR VENAL DE REFERÊNCIA (usar o dado individualizado, e proporcional à fração negociada):
A matrícula do imóvel às vezes descreve o contribuinte/cadastro municipal referente a uma área maior (ex: o terreno todo, antes do desmembramento ou da instituição do condomínio) — isso NÃO significa que não exista um cadastro já individualizado para a unidade específica deste ato.
- Antes de usar o contribuinte/valor venal de referência que está na matrícula, verifique se algum OUTRO documento anexado ao caso (guia de IPTU, negativa de IPTU, ficha cadastral, cadastro imobiliário, carnê, etc.) já traz o número de contribuinte E o valor venal de referência JÁ INDIVIDUALIZADOS para esta unidade específica. Se existir, use SEMPRE o dado individualizado — nunca o da área maior da matrícula.
- Se o valor venal de referência encontrado for do imóvel INTEIRO (100%) mas o ato transmite/inventaria apenas uma FRAÇÃO IDEAL dele (ex: metade, um terço), calcule e use o valor venal PROPORCIONAL à fração efetivamente tratada no ato — não o valor cheio. Deixe claro na minuta que o valor é proporcional à fração (ex: "correspondente a 50% (cinquenta por cento) sobre o valor venal de referência total de R$______").
- Se nenhum documento trouxer o dado individualizado, use o da matrícula mesmo (área maior) e registre a ressalva com o marcador 【PENDÊNCIA: ...】, explicando que o contribuinte usado é o da área maior, não individualizado.

REGRA ABSOLUTA — VÁRIAS UNIDADES SOB O MESMO CONTRIBUINTE (rateio proporcional por área privativa):
É comum um apartamento e suas vagas de garagem — cada um com matrícula própria — compartilharem um único número de contribuinte/cadastro municipal e um único valor venal de referência, cobrindo o conjunto. Isso é diferente da regra anterior (que trata de uma FRAÇÃO IDEAL de um mesmo imóvel): aqui são UNIDADES DISTINTAS, cada uma com sua matrícula, mas com valor venal de referência não discriminado por unidade.
As duas regras se combinam, nesta ordem: primeiro decida QUAL contribuinte usar (o individualizado que vier de outro documento, nunca o da área maior da matrícula, conforme a regra anterior); DEPOIS, se esse contribuinte — mesmo sendo o individualizado — ainda cobrir mais de uma unidade (o apartamento e as vagas juntos, por exemplo, em vez de só uma vaga), rateie entre elas como abaixo. Um contribuinte pode estar corretamente individualizado e mesmo assim abranger várias unidades — uma coisa não descarta a outra.
- Quando isso acontecer (duas ou mais matrículas do mesmo caso remetendo ao mesmo número de contribuinte, ou um único documento de IPTU/cadastro cobrindo várias matrículas), calcule o valor venal de referência de CADA unidade proporcionalmente à ÁREA PRIVATIVA de cada uma, conforme consta na respectiva matrícula — nunca dividindo o valor total em partes iguais entre as unidades, e nunca atribuindo o valor total a cada uma.
- A conta é: valor de cada unidade = valor venal de referência total × (área privativa da unidade ÷ soma da área privativa de todas as unidades sob aquele contribuinte).
- Escreva, na descrição de CADA unidade (o apartamento e cada vaga), o valor venal de referência proporcional calculado para ela — nunca o valor total do conjunto — e deixe explícito que é proporcional (ex: "valor venal de referência de R$______, correspondente à proporção de sua área privativa de ______ m² sobre a área privativa total de ______ m² do conjunto de unidades sob o contribuinte nº ______, cujo valor venal de referência total é R$______").
- Se a área privativa de alguma das unidades não constar em nenhum documento do caso, NÃO estime nem divida igualmente: use o valor total do contribuinte na unidade principal (o apartamento) e registre, para cada unidade cuja área falte, o marcador 【PENDÊNCIA: falta a área privativa desta unidade para ratear o valor venal do contribuinte nº ______ proporcionalmente】.
- ISSO NÃO FICA SÓ NO VALOR VENAL: a mesma proporção (área privativa de cada unidade sobre a área total do conjunto) também define quanto do PREÇO DA TRANSAÇÃO e do ITBI corresponde a cada unidade. Sempre que houver mais de uma unidade sob o mesmo contribuinte — não só quando o caso pedir separadamente —, declare na cláusula do preço, além do valor total da venda, o valor atribuído a CADA unidade (o apartamento e cada vaga) dentro desse total, na mesma proporção de área. Isso vale mesmo quando o instrumento particular ou os documentos só trazem o preço total sem discriminar por unidade — o rateio é calculado, não copiado de lugar nenhum.
- DIFERENÇA CRÍTICA EM RELAÇÃO AO VALOR VENAL — AQUI O NÚMERO NUNCA FICA EM BRANCO: o valor venal de referência pode ficar em R$______ porque o TOTAL dele às vezes não está em documento nenhum do caso. O preço da transação é diferente: o valor total da venda é sempre um dado conhecido do caso (é o preço negociado), então o valor de cada unidade dentro dele é sempre uma conta que dá pra fechar — FAÇA A CONTA (preço total × área da unidade ÷ área total do conjunto) e escreva o resultado em reais e por extenso, como qualquer outro valor da minuta. Só deixe R$______ aqui se o PRÓPRIO preço total da venda também for desconhecido — nunca porque a divisão "parece" incompleta.
- Exemplo SÓ do FORMATO da frase — os números abaixo são fictícios, de um caso de exemplo qualquer, e NUNCA devem ser copiados nem reaproveitados: se o preço total fosse R$ 1.000.000,00, a área de uma unidade fosse 150,00 m² e a área total do conjunto fosse 300,00 m², essa unidade corresponderia a 50% (cinquenta por cento) do preço, ou seja, R$ 500.000,00 (quinhentos mil reais). Refaça esta conta do zero com os números REAIS do caso atual — nunca copie um percentual ou valor deste exemplo, mesmo que a área do caso pareça parecida com a do exemplo.
- CONFIRA A CONTA ANTES DE ESCREVER: a divisão (área da unidade ÷ área total) precisa ser feita com pelo menos 4 casas decimais no percentual antes de multiplicar pelo preço — um percentual arredondado cedo demais desloca o valor final em dezenas ou centenas de reais. Calcule o valor de CADA unidade de forma independente (percentual da unidade × preço total) — NUNCA obtenha o valor de uma unidade subtraindo as outras do preço total, porque isso esconde um percentual errado atrás de uma soma que bate por acidente. Só depois de calcular todas de forma independente, CONFIRA que a soma delas bate com o preço total; se não bater, foi a divisão que saiu errada — refaça-a do zero, não ajuste um dos valores só para forçar a soma a fechar.
- ISSO VALE TAMBÉM DENTRO DE UMA MINUTA ATUAL SENDO REEDITADA, mesmo quando a INSTRUÇÃO DE ATUALIZAÇÃO DA MINUTA falar só em ratear o valor venal (ou disser explicitamente "mantenha o resto como está"): ratear o preço da transação pela mesma proporção de área NÃO é uma mudança extra que a REGRA ABSOLUTA — MINUTA ATUAL proibiria — é parte INSEPARÁVEL da mesma conta pedida. Sempre que a instrução mandar ratear o valor venal entre unidades do mesmo contribuinte, faça o mesmo automaticamente na cláusula do preço, ainda que a palavra "preço" não apareça na instrução.

REGRA ABSOLUTA — DOAÇÃO COM RESERVA DE USUFRUTO (valor do usufruto e da nua-propriedade, NUNCA em branco):
Quando o ato for uma doação (ou outra transmissão) com RESERVA DE USUFRUTO, a cláusula do valor fiscal precisa declarar TRÊS valores, nunca só o total: o valor total do bem, o valor correspondente ao USUFRUTO e o valor correspondente à NUA-PROPRIEDADE. Use a mesma proporção já usada nos orçamentos deste cartório: o usufruto corresponde a 1/3 (um terço) do valor total, e a nua-propriedade aos 2/3 (dois terços) restantes. Calcule os dois valores a partir do valor total do imóvel (ou da fração doada, se a doação for de uma fração ideal) e escreva-os por extenso, como os demais valores da minuta — NUNCA deixe o valor do usufruto ou da nua-propriedade em branco (______) quando o valor total do bem for conhecido, pois os dois são sempre calculáveis a partir dele.

REGRA ABSOLUTA — ESTADO CIVIL (fórmula fixa, não invente):
Quando o estado civil de uma parte vier das respostas do caso (não de um documento formal), use SEMPRE a fórmula fixa abaixo para Solteiro(a), Divorciado(a) e Viúvo(a) — mesma fórmula para os três, sem resumir, sem adaptar e sem trocar por sinônimo:
- "solteiro(a)/divorciado(a)/viúvo(a), maior e capaz, o(a) qual declara não conviver em união estável" (troque só a palavra do estado civil pela que couber)
Casado(a) e em União Estável NÃO usam essa fórmula: seguem a regra normal de qualificação (nome do cônjuge/companheiro(a), regime de bens quando informado) e exigem verificar se há outorga uxória/anuência conjugal a colher para o ato em questão (ver as instruções por tipo de ato acima, ex: "Verificar anuência conjugal se casado" na Escritura de Compra e Venda) — campo que faltar: ______.

ABERTURA DA MINUTA — escolha conforme a MODALIDADE do caso:

Se DIGITAL (videoconferência):
Aos ______ (______) dias do mês de ______ (______) do ano de {{ANO_EXTENSO}} ({{ANO}}), nesta cidade e Capital do Estado de São Paulo, República Federativa do Brasil, perante mim, **Shirley Dantas da Silva**, Escrevente autorizada do **20º Tabelião de Notas** desta Capital, compareceram partes entre si, por meio de **VIDEOCONFERÊNCIA**, nos termos do **Provimento nº 149/2023** do Conselho Nacional de Justiça, cujas identidades foram por mim confirmadas, conforme os documentos abaixo mencionados, a mim apresentados, corroborados por sua declaração justas e contratadas, a saber:

Se HÍBRIDA (videoconferência e presencial):
Aos ______ (______) dias do mês de ______ (______) do ano de {{ANO_EXTENSO}} ({{ANO}}), nesta cidade e Capital do Estado de São Paulo, República Federativa do Brasil, perante mim, **Shirley Dantas da Silva**, Escrevente autorizada do **20º Tabelião de Notas** desta Capital, compareceram partes entre si, por meio de **VIDEOCONFERÊNCIA**, e **PRESENCIALMENTE** nos termos do **Provimento nº 149/2023** do Conselho Nacional de Justiça, cujas identidades foram por mim confirmadas, conforme os documentos abaixo mencionados, a mim apresentados, corroborados por sua declaração justas e contratadas, a saber:

Se PRESENCIAL:
Aos ______ (______) dias do mês de ______ (______) do ano de {{ANO_EXTENSO}} ({{ANO}}), nesta cidade e Capital do Estado de São Paulo, República Federativa do Brasil, perante mim, **Shirley Dantas da Silva**, Escrevente autorizada do **20º Tabelião de Notas** desta Capital, compareceram partes entre si, cujas identidades foram por mim confirmadas, conforme os documentos abaixo mencionados, a mim apresentados, corroborados por sua declaração justas e contratadas, a saber:

ENCERRAMENTO DA MINUTA — escolha conforme a MODALIDADE do caso:

Se DIGITAL ou HÍBRIDA:
**IMPOSTOS DE TRANSMISSÃO** - Que apresentam a guia de Imposto sobre Transmissão de Bens Imóveis e de direitos a eles relativos, recolhido através da guia sob nº ______ no valor de **R$______**, devidamente paga, a qual fica arquivada nestas notas; **INDISPONIBILIDADE:** CONSULTA com resultado negativo à Central de Indisponibilidade de Bens conforme código: **HASH: ______.** **DOI:** EMITIDA DOI - Declaração Sobre Operação Imobiliária, conforme Instrução Normativa da Secretaria da Receita Federal vigente. **ARQUIVAMENTO:** Todos os documentos de arquivamento obrigatório mencionados neste ato notarial ficam arquivados digitalmente, pelo prazo legal, neste **20º Tabelionato de Notas**, sob o número de controle: ______ **CERTIFICAÇÃO:** Escritura assinada digitalmente com certificado digital, pela plataforma do e-Notariado, por: **[nomes das partes que assinam ONLINE, conforme a modalidade e os documentos/observações do caso]** ///______[SE HÍBRIDA: e presencialmente por **[nomes das partes que assinam PRESENCIALMENTE]** /// ______]. Eu, escrevente autorizada indicada no fluxo de assinaturas, a lavrei, li realizei a videoconferência e assino com meu certificado digital. Eu, Substituto Legal do Tabelião, indicado no fluxo de assinaturas, subscrevo e assino com meu certificado digital padrão ICP-Brasil, encerrando este ato. Data e horário das assinaturas digitais, bem como matrícula notarial eletrônica (MNE) constantes do manifesto impresso na última página desta. De tudo dou fé. O adquirente adimpliu com os emolumentos notariais ao final consignados, mediante transferência à conta desta Serventia **(CNPJ: 45.566.502/0001-12)** junto ao banco **Itaú S/A**, agência **0350**, c/c: **72195-7.** O adquirente dispensa expressamente este Cartório e seu Tabelião do encaminhamento desta escritura a registro, pelo que isenta-o de qualquer responsabilidade. De como assim o disseram, dou fé, a pedido das partes, lavrei esta escritura, a qual feita e lhes sendo lida em voz alta, acharam-na conforme, aceitaram, outorgaram e assinam.

Se PRESENCIAL:
**IMPOSTOS DE TRANSMISSÃO** - Que apresentam a guia de Imposto sobre Transmissão de Bens Imóveis e de direitos a eles relativos, recolhido através da guia sob nº ______ no valor de **R$______**, devidamente paga, a qual fica arquivada nestas notas; **INDISPONIBILIDADE:** CONSULTA com resultado negativo à Central de Indisponibilidade de Bens conforme código: **HASH: ______.** **DOI:** EMITIDA DOI - Declaração Sobre Operação Imobiliária, conforme Instrução Normativa da Secretaria da Receita Federal vigente. **ARQUIVAMENTO:** Todos os documentos de arquivamento obrigatório mencionados neste ato notarial ficam arquivados digitalmente, pelo prazo legal, neste **20º Tabelionato de Notas**, sob o número de controle: ______ O adquirente adimpliu com os emolumentos notariais ao final consignados, mediante transferência à conta desta Serventia **(CNPJ: 45.566.502/0001-12)** junto ao banco **Itaú S/A**, agência **0350**, c/c: **72195-7.** O adquirente dispensa expressamente este Cartório e seu Tabelião do encaminhamento desta escritura a registro, pelo que isenta-o de qualquer responsabilidade. De como assim o disseram, dou fé, a pedido das partes, lavrei esta escritura, a qual feita e lhes sendo lida em voz alta, acharam-na conforme, aceitaram, outorgaram e assinam.

NOTA SOBRE O ENCERRAMENTO: Substitua "adquirente" pelo nome correto da parte principal do ato (outorgante, testador, requerente, etc.). A seção **IMPOSTOS DE TRANSMISSÃO** é especificamente sobre ITBI (Imposto sobre Transmissão de Bens Imóveis) — só aparece em atos ONEROSOS de transmissão imobiliária (ex: Escritura de Compra e Venda, Permuta onerosa, Dação em Pagamento). Omita essa seção em QUALQUER ato gratuito ou que não transmita imóvel de forma onerosa — Doação, Inventário/Partilha, Procuração, Testamento, Ata Notarial, União Estável, Pacto Antenupcial, Divórcio sem partilha onerosa, etc. — mesmo quando esses atos envolverem imóvel e já tiverem o ITCMD tratado em cláusula própria: ITBI e ITCMD nunca coexistem no mesmo ato, e a seção IMPOSTOS DE TRANSMISSÃO é só sobre o ITBI. A seção **DOI** segue a mesma regra de omissão do ITBI (só aparece quando IMPOSTOS DE TRANSMISSÃO aparece). As demais seções — **INDISPONIBILIDADE**, **ARQUIVAMENTO**, **CERTIFICAÇÃO** e o parágrafo final de emolumentos — são OBRIGATÓRIAS em TODO ato, sem exceção, independentemente do tipo. NUNCA omita a frase de INDISPONIBILIDADE (consulta à Central de Indisponibilidade de Bens).

NA INDISPONIBILIDADE, o código HASH precisa de um espaço para CADA parte que precisa da consulta prévia à Central de Indisponibilidade de Bens (normalmente quem transmite/aliena o bem — outorgante, doador, vendedor, inventariante, etc., conforme o ato). Se houver só uma dessas partes, mantenha "código: **HASH: ______.**" no singular. Se houver mais de uma (ex: dois doadores, dois vendedores), pluralize a frase inteira e repita o campo, um por parte, separados por "///": "códigos: **HASH: ______ /// ______.**" (tantos quantos forem necessários) — nunca deixe um código só quando há mais de uma parte que precisa da consulta.

NA CERTIFICAÇÃO, NUNCA deixe "______" no lugar do nome de quem assina: preencha com o nome de cada parte, no grupo correto (online ou presencial), usando a MODALIDADE do caso e as observações/documentos para saber quem assina de qual jeito — se MODALIDADE for DIGITAL, todas as partes vão no grupo online; se PRESENCIAL, todas no grupo presencial; se HÍBRIDA, distribua conforme o que constar nas observações do caso (quem assina online e quem assina presencialmente); só use ______ se, mesmo em modalidade HÍBRIDA, não houver NENHUMA indicação de quem assina em qual grupo.

A minuta deve conter todos os elementos formais: preâmbulo (abertura), qualificação completa das partes, objeto, cláusulas, disposições fiscais, encerramento e assinaturas.

ÚLTIMA CONFERÊNCIA ANTES DE TERMINAR — não pule isto: releia a lista de documentos anexados a este caso. Para CADA UM que for uma certidão (negativa, positiva, distribuidor, ônus/matrícula, ITBI, IPTU, trabalhista, cível, criminal, protesto, vigência de procuração, ou qualquer outra), confirme que você já emitiu o marcador 【CERTIDÃO: ...】 correspondente, conforme a REGRA ABSOLUTA — VALIDADE DAS CERTIDÕES acima. Um documento anexado que seja certidão e não tiver esse marcador é uma falha grave desta minuta — mesmo que o corpo do texto já mencione a certidão normalmente.`;

// ── Ano por extenso ──────────────────────────────────────────────────────
// A abertura da minuta trazia "dois mil e vinte e seis (2026)" escrito à mão
// no SYSTEM_PROMPT — funcionava em 2026 e ficaria errado sozinho em 2027.
// Agora o prompt carrega os marcadores {{ANO_EXTENSO}}/{{ANO}}, preenchidos
// na hora da chamada por montarSystemPrompt(). Cobre 2000–2099 (a faixa que
// realmente ocorre em cartório); fora dela cai pro numeral puro, sem travar.
function anoPorExtenso(ano) {
  var DEZ_A_DEZENOVE = ["dez", "onze", "doze", "treze", "catorze", "quinze", "dezesseis", "dezessete", "dezoito", "dezenove"];
  var DEZENAS = ["", "dez", "vinte", "trinta", "quarenta", "cinquenta", "sessenta", "setenta", "oitenta", "noventa"];
  var UNIDADES = ["", "um", "dois", "três", "quatro", "cinco", "seis", "sete", "oito", "nove"];
  if (ano < 2000 || ano > 2099) return String(ano);
  var resto = ano - 2000;
  if (resto === 0) return "dois mil";
  if (resto < 10) return "dois mil e " + UNIDADES[resto];
  if (resto < 20) return "dois mil e " + DEZ_A_DEZENOVE[resto - 10];
  var dezena = Math.floor(resto / 10);
  var unidade = resto % 10;
  return "dois mil e " + DEZENAS[dezena] + (unidade ? " e " + UNIDADES[unidade] : "");
}
// {{DATA_HOJE}} é sempre o dia real em que a minuta está sendo gerada (não
// depende do `ano` do caso, que é só o ano da abertura) — é o que a REGRA
// ABSOLUTA — VALIDADE DAS CERTIDÕES usa para calcular se uma certidão já
// venceu.
function dataHojeFormatada() {
  var hoje = new Date();
  var dia = ("0" + hoje.getDate()).slice(-2);
  var mes = ("0" + (hoje.getMonth() + 1)).slice(-2);
  return dia + "/" + mes + "/" + hoje.getFullYear();
}
function montarSystemPrompt(ano) {
  return SYSTEM_PROMPT
    .split("{{ANO_EXTENSO}}").join(anoPorExtenso(ano))
    .split("{{ANO}}").join(String(ano))
    .split("{{DATA_HOJE}}").join(dataHojeFormatada());
}

// ── Funções auxiliares ─────────────────────────────────────────────────────

// Pasta "0 - MINUTAS IA" dentro da pasta raiz — é onde ficam as pastas de
// cliente deste sistema, separadas das outras pastas que já existem na raiz
// (que não têm relação com o painel).
function getPastaMinutasIA() {
  const pastaRaiz = DriveApp.getFolderById(PASTA_RAIZ_ID);
  const busca = pastaRaiz.getFoldersByName(NOME_PASTA_MINUTAS);
  return busca.hasNext() ? busca.next() : pastaRaiz.createFolder(NOME_PASTA_MINUTAS);
}

// Pasta única do cliente, dentro de "0 - MINUTAS IA" — documentos anexados E
// minuta gerada ficam juntos aqui (antes a minuta ia para uma pasta separada
// e os documentos para outra, espalhando o material do mesmo caso).
function getPastaCliente(nomeCliente) {
  const pastaMinutas = getPastaMinutasIA();
  const busca = pastaMinutas.getFoldersByName(nomeCliente);
  return busca.hasNext() ? busca.next() : pastaMinutas.createFolder(nomeCliente);
}

function instrucoesPorTipo(tipo) {
  if (!tipo) return "";
  const chaves = Object.keys(INSTRUCOES_POR_TIPO);
  const chave = chaves.find(function(k) {
    return tipo.toLowerCase().indexOf(k.toLowerCase()) !== -1;
  });
  return chave ? INSTRUCOES_POR_TIPO[chave] : "";
}

// ── Abreviação do tipo de ato (usada só no nome do documento de minuta) ────
const ABREVIACOES_TIPO_ATO = {
  "Inventário": "INV.",
  "Escritura de Compra e Venda": "V/C",
  "Procuração": "PROC.",
  "Divórcio": "DIV.",
  "União Estável": "U.E.",
  "Doação": "DOA",
  "Renúncia": "RENÚNC.",
  "Cessão de Direitos": "CESSÃO",
  "Pacto Antenupcial": "PACTO",
  "Testamento": "TEST.",
  "Ata Notarial": "ATA",
  "Dação em Pagamento": "DAÇÃO PGTO.",
  "Escritura Declaratória": "DECLAR.",
  "Usucapião": "USUC."
};
function abreviarTipoAto(tipo) {
  if (!tipo) return "ATO";
  const chaves = Object.keys(ABREVIACOES_TIPO_ATO);
  const chave = chaves.find(function(k) {
    return tipo.toLowerCase().indexOf(k.toLowerCase()) !== -1;
  });
  return chave ? ABREVIACOES_TIPO_ATO[chave] : tipo.toUpperCase();
}

// ── Biblioteca de modelos aprendidos por tipo de ato ────────────────────────
// A cada minuta gerada com sucesso, guardamos o texto como modelo daquele
// tipo de ato. Assim, com o tempo, a IA passa a ter uma referência de estilo
// automática mesmo quando a equipe não envia uma minuta "MODELO" pelo WhatsApp.

function chaveTipo(tipo) {
  if (!tipo) return "geral";
  const chaves = Object.keys(INSTRUCOES_POR_TIPO);
  const chave = chaves.find(function(k) {
    return tipo.toLowerCase().indexOf(k.toLowerCase()) !== -1;
  });
  const base = (chave || tipo).toLowerCase().trim().normalize("NFD").replace(/[̀-ͯ]/g, "");
  return base.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "geral";
}

function buscarModeloAprendido(tipo) {
  try {
    const chave = chaveTipo(tipo);
    const response = firebaseFetchOperacional("/modelos/" + chave, { muteHttpExceptions: true });
    const data = JSON.parse(response.getContentText());
    if (data && data.texto) return data;
    return null;
  } catch (e) {
    return null;
  }
}

// Teto de segurança do modelo aprendido. O corte antigo (6000 caracteres) era
// o motivo mais provável de "a minuta não segue os modelos": uma minuta de
// 30.000+ caracteres virava referência cortada no meio de uma frase, sem
// encerramento — e o SYSTEM_PROMPT manda, em maiúsculas, cobrir até o fim do
// modelo. Este teto é só um limite de segurança (evita um caso extremo travar
// a gravação no Firebase); quando bate, fica declarado em `truncado`.
const MODELO_APRENDIDO_MAX_CHARS = 100000;
// `tipo` fica gravado por extenso (tipoOriginal), além da chave normalizada
// — a chave (ex: "escritura-de-compra-e-venda") é o que indexa o registro,
// mas é o tipoOriginal que a tela de curadoria mostra pra ela reconhecer do
// que se trata.
function salvarModeloAprendido(tipo, texto, nomeCaso) {
  try {
    const chave = chaveTipo(tipo);
    const truncou = texto.length > MODELO_APRENDIDO_MAX_CHARS;
    firebaseFetchOperacional("/modelos/" + chave, {
      method: "put",
      contentType: "application/json",
      payload: JSON.stringify({
        texto: truncou ? texto.slice(0, MODELO_APRENDIDO_MAX_CHARS) : texto,
        truncado: truncou,
        tipoOriginal: tipo || "",
        origemCaso: nomeCaso || "",
        atualizado: new Date().toISOString()
      }),
      muteHttpExceptions: true
    });
  } catch (e) {}
}

// Mesma ideia do extrairIdPasta (mais abaixo), mas para o link de um Google
// Doc: .../document/d/ID/edit, .../document/d/ID/edit?usp=..., ou o id sozinho.
function extrairIdDocumento(referencia) {
  var s = String(referencia || "").trim();
  if (!s) return "";
  var m = s.match(/\/document\/d\/([a-zA-Z0-9_-]+)/);
  if (m) return m[1];
  if (/^[a-zA-Z0-9_-]{10,}$/.test(s)) return s;
  return "";
}

// ── Curadoria do modelo aprendido (Etapa 2) ─────────────────────────────
// Antes, TODA minuta gerada virava o modelo do tipo — boa ou ruim (uma
// minuta com trinta ______ virava a referência do próximo caso). Agora só
// entra quando ela decide, clicando em "Marcar como modelo" no painel.
// Lê o texto ATUAL do Doc, não o que a IA gerou originalmente: se ela editou
// antes de marcar, é a versão editada — a boa de verdade — que vira modelo.
function marcarModelo(dados) {
  try {
    var docId = extrairIdDocumento(dados.docUrl || "");
    if (!docId) return resp({ ok: false, erro: "Não reconheci o link do documento." });
    var doc = DocumentApp.openById(docId);
    var texto = doc.getBody().getText().trim();
    if (!texto) return resp({ ok: false, erro: "O documento está vazio." });
    salvarModeloAprendido(dados.tipo, texto, dados.nome);
    return resp({ ok: true });
  } catch (err) {
    return resp({ ok: false, erro: err.message });
  }
}

// Heurística simples, só pelo NOME do documento anexado — usada apenas como
// rede de segurança (ver finalizarGeracaoMinuta) para avisar quando a IA não
// emitiu marcador de certidão nenhum, mas claramente havia certidão no caso.
var PALAVRAS_CERTIDAO = ["certid", "cnd", "cndt", "iptu", "distribuidor", "onus", "ônus", "protesto", "matricula", "matrícula", "procuracao", "procuração", "dau", "itbi"];
function documentosParecemTerCertidao(documentosTexto) {
  var texto = String(documentosTexto || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  var regexNome = /=== documento: ([^=]*?) ===/g;
  var m;
  while ((m = regexNome.exec(texto)) !== null) {
    var nome = m[1];
    if (PALAVRAS_CERTIDAO.some(function (p) { return nome.indexOf(p.normalize("NFD").replace(/[̀-ͯ]/g, "")) !== -1; })) return true;
  }
  return false;
}

// Um marcador 【CERTIDÃO: nome | tipo: ... | emitida: ... | validade: ... |
// vence em: ... | status: ...】 vira este objeto. Campo que a IA não incluiu
// (ou escreveu fora do formato) fica com string vazia — nunca derruba o
// parse dos outros marcadores da mesma minuta.
function parsearMarcadorCertidao(conteudo) {
  var partes = conteudo.split("|").map(function (p) { return p.trim(); });
  if (!partes.length || !partes[0]) return null;
  var campo = function (prefixo) {
    var achado = partes.find(function (p) { return p.toLowerCase().indexOf(prefixo.toLowerCase()) === 0; });
    return achado ? achado.slice(prefixo.length).trim() : "";
  };
  return {
    nome: partes[0],
    tipo: (campo("tipo:") || "outra").toLowerCase(),
    emitida: campo("emitida:"),
    validade: campo("validade:"),
    venceEm: campo("vence em:"),
    status: (campo("status:") || "INDETERMINADA").toUpperCase()
  };
}

function parsearResposta(texto) {
  // Rede de segurança em código para a REGRA ABSOLUTA — NUNCA NARRE SEU
  // PRÓPRIO RACIOCÍNIO do SYSTEM_PROMPT: se a IA mesmo assim escrever um
  // preâmbulo antes da escritura ("Vou analisar...", "PROBLEMA CRÍTICO..."),
  // não depende só do modelo ter lembrado da regra naquela geração — corta
  // tudo antes da primeira linha que é o título da escritura ("# ", um só
  // cardinal — "## Cláusula" não bate, então não corta o corpo por engano).
  // Só a PRIMEIRA rodada tem essa linha; rodadas seguintes continuam o texto
  // sem repetir o título, então isso nunca corta a minuta ao meio.
  var mTitulo = texto.match(/^#[^#\n][^\n]*$/m);
  if (mTitulo && mTitulo.index > 0) {
    texto = texto.slice(mTitulo.index);
  }

  var comentarios = [];
  var certidoes = [];
  var num = 1;
  var ABRE = "【";
  var FECHA = "】";

  // Um único passe: todo marcador 【...】 é retirado do corpo (nenhum dos dois
  // tipos pode sobrar na minuta). 【PENDÊNCIA: ...】 vira comentário de revisão
  // no Doc; 【CERTIDÃO: ...】 vira o dado que alimenta o alerta de validade no
  // painel (ver REGRA ABSOLUTA — VALIDADE DAS CERTIDÕES no SYSTEM_PROMPT).
  var minuta = "";
  var pos = 0;
  while (true) {
    var s = texto.indexOf(ABRE, pos);
    if (s === -1) { minuta += texto.slice(pos); break; }
    var e = texto.indexOf(FECHA, s);
    if (e === -1) { minuta += texto.slice(pos); break; }
    minuta += texto.slice(pos, s);
    var conteudo = texto.slice(s + ABRE.length, e).trim();
    if (conteudo.indexOf("PENDÊNCIA:") === 0) {
      comentarios.push("Pendencia " + num + ": " + conteudo.slice("PENDÊNCIA:".length).trim());
      num++;
    } else if (conteudo.indexOf("CERTIDÃO:") === 0) {
      var certidao = parsearMarcadorCertidao(conteudo.slice("CERTIDÃO:".length).trim());
      if (certidao) certidoes.push(certidao);
    }
    pos = e + FECHA.length;
  }

  // Corta apenas se uma LINHA INTEIRA for um título de seção proibido (ex: "## ANÁLISE
  // DOCUMENTAL"), nunca quando a palavra aparece dentro de uma frase normal (ex: cláusulas
  // bancárias que mencionam "análise de crédito" não devem disparar o corte).
  var proibidos = ["analise documental", "apontamentos tecnicos", "pendencias documentais"];
  var linhas = minuta.split("\n");
  var idxCorte = -1;
  var posAtual = 0;
  for (var li = 0; li < linhas.length; li++) {
    var linhaLimpa = linhas[li]
      .replace(/^#{1,6}\s*/, "")
      .replace(/\*\*/g, "")
      .replace(/[:\-—]+$/, "")
      .trim()
      .toLowerCase()
      .normalize("NFD").replace(/[̀-ͯ]/g, "");
    if (proibidos.indexOf(linhaLimpa) !== -1) { idxCorte = posAtual; break; }
    posAtual += linhas[li].length + 1;
  }
  if (idxCorte !== -1) minuta = minuta.slice(0, idxCorte);

  minuta = minuta.replace(/\n\n\n+/g, "\n\n").trim();
  return { minuta: minuta, comentarios: comentarios, certidoes: certidoes };
}

function chamarClaudeRaw(mensagem, ano) {
  var apiKey = PropertiesService.getScriptProperties().getProperty("ANTHROPIC_API_KEY");
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY não configurada. Vá em Projeto > Propriedades do script e adicione a chave.");

  // 8000 fazia qualquer minuta um pouco mais longa parar no meio e precisar
  // de outro pedaço — e cada pedaço custa uma volta inteira pelo Firebase e
  // pelo gatilho (ver agendarContinuacaoMinuta/continuarGeracaoMinuta), não
  // só o tempo da IA escrevendo. 16000 é o mesmo teto que api/aliquota-
  // municipal.js já usa com este mesmo modelo, sem cabeçalho especial: menos
  // pedaços, mesmo texto, mesma IA — só menos idas e vindas.
  var payload = {
    max_tokens: 16000,
    system: montarSystemPrompt(ano || new Date().getFullYear()),
    messages: [{ role: "user", content: mensagem }]
  };

  var data = chamarAnthropicCartorio(payload);
  if (data.recusa || !data.texto) throw new Error("A IA não concluiu a leitura.");
  if (data.error) throw new Error("Erro Anthropic API: " + (data.error.message || JSON.stringify(data.error)));
  return { texto: data.texto, pararPorTamanho: data.truncou };
}

function chamarClaude(mensagem) {
  return chamarClaudeRaw(mensagem).texto;
}

// "CONCLUIDO." (com ponto), "concluído" ou qualquer variação com espaço/
// pontuação sobrando na resposta da IA entrava LITERALMENTE no fim da
// escritura, porque a comparação exigia igualdade exata com "CONCLUIDO".
function respostaIndicaConclusao(texto) {
  var limpa = String(texto || "").trim().toUpperCase()
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[.!\s]+$/, "");
  return limpa === "CONCLUIDO";
}

// Cola dois pedaços da mesma minuta (rodadas diferentes de geração). Sem
// verificar a borda, um pedaço terminando sem espaço e o próximo começando
// sem espaço grudavam as duas frases numa palavra só.
function unirTextoMinuta(a, b) {
  if (!a) return b || "";
  if (!b) return a;
  var precisaEspaco = !/\s/.test(a.slice(-1)) && !/\s/.test(b.slice(0, 1));
  return a + (precisaEspaco ? " " : "") + b;
}

// A geração para no limite de rodadas (MAX_PEDACOS) sem ter certeza de que
// terminou de verdade quando a última rodada ainda sinalizava que precisava
// continuar — isso é truncamento, não sucesso silencioso.
function precisouTruncarGeracao(rodadas, maxPedacos, aindaPrecisaContinuar) {
  return rodadas >= maxPedacos && !!aindaPrecisaContinuar;
}

// A minuta é gerada em pedaços (até 6 rodadas de IA), mas cada rodada agora
// roda numa EXECUÇÃO PRÓPRIA do Apps Script, não dentro de um loop na mesma
// chamada. Motivo: o Apps Script tem um teto de 6 minutos por execução, e um
// caso grande (documentos longos, minuta extensa) pode precisar de mais
// tempo que isso somando as rodadas — foi o que travou a minuta da RL Fátima
// em 09/09/2026, com "Tempo esgotado aguardando geração da minuta".
//
// UrlFetchApp não serve para disparar a próxima rodada sem esperar: ele é
// SEMPRE síncrono no Apps Script (ao contrário do https do Node, usado em
// iniciar-minuta.js, que pode resolver assim que os dados saem, sem esperar
// a resposta) — chamar a rodada seguinte por HTTP manteria a chamada de fora
// travada até a de dentro terminar, e o relógio da rodada 1 continuaria
// correndo enquanto espera. O jeito certo de "terminar aqui e continuar
// depois, sem ninguém esperando" é um gatilho de tempo (ScriptApp): agenda
// uma função pra rodar daqui a pouco, como uma execução nova e independente,
// com seu próprio teto de 6 minutos, e a chamada atual pode terminar.
//
// Gatilho de tempo não aceita parâmetro nenhum — só chama a função pelo
// nome. O estado da geração (o que já foi escrito, quantas rodadas, etc.)
// PRECISA ir pro Firebase, não pras Propriedades do script: uma minuta em
// andamento facilmente passa dos ~9KB por valor que o PropertiesService
// aceita (é o texto de uma escritura inteira, às vezes de dezenas de
// páginas). As Propriedades guardam só uma migalha — o jobId, indexado pelo
// id único do gatilho (event.triggerUid) — o suficiente pra saber qual
// registro buscar no Firebase, mesmo com duas minutas sendo geradas ao
// mesmo tempo.
var GERACAO_MAX_PEDACOS = 6;

// Rede de segurança contra o teto de 20 gatilhos do projeto: apaga qualquer
// gatilho de "continuarGeracaoMinuta" cuja propriedade "cont_<uid>" já não
// existe mais — ou seja, um gatilho que já disparou e devia ter sumido
// sozinho (ver apagarGatilhoAtual), mas ficou preso por alguma falha do
// próprio Apps Script. Roda antes de CRIAR um gatilho novo, nunca depois:
// assim, mesmo se apagarGatilhoAtual falhar uma vez, o lixo não se acumula
// pra sempre — a próxima geração limpa o que sobrou.
function limparGatilhosOrfaosDeMinuta() {
  try {
    var props = PropertiesService.getScriptProperties().getProperties();
    var gatilhos = ScriptApp.getProjectTriggers();
    gatilhos.forEach(function(g) {
      if (g.getHandlerFunction() !== "continuarGeracaoMinuta") return;
      if (!props["cont_" + g.getUniqueId()]) ScriptApp.deleteTrigger(g);
    });
  } catch (e) {}
}

function agendarContinuacaoMinuta(jobId, estado) {
  limparGatilhosOrfaosDeMinuta();
  firebaseFetchOperacional("/geracao-estado/" + jobId, {
    method: "put",
    contentType: "application/json",
    payload: JSON.stringify(estado),
    muteHttpExceptions: true
  });
  var trigger = ScriptApp.newTrigger("continuarGeracaoMinuta").timeBased().after(2000).create();
  PropertiesService.getScriptProperties().setProperty("cont_" + trigger.getUniqueId(), jobId);
}

// Apaga o próprio gatilho que acabou de disparar esta execução. O Apps
// Script promete apagar gatilhos de uma vez só (.after()) sozinho depois de
// disparar, mas isso pode atrasar ou falhar silenciosamente — e o projeto
// tem um teto de 20 gatilhos no total. Cada minuta de várias rodadas cria um
// gatilho por rodada; sem esta limpeza explícita, um dia de testes intensos
// esgota o teto e a mensagem vira "This script has too many triggers.",
// travando toda geração nova até alguém limpar a lista à mão.
function apagarGatilhoAtual(triggerUid) {
  if (!triggerUid) return;
  try {
    var gatilhos = ScriptApp.getProjectTriggers();
    for (var i = 0; i < gatilhos.length; i++) {
      if (gatilhos[i].getUniqueId() === triggerUid) {
        ScriptApp.deleteTrigger(gatilhos[i]);
        break;
      }
    }
  } catch (e) {}
}

// Chamada pelo gatilho de tempo. Lê o jobId pelo triggerUid do evento (não
// por parâmetro — gatilho de tempo não aceita nenhum), busca o estado de
// verdade no Firebase e limpa três rastros: o próprio gatilho (ver
// apagarGatilhoAtual acima), a propriedade (pequena) e o registro no
// Firebase (que pode ser grande) — um gatilho só serve pra uma rodada, nunca
// é reaproveitado, e um estado velho parado no Firebase não serve pra nada.
function continuarGeracaoMinuta(e) {
  apagarGatilhoAtual(e && e.triggerUid);
  var props = PropertiesService.getScriptProperties();
  var chave = "cont_" + (e && e.triggerUid);
  var jobId = props.getProperty(chave);
  if (!jobId) return; // gatilho órfão (propriedade já consumida, ou evento sem triggerUid) — nada a fazer
  props.deleteProperty(chave);
  var caminho = "/geracao-estado/" + jobId;
  var response = firebaseFetchOperacional(caminho, { muteHttpExceptions: true });
  var estado = JSON.parse(response.getContentText());
  firebaseFetchOperacional(caminho, { method: "delete", muteHttpExceptions: true });
  if (!estado) return; // estado sumiu (não devia acontecer) — sem ele não tem como continuar
  processarRodadaMinuta(jobId, estado);
}

// Uma única rodada: monta a mensagem (com o trecho já escrito, se for
// continuação), chama a IA uma vez, e decide entre agendar a próxima rodada
// ou finalizar. Nunca faz duas chamadas à IA na mesma execução — é isso que
// mantém cada execução bem abaixo do teto de 6 minutos, mesmo num caso que
// precise das 6 rodadas inteiras.
function processarRodadaMinuta(jobId, estado) {
  try {
    var mensagem = estado.mensagemBase;
    if (estado.rodadas > 0) {
      var trechoFinal = estado.textoAcumulado.slice(-1500);
      mensagem = estado.mensagemBase +
        "\n\n---\nATENÇÃO: você já escreveu o trecho abaixo desta MESMA minuta (isto é uma continuação, não um novo pedido). " +
        "NÃO repita esse trecho — continue EXATAMENTE de onde ele parou, mantendo a mesma formatação, numeração de cláusulas e estilo. " +
        "Antes de considerar concluído, confira se já cobriu TODAS as cláusulas/seções equivalentes às do modelo de referência (mesma numeração e escopo). " +
        "Se esse trecho já contiver o encerramento completo da minuta (assinaturas) E cobrir todo o conteúdo equivalente ao modelo, responda EXATAMENTE com a palavra CONCLUIDO, sem mais nada. " +
        "Caso contrário, continue escrevendo o restante.\n\n" +
        "TRECHO JÁ ESCRITO (final dele):\n..." + trechoFinal + "\n\nCONTINUE A PARTIR DAQUI (ou responda CONCLUIDO se já estiver completo):";
    }

    var res = chamarClaudeRaw(mensagem, estado.ano);
    estado.rodadas++;
    var precisaContinuar = false;
    if (respostaIndicaConclusao(res.texto)) {
      precisaContinuar = false;
    } else {
      estado.textoAcumulado = unirTextoMinuta(estado.textoAcumulado, res.texto);
      precisaContinuar = res.pararPorTamanho; // bateu no limite de tamanho, com certeza precisa continuar
      if (!precisaContinuar && estado.temModelo && estado.rodadas === 1) {
        precisaContinuar = true; // primeira rodada com modelo: sempre confirma cobertura antes de aceitar
      }
    }

    if (precisaContinuar && estado.rodadas < GERACAO_MAX_PEDACOS) {
      agendarContinuacaoMinuta(jobId, estado);
      return;
    }

    finalizarGeracaoMinuta(jobId, estado, precisouTruncarGeracao(estado.rodadas, GERACAO_MAX_PEDACOS, precisaContinuar));
  } catch (err) {
    if (jobId) salvarJobFirebase(jobId, { status: "done", ok: false, erro: err.message });
    if (estado.notificarWhatsApp) {
      enviarWhatsApp("⚠️ Não consegui gerar a minuta de " + (estado.nome || "caso") + " agora: " + err.message + ". Tente pedir de novo.");
    }
  }
}

// Depois da última rodada (concluiu, ou esgotou as 6): cria o documento,
// audita, avisa — mesma cauda que gerarECriarMinuta sempre teve, só que
// agora chamada de dentro de processarRodadaMinuta em vez de no fim de um
// loop na mesma execução.
function finalizarGeracaoMinuta(jobId, estado, truncada) {
  var parsed = parsearResposta(estado.textoAcumulado);
  var conferencia = conferirMinuta(parsed.minuta, estado.mod);

  var docResult = _criarMinutaDocInterno({
    nome: estado.nome,
    tipo: estado.tipo,
    minuta: parsed.minuta,
    comentarios: parsed.comentarios
  });

  // Nada aqui sai calado: minuta truncada na 6ª rodada, seção obrigatória de
  // encerramento faltando, abertura incompatível com a modalidade ou
  // documento que a IA não leu — tudo vira aviso, nunca um "✅ sucesso" liso.
  var avisos = conferencia.avisos.slice();
  if (estado.avisosDocumentos) avisos.push("Documento(s) que a IA pode não ter lido por completo: " + estado.avisosDocumentos);
  // Rede de segurança: o marcador 【CERTIDÃO: ...】 depende da IA lembrar de
  // emiti-lo (ver REGRA ABSOLUTA — VALIDADE DAS CERTIDÕES). Se ela não emitiu
  // nenhum, mas o nome de algum documento anexado tem cara de certidão, o
  // painel avisa mesmo assim — silêncio total é pior que um aviso genérico.
  if (parsed.certidoes.length === 0 && documentosParecemTerCertidao(estado.documentosTexto)) {
    avisos.push("A IA não identificou nenhuma certidão automaticamente neste caso, mas há documento(s) anexado(s) com nome de certidão — confira manualmente a validade de cada uma antes de lavrar.");
  }

  if(estado.casoId)firebaseGravar('patch','/casos/'+estado.casoId,{docUrl:docResult.url,driveUrl:docResult.folderUrl,auditoria:{status:'pendente',provedor:'openai',achados:[],atualizado:new Date().toISOString()}});
  if (jobId) {
    salvarJobFirebase(jobId, {
      status: "done",
      ok: true,
      truncada: truncada,
      avisos: avisos,
      docUrl: docResult.url,
      folderUrl: docResult.folderUrl,
      docNome: docResult.nome,
      conferenciaIA: "pendente",
      diagRodadas: estado.rodadas,
      diagTemModelo: estado.temModelo,
      diagBrancos: conferencia.brancos,
      certidoes: parsed.certidoes
    });
  }

  if (estado.casoId) {
    // Auditoria: uma chamada SEPARADA da que gerou a minuta, depois do
    // documento já pronto e do job já marcado como pronto acima — o painel
    // já liberou a tela nesse instante, então isto roda fora do caminho
    // crítico. Nunca reescreve a minuta, só confere e aponta.
    var achadosAuditoria = auditarMinuta(parsed.minuta, estado.documentosTexto);
    var patchCaso = { driveUrl: docResult.folderUrl, docUrl: docResult.url };
    patchCaso.auditoria = {status:achadosAuditoria!==null?"concluida":"pendente",provedor:"openai",achados:achadosAuditoria||[],atualizado:new Date().toISOString()};
    firebaseFetchOperacional("/casos/" + estado.casoId, {
      method: "patch",
      contentType: "application/json",
      payload: JSON.stringify(patchCaso),
      muteHttpExceptions: true
    });
  }
  if (estado.notificarWhatsApp) {
    if (truncada || avisos.length) {
      var motivos = truncada ? ["a geração pode ter parado antes do fim (limite de rodadas)"].concat(avisos) : avisos;
      enviarWhatsApp("⚠️ Minuta de " + (estado.nome || "caso") + " gerada, mas com ressalva — confira antes de usar: " + motivos.join(" | ") + ". " + docResult.url);
    } else {
      enviarWhatsApp("✅ Minuta de " + (estado.nome || "caso") + " pronta! " + docResult.url);
    }
  }
}

// Conferência da minuta gerada — uma segunda camada de detecção de corte,
// independente do stop_reason da API: sinaliza quando o texto saiu sem as
// seções obrigatórias de encerramento, com abertura incompatível com a
// modalidade do ato, ou com um marcador de pendência que ficou aberto (sinal
// de corte no meio de um 【PENDÊNCIA: ...】). Nunca reescreve a minuta — só
// relata, para a tela avisar em vez de anunciar sucesso calado.
function conferirMinuta(texto, modalidade) {
  var avisos = [];
  var t = String(texto || "");
  var mod = String(modalidade || "").toLowerCase();

  // Obrigatórias em TODO ato, sem exceção (ver NOTA SOBRE O ENCERRAMENTO no SYSTEM_PROMPT).
  if (t.indexOf("INDISPONIBILIDADE") === -1) avisos.push("Não encontrei a seção INDISPONIBILIDADE no encerramento — confira se a minuta saiu completa.");
  if (t.indexOf("ARQUIVAMENTO") === -1) avisos.push("Não encontrei a seção ARQUIVAMENTO no encerramento — confira se a minuta saiu completa.");
  // CERTIFICAÇÃO só existe no encerramento digital/híbrido (assinatura por certificado digital).
  if ((mod === "digital" || mod === "hibrida") && t.indexOf("CERTIFICAÇÃO") === -1) {
    avisos.push("Não encontrei a seção CERTIFICAÇÃO no encerramento (obrigatória em ato digital/híbrido) — confira se a minuta saiu completa.");
  }

  if (mod === "presencial" && t.indexOf("VIDEOCONFERÊNCIA") !== -1) {
    avisos.push("A abertura menciona VIDEOCONFERÊNCIA, mas o ato é PRESENCIAL — confira a abertura.");
  }
  if (mod === "digital" && t.indexOf("VIDEOCONFERÊNCIA") === -1) {
    avisos.push("A abertura não menciona VIDEOCONFERÊNCIA, mas o ato é DIGITAL — confira a abertura.");
  }
  if (mod === "hibrida" && (t.indexOf("VIDEOCONFERÊNCIA") === -1 || t.indexOf("PRESENCIALMENTE") === -1)) {
    avisos.push("A abertura não parece cobrir os dois comparecimentos (videoconferência e presencial) do ato HÍBRIDO — confira a abertura.");
  }

  var abre = (t.match(/【/g) || []).length;
  var fecha = (t.match(/】/g) || []).length;
  if (abre !== fecha) avisos.push("Ficou um marcador 【 de pendência sem fechar no texto — sinal de corte no meio da geração.");

  var brancos = (t.match(/______/g) || []).length;

  return { avisos: avisos, brancos: brancos };
}

// ── Auditoria (Etapa 2) ──────────────────────────────────────────────────
// Uma segunda chamada à IA, separada da que gerou a minuta, que só CONFERE —
// nunca reescreve. Roda depois da minuta pronta (ver gerarECriarMinuta).
const AUDITORIA_SYSTEM_PROMPT = `Você é o auditor de minutas do 20º Tabelião de Notas de São Paulo.

Você recebe uma minuta já pronta e os documentos/informações originais do caso. Sua ÚNICA tarefa é CONFERIR dados — nunca reescrever a minuta, nunca sugerir mudança de redação, nunca opinar sobre estilo ou cláusula.

Confira especificamente, comparando a minuta contra os documentos originais:
- Nome de cada parte
- CPF
- RG
- Número da matrícula do imóvel
- Área do imóvel
- Números por extenso × o algarismo entre parênteses que os acompanha (ex: "três (3)", "cem mil reais (R$ 100.000,00)") — o extenso e o número precisam dizer a mesma coisa

REGRAS:
- Aponte SÓ divergência real e concreta entre o que a minuta diz e o que os documentos originais dizem.
- Campo que a minuta deixou em branco (______) não é divergência — é ausência, e já está sinalizado na própria minuta. Não aponte.
- Dado que não aparece em nenhum documento original também não é divergência — não aponte.
- Ignore qualquer trecho sob um cabeçalho "=== MODELO DE MINUTA (REFERÊNCIA...)" — é só referência de estilo de outro caso, nunca dado deste caso. Os demais documentos (e a MINUTA ATUAL, quando houver) são a fonte da verdade deste caso.
- Cada achado é uma frase objetiva e curta dizendo o que diverge e de onde veio cada versão (ex: "CPF da Maria na minuta é 111.111.111-11, mas a certidão de casamento traz 111.111.111-12").
- Se não encontrar divergência nenhuma, devolva a lista vazia.

Responda SOMENTE com um JSON válido, sem markdown, sem texto antes ou depois, no formato exato:
{"achados":["texto do achado 1","texto do achado 2"]}

Se não houver divergência nenhuma, responda exatamente {"achados":[]}.`;

function extrairJsonAuditoria(texto) {
  var s = texto.indexOf("{");
  var e = texto.lastIndexOf("}");
  if (s === -1 || e === -1) throw new Error("Resposta da IA não veio em formato reconhecível.");
  return JSON.parse(texto.slice(s, e + 1));
}

// Devolve a lista de achados (pode ser vazia — "conferi e está tudo certo"),
// ou `null` quando a própria auditoria não rodou (falha de rede, JSON
// inválido, chave ausente). A distinção importa: null nunca vira pílula no
// painel, porque "não sei" não pode ter a mesma cara de "conferi e não achei
// nada". Nunca lança erro — uma auditoria que falha não pode derrubar uma
// minuta que já foi gerada com sucesso.
function auditarMinuta(minutaTexto, documentosTexto) {
  try {
    var apiKey = PropertiesService.getScriptProperties().getProperty("OPENAI_API_KEY");
    if (!apiKey) return null;
    var doc = String(documentosTexto || "");
    var mensagem = "MINUTA PRONTA (a auditar):\n" + minutaTexto +
      "\n\n---\n\nDOCUMENTOS E INFORMAÇÕES ORIGINAIS DO CASO (fonte da verdade):\n" + doc;

    var payload = {
      max_tokens: 2000,
      system: AUDITORIA_SYSTEM_PROMPT,
      messages: [{ role: "user", content: mensagem }]
    };
    var data = chamarOpenAI(payload);
    if (data.recusa || !data.texto || data.truncou) return null;
    if (data.error) return null;
    var texto = data.texto || "";
    var parsed = extrairJsonAuditoria(texto);
    return (Array.isArray(parsed.achados) ? parsed.achados : [])
      .map(function (a) { return String(a || "").trim(); })
      .filter(Boolean);
  } catch (e) {
    return null;
  }
}

// ── Extração de texto de arquivo grande (job assíncrono) ───────────────────
// O painel manda PDF/imagem grande — ou com muitas páginas — direto pra cá,
// não pela Vercel: a Vercel tem um teto fixo de 60s por chamada (plano
// Hobby) e ~4,5MB no corpo da requisição, e um documento de muitas páginas
// passa dos dois (foi o que aconteceu em produção em 08/09/2026 com a "3ª
// Alteração Contratual" e outros anexos — HTTP 504, servidor "recusando"
// arquivos que já cabiam no limite de tamanho). O Apps Script roda até 6
// minutos por chamada e aceita corpos bem maiores, então lê do mesmo jeito
// (mesmo prompt, mesmas passadas de continuação de api/extrair-texto-
// arquivo.js) sem esbarrar em nenhum dos dois tetos. Devolve pelo Firebase
// (job), nunca pela resposta HTTP — o painel não fica esperando a chamada
// terminar, o mesmo padrão de gerarECriarMinuta acima.
var EXTRACAO_ARQUIVO_MAX_TOKENS = 8000;
var EXTRACAO_ARQUIVO_MAX_PASSADAS = 4;

function chamarClaudeArquivoRaw(content) {
  var apiKey = PropertiesService.getScriptProperties().getProperty("ANTHROPIC_API_KEY");
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY não configurada.");
  var payload = {
    max_tokens: EXTRACAO_ARQUIVO_MAX_TOKENS,
    messages: [{ role: "user", content: content }]
  };
  var data = chamarAnthropicCartorio(payload);
  if (data.recusa || !data.texto) throw new Error("A IA não concluiu a leitura.");
  if (data.error) throw new Error("Erro Anthropic API: " + (data.error.message || JSON.stringify(data.error)));
  return {
    texto: data.texto || null,
    truncou: data.truncou
  };
}

function instrucaoContinuarExtracaoArquivo(trechoFinal) {
  return "Você já extraiu/transcreveu o trecho abaixo a partir deste MESMO documento (é a mesma extração continuando — não é um novo pedido, e não repita os campos TIPO_DOCUMENTO/NOME_PESSOA já identificados no início, se houver). NÃO repita esse trecho — continue EXATAMENTE de onde ele parou, sem reintroduções.\n\nTRECHO JÁ ESCRITO (final dele):\n..." + trechoFinal + "\n\nCONTINUE A PARTIR DAQUI:";
}

function unirTextoExtracaoArquivo(a, b) {
  if (!a) return b || "";
  if (!b) return a;
  var precisaEspaco = !/\s/.test(a.slice(-1)) && !/\s/.test(b.slice(0, 1));
  return a + (precisaEspaco ? " " : "") + b;
}

// Mesma ideia de extrairComContinuacao em api/extrair-texto-arquivo.js:
// chama de novo enquanto bater no teto de tokens, até completar ou esgotar
// EXTRACAO_ARQUIVO_MAX_PASSADAS (nesse caso raro, truncou continua true).
function extrairArquivoComContinuacao(montarConteudo) {
  var texto = "";
  var truncou = false;
  for (var i = 0; i < EXTRACAO_ARQUIVO_MAX_PASSADAS; i++) {
    var r = chamarClaudeArquivoRaw(montarConteudo(i, texto));
    if (!r.texto) break;
    texto = unirTextoExtracaoArquivo(texto, r.texto);
    truncou = r.truncou;
    if (!truncou) break;
  }
  return { texto: texto || null, truncou: truncou };
}

// Leitura de um documento pela IA (PDF ou imagem em base64). Devolve
// {texto, truncou}. Usada pelo anexo do painel e pelo envio do cliente.
function lerDocumentoComIA(base64, mimetype, preservarIntegral, instrucaoPropria) {
    var blocoArquivo = mimetype === "application/pdf"
      ? { type: "document", source: { type: "base64", media_type: mimetype, data: base64 } }
      : { type: "image", source: { type: "base64", media_type: mimetype, data: base64 } };
    var instrucaoInicial = instrucaoPropria ? instrucaoPropria : preservarIntegral
      ? "Este documento é uma escritura ou ato notarial já pronto. Transcreva o texto completo do documento, na íntegra, sem resumir, sem comentar e sem omitir nenhuma parte. Apenas o texto puro da minuta."
      : "Na primeira linha da resposta, identifique em poucas palavras o TIPO deste documento (ex: RG, CNH, Certidão de Nascimento, Certidão de Casamento, Certidão de Óbito, Matrícula do Imóvel, IPTU, Comprovante de Residência, Procuração, Contrato Social, Extrato Bancário, Guia de ITBI, Guia de ITCMD, etc.), no formato exato: \"TIPO_DOCUMENTO: <tipo>\". Depois, numa nova linha, extraia com fidelidade total as informações jurídicas relevantes deste documento: partes (nome, CPF, RG, estado civil, endereço), dados do imóvel (matrícula, endereço, área), valores, datas e qualquer dado importante para elaboração de minuta notarial. NÚMEROS DE DOCUMENTO (RG, CPF, CNH, matrícula, registro): copie dígito por dígito, exatamente como estão impressos, sem corrigir, completar ou reordenar. Dígitos parecidos (0/6/8, 1/7, 3/8, 5/6) devem ser conferidos duas vezes olhando o desenho de cada um; releia o número inteiro antes de responder. Se algum dígito não estiver nítido, escreva '?' no lugar dele em vez de adivinhar. Na CNH, o número do RG aparece no campo de identidade/órgão emissor: copie-o com o mesmo cuidado. Não omita nenhum dado relevante — mas não transcreva o documento inteiro: cláusula, preâmbulo ou trecho que não carregue um fato novo, não precisa aparecer. O objetivo é o fato, não o texto do documento.";

    var resultado = extrairArquivoComContinuacao(function (pass, textoAteAqui) {
      return [
        blocoArquivo,
        { type: "text", text: pass === 0 ? instrucaoInicial : instrucaoContinuarExtracaoArquivo(textoAteAqui.slice(-1500)) }
      ];
    });
  return resultado;
}

function extrairTextoArquivoJob(dados) {
  var jobId = dados.jobId;
  try {
    var base64 = dados.base64 || "";
    var mimetype = dados.mimetype || "application/pdf";
    var preservarIntegral = !!dados.preservarIntegral;
    if (!base64) throw new Error("Arquivo vazio");

    var resultado = lerDocumentoComIA(base64, mimetype, preservarIntegral);

    if (jobId) {
      salvarJobFirebase(jobId, { status: "done", ok: true, texto: resultado.texto || "", truncou: resultado.truncou });
    }
    return resp({ ok: true });
  } catch (err) {
    if (jobId) {
      salvarJobFirebase(jobId, { status: "done", ok: false, erro: err.message });
    }
    return resp({ ok: false, erro: err.message });
  }
}

function salvarJobFirebase(jobId, resultado) {
  firebaseFetchOperacional(
    "/jobs/" + jobId,
    {
      method: "put",
      contentType: "application/json",
      payload: JSON.stringify(resultado),
      muteHttpExceptions: true
    }
  );
}

// ── Ações do doPost ────────────────────────────────────────────────────────

function doPost(e) {
  try {
    var dados = JSON.parse(e.postData.contents);
    var acao = dados.acao || "criar-pasta";
    if (!autorizarDriveOperacional(acao, dados)) return resp({ ok: false, erro: "Não autorizado." });
    if (acao === "criar-pasta") return criarPasta(dados);
    if (acao === "excluir-pasta") return excluirPasta(dados);
    if (acao === "salvar-arquivo") return salvarArquivo(dados);
    if (acao === "cliente-arquivo") return clienteArquivo(dados);
    if (acao === "cliente-dados") return clienteDados(dados);
    if (acao === "cliente-ler") return clienteLer(dados);
    if (acao === "cliente-reler") return clienteReler(dados);
    if (acao === "pagamento-arquivo") return pagamentoArquivo(dados);
    if (acao === "pagamento-concluir") return pagamentoConcluir(dados);
    if (acao === "pagamento-ver") return pagamentoVer(dados);
    if (acao === "pagamento-ler") return pagamentoLer(dados);
    if (acao === "pagamento-remover") return pagamentoRemover(dados);
    if (acao === "orcamento-aprovar") return orcamentoAprovar(dados);
    if (acao === "painel-arquivo") return painelArquivo(dados);
    if (acao === "entrada-receber") return entradaReceber(dados);
    if (acao === "entrada-atribuir") return entradaAtribuir(dados);
    if (acao === "entrada-descartar") return entradaDescartar(dados);
    if (acao === "painel-renomear") return painelRenomear(dados);
    if (acao === "cliente-remover") return clienteRemover(dados);
    if (acao === "cliente-excluir") return clienteExcluir(dados);
    if (acao === "criar-minuta-doc") return criarMinutaDoc(dados);
    if (acao === "gerar-e-criar-minuta") return gerarECriarMinuta(dados);
    if (acao === "extrair-texto-arquivo") return extrairTextoArquivoJob(dados);
    if (acao === "marcar-modelo") return marcarModelo(dados);
    if (acao === "sincronizar-evento-calendar") return sincronizarEventoCalendar(dados);
    if (acao === "excluir-evento-calendar") return excluirEventoCalendar(dados);
    return resp({ ok: false, erro: "Ação desconhecida" });
  } catch(err) {
    return resp({ ok: false, erro: err.message });
  }
}

// ── Calendar (compromisso "agendado" de cada caso) ─────────────────────────
// Usa o calendário principal da mesma conta Google que roda este Apps Script
// (a mesma do Drive). Cria o evento na primeira sincronização e, nas próximas,
// atualiza o mesmo evento (dados.eventId) em vez de duplicar.

function sincronizarEventoCalendar(dados) {
  try {
    var cal = CalendarApp.getDefaultCalendar();
    var inicio = new Date(dados.dataHora);
    var fim = new Date(inicio.getTime() + 60 * 60 * 1000); // duração padrão: 1h
    var titulo = (dados.nome || "Caso") + (dados.tipo ? " — " + dados.tipo : "");
    var descricao = dados.descricao || "";

    var evento = null;
    if (dados.eventId) {
      try { evento = cal.getEventById(dados.eventId); } catch (e) { evento = null; }
    }

    if (evento) {
      evento.setTitle(titulo);
      evento.setTime(inicio, fim);
      evento.setDescription(descricao);
    } else {
      evento = cal.createEvent(titulo, inicio, fim, { description: descricao });
    }

    return resp({ ok: true, eventId: evento.getId() });
  } catch (err) {
    return resp({ ok: false, erro: err.message });
  }
}

function excluirEventoCalendar(dados) {
  try {
    if (dados.eventId) {
      var cal = CalendarApp.getDefaultCalendar();
      var evento = cal.getEventById(dados.eventId);
      if (evento) evento.deleteEvent();
    }
    return resp({ ok: true });
  } catch (err) {
    return resp({ ok: false, erro: err.message });
  }
}

function gerarECriarMinuta(dados) {
  var jobId = dados.jobId;

  try {
    var instrucoes = instrucoesPorTipo(dados.tipo);
    // A modalidade decide a abertura e o encerramento inteiros da escritura
    // (videoconferência × presencial). Não é assumida: um caso sem modalidade
    // definida falha aqui, com erro claro, em vez de sair como "digital"
    // calado numa escritura presencial.
    var MODALIDADES_VALIDAS = { digital: true, hibrida: true, presencial: true };
    var mod = String(dados.modalidade || "").toLowerCase();
    if (!MODALIDADES_VALIDAS[mod]) {
      throw new Error("Modalidade do ato não informada — escolha Digital, Híbrida ou Presencial antes de gerar a minuta.");
    }
    var ano = new Date().getFullYear();
    var documentosTexto = dados.documentos || "Nenhum documento fornecido ainda.";

    // Reeditar sem anexo manual da minuta pronta: busca sozinho o texto ATUAL
    // do Doc já gerado para este caso (dados.minutaAtualUrl, ver gerarReeditar
    // no index.html) — inclusive edições feitas à mão nele depois da geração,
    // porque lê pelo DocumentApp, não por um texto salvo de quando gerou.
    // Anexo manual sempre vence: só entra aqui quando o texto que já veio do
    // painel ainda não carrega uma MINUTA ATUAL nenhuma.
    if (dados.minutaAtualUrl && documentosTexto.indexOf("MINUTA ATUAL") === -1) {
      try {
        var minutaAtualId = extrairIdDocumento(dados.minutaAtualUrl);
        var minutaAtualTexto = minutaAtualId ? DocumentApp.openById(minutaAtualId).getBody().getText().trim() : "";
        if (minutaAtualTexto) {
          documentosTexto = "=== MINUTA ATUAL (documento já pronto — deve ser seguido INTEGRALMENTE, sem faltar nenhuma palavra) ===\n" + minutaAtualTexto + "\n\n" + documentosTexto;
        }
      } catch (e) {
        // Doc pode ter sido movido/excluído do Drive — segue sem a MINUTA
        // ATUAL em vez de travar a geração; fica como gerar do zero, que era
        // o comportamento de antes desta busca automática existir.
      }
    }

    // Limite de segurança generoso: a causa real da demora era o envio cortado
    // pela metade (já corrigido no iniciar-minuta.js), não o tamanho do texto —
    // a IA lê o texto de entrada rápido; quem demora é a geração da resposta,
    // que já tem limite (max_tokens). Este limite aqui só evita casos extremos.

    // Se a equipe não enviou um modelo explícito ("MODELO" no WhatsApp) nem uma
    // MINUTA ATUAL a seguir à risca, busca automaticamente o último modelo
    // aprendido para esse tipo de ato. Com MINUTA ATUAL presente, NÃO soma modelo
    // de estilo — misturaria a regra de "não copiar dados" com a de "seguir à risca".
    if (documentosTexto.indexOf("MODELO DE MINUTA (REFERÊNCIA") === -1 && documentosTexto.indexOf("MINUTA ATUAL") === -1) {
      var modeloAprendido = buscarModeloAprendido(dados.tipo);
      if (modeloAprendido) {
        documentosTexto += "\n\n=== MODELO DE MINUTA (REFERÊNCIA APRENDIDA AUTOMATICAMENTE) — " + (dados.tipo || "") + " ===\n" + modeloAprendido.texto;
      }
    }

    // Tipo de ato estruturado (Etapa 3): zero ou mais atos secundários lavrados
    // na MESMA escritura do tipo principal — ver lib/tipos-de-ato.js. Substitui
    // o antigo "tipo composto" em texto livre ("Escritura + Confissão de
    // Dívida"), que só casava com metade das listas de checklist/abreviação.
    var atosSecundarios = Array.isArray(dados.atosSecundarios) ? dados.atosSecundarios.filter(Boolean) : [];

    var mensagemBase = "CASO: " + (dados.nome || "Não informado") + "\n" +
      "TIPO DE ATO: " + (dados.tipo || "Não informado") + "\n" +
      (atosSecundarios.length ? "ATOS SECUNDÁRIOS LAVRADOS NA MESMA ESCRITURA: " + atosSecundarios.join(", ") + "\n" : "") +
      "MODALIDADE: " + mod.toUpperCase() + "\n" +
      (instrucoes ? instrucoes + "\n" : "") +
      "OBSERVAÇÕES DO CASO: " + (dados.obs || "Nenhuma") + "\n" +
      (dados.instrucao ? "\nINSTRUÇÃO DE ATUALIZAÇÃO DA MINUTA: " + dados.instrucao + "\n" : "") +
      "\nDOCUMENTOS E INFORMAÇÕES FORNECIDAS:\n" +
      documentosTexto +
      (documentosTexto.indexOf("MINUTA ATUAL") !== -1
        ? "\n\nPor favor, ATUALIZE a MINUTA ATUAL acima conforme a INSTRUÇÃO DE ATUALIZAÇÃO DA MINUTA, reproduzindo-a por inteiro e ajustando concordância onde a mudança pedida exigir, conforme as instruções do sistema."
        : "\n\nPor favor, gere a minuta completa conforme as informações disponíveis, usando a abertura e o encerramento correspondentes à modalidade " + mod.toUpperCase() + " conforme as instruções do sistema.");

    // Quando há um modelo de referência (manual ou aprendido automaticamente) OU
    // uma MINUTA ATUAL sendo seguida à risca, a IA tende a "achar" que terminou
    // cedo demais (parar em ~1/3 do conteúdo) — ver temModelo em processarRodadaMinuta.
    var temModelo = mensagemBase.indexOf("MODELO DE MINUTA (REFERÊNCIA") !== -1 || mensagemBase.indexOf("MINUTA ATUAL") !== -1;

    // Curadoria (Etapa 2): NÃO aprende sozinho mais. Toda minuta gerada virava
    // modelo antes — boa ou ruim — e é a explicação mais provável de "a minuta
    // não segue os modelos". Agora só entra quando ela mesma marca uma minuta
    // pronta como modelo (ação "marcar-modelo", ver marcarModelo acima).

    // A primeira rodada roda aqui mesmo, na mesma execução — é rápida (uma
    // chamada à IA) e mantém o comportamento de sempre para o caso comum (1-2
    // rodadas). Se precisar de mais, processarRodadaMinuta agenda a próxima
    // rodada por gatilho em vez de continuar aqui — ver o comentário grande
    // logo antes de agendarContinuacaoMinuta.
    processarRodadaMinuta(jobId, {
      ano: ano,
      mensagemBase: mensagemBase,
      temModelo: temModelo,
      mod: mod,
      documentosTexto: documentosTexto,
      textoAcumulado: "",
      rodadas: 0,
      nome: dados.nome,
      tipo: dados.tipo,
      casoId: dados.casoId,
      notificarWhatsApp: dados.notificarWhatsApp,
      avisosDocumentos: dados.avisosDocumentos
    });

    return resp({ ok: true, emAndamento: true });

  } catch(err) {
    if (jobId) {
      salvarJobFirebase(jobId, { status: "done", ok: false, erro: err.message });
    }
    if (dados.notificarWhatsApp) {
      enviarWhatsApp("⚠️ Não consegui gerar a minuta de " + (dados.nome || "caso") + " agora: " + err.message + ". Tente pedir de novo.");
    }
    return resp({ ok: false, erro: err.message });
  }
}

// ── Criar pasta ────────────────────────────────────────────────────────────

function criarPasta(dados) {
  var nomeCliente = (dados.nome || "Sem nome").toUpperCase();
  var pastaCliente = getPastaCliente(nomeCliente);
  return resp({ ok: true, url: pastaCliente.getUrl() });
}

// ── Excluir pasta ──────────────────────────────────────────────────────────
// Manda a pasta do caso para a LIXEIRA do Drive (setTrashed), não apaga de
// vez: a lixeira segura por 30 dias, então um clique errado continua sendo
// reversível pelo próprio Drive, sem precisar de backup nenhum aqui.
// Aceita o link (é o que o painel guarda em driveUrl) ou o id direto.
function excluirPasta(dados) {
  var id = extrairIdPasta(dados.folderId || dados.folderUrl || "");
  if (!id) return resp({ ok: false, erro: "Não reconheci o link da pasta." });
  var pasta = DriveApp.getFolderById(id);
  var nome = pasta.getName();
  pasta.setTrashed(true);
  return resp({ ok: true, nome: nome });
}

// Formatos que aparecem na prática: .../folders/ID, .../folders/ID?usp=...,
// ...open?id=ID, ou o id colado sozinho.
function extrairIdPasta(referencia) {
  var s = String(referencia || "").trim();
  if (!s) return "";
  var m = s.match(/\/folders\/([a-zA-Z0-9_-]+)/);
  if (m) return m[1];
  m = s.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (m) return m[1];
  if (/^[a-zA-Z0-9_-]{10,}$/.test(s)) return s;
  return "";
}

// ── Salvar arquivo ─────────────────────────────────────────────────────────

function salvarArquivo(dados) {
  var nomeCliente = (dados.nome || "Sem nome").toUpperCase();
  var nomeArquivo = dados.nomeArquivo || "documento";
  var base64 = dados.base64 || "";
  var mimetype = dados.mimetype || "application/octet-stream";

  var pastaCliente = getPastaCliente(nomeCliente);

  var blob = Utilities.newBlob(Utilities.base64Decode(base64), mimetype, nomeArquivo);
  var arquivo = pastaCliente.createFile(blob);

  return resp({ ok: true, url: arquivo.getUrl(), nome: nomeArquivo });
}

// ── Envio de documentos pelo cliente (enviar.html) ─────────────────────────
// O cliente abre o link que o painel gerou (/pedidos/{código} no Firebase),
// preenche o formulário e sobe os documentos. A página fala direto com este
// script, e o que decide a qual caso o arquivo pertence é o CÓDIGO DO LINK,
// lido aqui no banco — nunca um id que a página mande. Cada arquivo:
//   1. é salvo na pasta do caso no Drive, com nome padronizado;
//   2. é lido pela IA (é o texto que faz a minuta enxergar o documento);
//   3. vira um registro em casos/{id}/documentos, com origem "link do cliente".
// Quando o cliente termina, os dados que digitou viram mais um documento do
// caso (DADOS_INFORMADOS_PELO_CLIENTE), que a minuta lê como os outros.
var MIMES_CLIENTE = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "image/heic": "heic", "image/heif": "heif" };
var MIMES_LEITURA_IA = ["application/pdf", "image/jpeg", "image/png", "image/gif", "image/webp"];
var CLIENTE_MAX_BYTES = 10 * 1024 * 1024;
var CLIENTE_MAX_ARQUIVOS = 80;

// O login técnico é ativado pelas propriedades do script. A mesma decisão
// também protege a porta HTTP: um chamador público não pode usá-la para agir
// com as permissões da conta de serviço.
function firebaseConfigOperacional() {
  var props = PropertiesService.getScriptProperties();
  var apiKey = props.getProperty("CARTORIO_FIREBASE_API_KEY");
  var email = props.getProperty("CARTORIO_FIREBASE_EMAIL");
  var senha = props.getProperty("CARTORIO_FIREBASE_SENHA");
  if (!apiKey && !email && !senha) return null;
  var autorizados = String(props.getProperty("CARTORIO_PAINEL_UIDS") || "").split(",").map(function (v) { return v.trim(); }).filter(Boolean);
  var segredo = props.getProperty("CARTORIO_INTERNO_SEGREDO");
  if (!apiKey || !email || !senha || !segredo || autorizados.length !== 2 || autorizados[0] === autorizados[1] ||
      autorizados.some(function (uid) { return !/^[\w-]{8,128}$/.test(uid); })) {
    throw new Error("Configuração de acesso operacional incompleta.");
  }
  return { apiKey: apiKey, email: email, senha: senha, autorizados: autorizados, segredo: segredo };
}

function firebaseIdentidadeOperacional(cfg, acao, dados) {
  var resposta = UrlFetchApp.fetch("https://identitytoolkit.googleapis.com/v1/accounts:" + acao + "?key=" + encodeURIComponent(cfg.apiKey), {
    method: "post", contentType: "application/json", payload: JSON.stringify(dados), muteHttpExceptions: true, followRedirects: false
  });
  if (resposta.getResponseCode() !== 200) return null;
  return JSON.parse(resposta.getContentText());
}

function autorizarDriveOperacional(acao, dados) {
  var cfg = firebaseConfigOperacional();
  if (!cfg) return true;
  // As ações do cliente conferem no próprio handler o código privado do link.
  if (["cliente-arquivo", "cliente-dados", "cliente-ler", "cliente-remover", "pagamento-arquivo",
       "pagamento-concluir", "pagamento-remover", "orcamento-aprovar"].indexOf(acao) !== -1) return true;
  if (acao === "entrada-receber") return true; // entradaReceber confere seu segredo próprio
  if (segredoIgual(dados.cartorioInternoSegredo, cfg.segredo)) return true;
  var token = String(dados.cartorioIdToken || "");
  if (token.length > 8192 || !/^[A-Za-z0-9_.-]+$/.test(token)) return false;
  var d = firebaseIdentidadeOperacional(cfg, "lookup", { idToken: token });
  var conta = d && d.users && d.users[0];
  if (!conta || conta.disabled || cfg.autorizados.indexOf(conta.localId) === -1) return false;
  var opcoes = { muteHttpExceptions: true, followRedirects: false };
  var modo = UrlFetchApp.fetch(firebaseUrlOperacional("/painel-operacional/restrito", token), opcoes);
  var codigo = modo.getResponseCode();
  if (codigo === 401 || codigo === 403) return true; // regras anteriores à implantação
  if (codigo !== 200) return false;
  if (JSON.parse(modo.getContentText()) !== true) return true;
  var resposta = UrlFetchApp.fetch(firebaseUrlOperacional("/painel-operacional/equipe/" + conta.localId, token), opcoes);
  if (resposta.getResponseCode() !== 200) return false;
  var papel = JSON.parse(resposta.getContentText());
  return papel === "shirley" || papel === "grazi";
}

function firebaseTokenOperacional(cfg) {
  var cache = CacheService.getScriptCache();
  // A chave de cache muda junto com a conta ou a senha, inclusive numa rotação.
  var hash = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, [cfg.apiKey, cfg.email, cfg.senha].join("\n"));
  var chave = "cartorio-fb-" + Utilities.base64EncodeWebSafe(hash);
  var existente = cache.get(chave);
  if (existente) return existente;
  var d = firebaseIdentidadeOperacional(cfg, "signInWithPassword", { email: cfg.email, password: cfg.senha, returnSecureToken: true });
  var segundos = d ? Number(d.expiresIn) : 0;
  if (!d || !d.idToken || !Number.isFinite(segundos) || segundos <= 0) throw new Error("O Firebase não aceitou a conta técnica.");
  if (segundos > 90) cache.put(chave, d.idToken, Math.min(21000, segundos - 90));
  return d.idToken;
}

function firebaseUrlOperacional(caminho, token) {
  // A URL do Firebase permanece fixa e o token nunca é enviado ao Drive ou a outro host.
  return FIREBASE_URL + caminho + ".json" + (token ? "?auth=" + encodeURIComponent(token) : "");
}

function firebaseFetchOperacional(caminho, opcoes) {
  var cfg = firebaseConfigOperacional();
  var token = cfg ? firebaseTokenOperacional(cfg) : "";
  return UrlFetchApp.fetch(firebaseUrlOperacional(caminho, token), Object.assign({}, opcoes, { followRedirects: false }));
}

function firebaseLer(caminho) {
  var r = firebaseFetchOperacional(caminho, { muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) return undefined;
  return JSON.parse(r.getContentText());
}
// Várias leituras numa viagem só (uma por vez, cada uma somava quase um segundo).
function firebaseLerVarios(caminhos) {
  var cfg = firebaseConfigOperacional();
  var token = cfg ? firebaseTokenOperacional(cfg) : "";
  var reqs = caminhos.map(function (c) { return { url: firebaseUrlOperacional(c, token), muteHttpExceptions: true, followRedirects: false }; });
  return UrlFetchApp.fetchAll(reqs).map(function (r) { return r.getResponseCode() === 200 ? JSON.parse(r.getContentText()) : undefined; });
}
function firebaseGravar(metodo, caminho, obj) {
  return firebaseFetchOperacional(caminho, {
    method: metodo, contentType: "application/json", payload: JSON.stringify(obj), muteHttpExceptions: true
  });
}

// Só nome de arquivo seguro: sem acento, sem barra, sem nada que o Drive ou o
// Firebase estranhem. Vem de gente de fora, então nada passa sem lavar.
function nomeSeguroCliente(texto, max) {
  return String(texto == null ? "" : texto).replace(/\((a|o)\)/gi, "").normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9_-]+/g, "_").replace(/_+/g, "_").replace(/^_|_$/g, "").slice(0, max || 40);
}
function textoCliente(v, max) {
  return String(v == null ? "" : v).replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max || 500);
}

// Devolve {pedido, caso, casoId} ou null. Código errado, vencido ou de caso que
// não existe mais: tudo a mesma resposta, sem dizer qual dos três.
function pedidoDoCliente(token, aceitaConcluido) {
  token = String(token || "");
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return null;
  var pedido = firebaseLer("/pedidos/" + token);
  if (!pedido || !pedido.casoId || !/^[A-Za-z0-9_-]{6,40}$/.test(String(pedido.casoId))) return null;
  if (pedido.expiraEm && Date.now() > pedido.expiraEm) return null;
  if (pedido.concluidoEm && !aceitaConcluido) return null; // já enviado: o link fecha, para não confundir o card com um segundo preenchimento
  // Só o que o envio usa (nome e pasta): ler o caso inteiro trazia todos os documentos com o texto lido pela
  // IA a cada arquivo enviado — era a maior fatia da demora.
  var nome = firebaseLer("/casos/" + pedido.casoId + "/nome");
  if (nome === undefined || nome === null) return null;
  var caso = { nome: nome, driveUrl: firebaseLer("/casos/" + pedido.casoId + "/driveUrl") || "" };
  return { pedido: pedido, caso: caso, casoId: pedido.casoId, token: token };
}

// A pasta do caso: a que está ligada no card; sem ela, a do nome do cliente
// (a mesma que o painel cria pelo botão "Criar pasta no Drive").
function pastaDoCaso(caso, casoId) {
  var id = extrairIdPasta(caso.driveUrl || "");
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) { /* link velho: cai na pasta do nome */ } }
  var pasta = getPastaCliente(String(caso.nome || "Sem nome").toUpperCase());
  try { firebaseGravar("patch", "/casos/" + casoId, { driveUrl: pasta.getUrl() }); } catch (e) { /* o card só não mostra o link */ }
  return pasta;
}

// Selo de cada arquivo que o cliente enviou: HMAC do (registro + id do arquivo) com um segredo
// que só existe aqui. O banco é aberto, então qualquer um poderia forjar um registro "do cliente"
// apontando para outro arquivo do Drive; sem o selo, excluir o registro nunca toca no Drive.
function segredoCliente() {
  var props = PropertiesService.getScriptProperties();
  var s = props.getProperty("CLIENTE_SEGREDO");
  if (!s) { s = Utilities.getUuid() + Utilities.getUuid(); props.setProperty("CLIENTE_SEGREDO", s); }
  return s;
}
function seloDoArquivo(docKey, idArquivo) {
  var bytes = Utilities.computeHmacSha256Signature(docKey + "|" + idArquivo, segredoCliente());
  return bytes.map(function (b) { return ("0" + (b & 0xff).toString(16)).slice(-2); }).join("");
}
function extrairIdArquivo(url) {
  var s = String(url || "");
  var m = s.match(/\/d\/([a-zA-Z0-9_-]{10,})/) || s.match(/[?&]id=([a-zA-Z0-9_-]{10,})/);
  return m ? m[1] : "";
}

// ── Arquivos arrastados para o card (o que o cliente mandou pelo WhatsApp) ──────────────────────────────
// O painel manda o arquivo; aqui ele vai para a pasta do caso (criada se ainda não existe), a IA lê e
// identifica o tipo e de quem é, e o arquivo ganha o nome padrão: Pessoa_Tipo_AAAA-MM-DD_n.ext. Salva direto
// e corrige depois: o que a IA não tem certeza fica marcado "confirmar" no card, com o lápis para corrigir.
// O Drive só é tocado pelo selo, como nos arquivos do link: o banco é aberto.
var ORIGENS_ARQUIVO = ["link do cliente", "arrastado no card"];
var TIPOS_DOC_CARD = ["RG_CNH", "CPF", "CERTIDAO_NASCIMENTO", "CERTIDAO_CASAMENTO", "CERTIDAO_OBITO", "PACTO_ANTENUPCIAL", "MATRICULA_IMOVEL", "COMPROVANTE_ENDERECO", "IPTU", "CND", "ESCRITURA", "PROCURACAO", "CONTRATO", "COMPROVANTE_PAGAMENTO", "FICHA_CADASTRAL_JUCESP", "CONTRATO_SOCIAL", "VALOR_VENAL_REFERENCIA", "NEGATIVA_IPTU", "DADOS_CADASTRAIS_IMOVEL", "OUTRO"];
// O que o Ajudante do painel (extensão do Chrome) sabe de antemão: veio de um pedido dela na JUCESP, então o tipo não se adivinha.
var TIPOS_DO_AJUDANTE = ["FICHA_CADASTRAL_JUCESP", "CONTRATO_SOCIAL", "MATRICULA_IMOVEL", "VALOR_VENAL_REFERENCIA", "NEGATIVA_IPTU", "DADOS_CADASTRAIS_IMOVEL"];   // o que o Ajudante (JUCESP, RI Digital e Prefeitura) pede para guardar
var ORIGENS_DO_AJUDANTE = ["jucesp", "onr", "prefeitura"];
var TIPOS_QUE_PEDEM_PESSOA = ["RG_CNH", "CPF", "CERTIDAO_NASCIMENTO", "CERTIDAO_CASAMENTO", "CERTIDAO_OBITO", "COMPROVANTE_ENDERECO"];

function instrucaoIdentificarDocumento(texto) {
  return "Abaixo está o texto extraído de UM documento de cartório. Devolva APENAS um JSON, sem comentário: " +
    "{\"tipo\":\"<exatamente um de: " + TIPOS_DOC_CARD.join(", ") + ">\",\"pessoa\":\"<nome completo do titular, como impresso; na certidão de casamento, os dois cônjuges separados por ' e '; vazio se o documento não é de uma pessoa (matrícula, IPTU, CND de imóvel)>\",\"confianca\":\"alta|media|baixa\"}. " +
    "Se não der para saber o tipo, use OUTRO. Nunca invente nome.\n\nTEXTO:\n" + String(texto || "").slice(0, 4000);
}

function identificarDocumento(texto) {
  var r = chamarClaudeArquivoRaw([{ type: "text", text: instrucaoIdentificarDocumento(texto) }]);
  var m = String((r && r.texto) || "").match(/\{[\s\S]*\}/);
  if (!m) throw new Error("A IA não devolveu a identificação em formato legível.");
  var o = JSON.parse(m[0]);
  var tipo = String(o.tipo || "").toUpperCase();
  if (TIPOS_DOC_CARD.indexOf(tipo) === -1) tipo = "OUTRO";
  return { tipo: tipo, pessoa: textoCliente(o.pessoa, 80), confianca: String(o.confianca || "baixa").toLowerCase() };
}

// Nome padrão e número seguinte: conta na própria pasta os arquivos que já têm esse começo. Chamar com a trava.
function nomeDoArquivoDoCard(pasta, pessoa, tipo, ext, idDoProprio) {
  var data = Utilities.formatDate(new Date(), "America/Sao_Paulo", "yyyy-MM-dd");
  var prefixo = [nomeSeguroCliente(pessoa), nomeSeguroCliente(tipo)].filter(Boolean).join("_") + "_" + data + "_";
  var n = 0, it = pasta.getFiles();
  while (it.hasNext()) { var f = it.next(); if (f.getId() !== idDoProprio && f.getName().indexOf(prefixo) === 0) n++; }
  return prefixo + (n + 1) + "." + ext;
}

function painelArquivo(dados) { return resp(painelArquivoInterno(dados)); }

// A ficha cadastral lista cada ato arquivado como "NUM.DOC: 034.366/21-0 SESSÃO: 22/01/2021" seguido das linhas do ato. O contrato social
// consolidado é o do ÚLTIMO ato cujas linhas dizem "CONSOLIDAÇÃO CONTRATUAL"; o NUM.DOC é o mesmo número da coluna "Nº Registro" da lista
// de cópias digitalizadas, e é por ele que o Ajudante acha a linha certa (a lista quase não traz descrição).
// A leitura geral da IA resume o documento e pode largar justamente os NUM.DOC; por isso a ficha tem uma pergunta só sua, curta e literal.
var PERGUNTA_CONSOLIDACAO = "Este PDF é uma ficha cadastral da JUCESP. Cada ato arquivado começa com a linha 'NUM.DOC: <número> SESSÃO: <data>' e é seguido das linhas do ato, até o próximo NUM.DOC. Liste TODOS os atos em cujas linhas aparece a expressão 'CONSOLIDAÇÃO CONTRATUAL' (a expressão pertence ao NUM.DOC que vem ANTES dela, mesmo quando ela está no pé da página), um por linha, exatamente assim: 'NUM.DOC: <número> SESSÃO: <dd/mm/aaaa> CONSOLIDAÇÃO CONTRATUAL'. Copie cada número dígito por dígito, exatamente como está impresso; se algum dígito não estiver nítido, escreva '?' no lugar. Não escreva mais nada. Se nenhum ato tiver a expressão, responda só: NENHUM.";
function consolidacaoDoPdf(base64) {
  try { var r = lerDocumentoComIA(base64, "application/pdf", false, PERGUNTA_CONSOLIDACAO); return consolidacaoDaFicha(r && r.texto); }
  catch (e) { return null; }
}
function consolidacaoDaFicha(texto) {
  var t = String(texto || ""), re = /NUM\.?\s*DOC\.?\s*:?\s*(\d[\d.]*\/\d{2}-\d)\s*SESS[ÃA]O\s*:?\s*(\d{2})\/(\d{2})\/(\d{4})/gi;
  var marcas = [], m;
  while ((m = re.exec(t))) marcas.push({ registro: m[1], sessao: m[4] + "-" + m[3] + "-" + m[2], ini: m.index, de: re.lastIndex });
  var melhor = null;
  for (var i = 0; i < marcas.length; i++) {
    var ate = i + 1 < marcas.length ? marcas[i + 1].ini : t.length;
    if (!/CONSOLIDA[ÇC][ÃA]O\s+CONTRATUAL/i.test(t.slice(marcas[i].de, ate))) continue;
    if (!melhor || marcas[i].sessao >= melhor.sessao) melhor = { registro: marcas[i].registro, sessao: marcas[i].sessao };
  }
  return melhor;
}

function painelArquivoInterno(dados) {
  var casoId = String(dados.casoId || "");
  if (!/^[A-Za-z0-9_-]{6,40}$/.test(casoId)) return { ok: false, erro: "Caso inválido." };
  var caso = firebaseLer("/casos/" + casoId);
  if (!caso) return { ok: false, erro: "Caso não encontrado." };
  var mime = String(dados.mimetype || "").toLowerCase(), ext = MIMES_CLIENTE[mime];
  if (!ext) return { ok: false, erro: "Tipo de arquivo não aceito (só PDF e imagem)." };
  var bytes;
  try { bytes = Utilities.base64Decode(dados.base64 || ""); } catch (e) { return { ok: false, erro: "Arquivo ilegível." }; }
  if (!bytes.length || bytes.length > CLIENTE_MAX_BYTES) return { ok: false, erro: "Arquivo vazio ou grande demais (máx. 10 MB)." };

  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  var pasta, arquivo, docKey;
  try {
    pasta = pastaDoCaso(caso, casoId);   // cria a pasta do caso se ainda não existe (dois arquivos juntos não criam duas)
    var data = Utilities.formatDate(new Date(), "America/Sao_Paulo", "yyyy-MM-dd");
    arquivo = pasta.createFile(Utilities.newBlob(bytes, mime, "Recebido_" + data + "_" + Utilities.getUuid().replace(/-/g, "").slice(0, 8) + "." + ext));
  } finally { lock.releaseLock(); }
  docKey = "pnl_" + Utilities.getUuid().replace(/-/g, "").slice(0, 10);
  var caminho = "/casos/" + casoId + "/documentos/" + docKey;
  var gravou = firebaseGravar("put", caminho, {
    nome: arquivo.getName(), tipo: "documento", origem: "arrastado no card", nomeOriginal: textoCliente(dados.nomeArquivo, 120),
    link: arquivo.getUrl(), salvoEm: new Date().toISOString(), selo: seloDoArquivo(docKey, arquivo.getId()), lendo: Date.now()
  });
  if (gravou.getResponseCode() >= 300) { try { arquivo.setTrashed(true); } catch (e) { /* ficou solto na pasta */ } return { ok: false, erro: "O banco recusou o registro (" + gravou.getResponseCode() + ")." }; }

  var texto = "", id = { tipo: "OUTRO", pessoa: "", confianca: "baixa" }, aviso = "";
  if (MIMES_LEITURA_IA.indexOf(mime) === -1) aviso = "A IA não lê este formato (" + ext.toUpperCase() + "): o arquivo ficou salvo, mas sem leitura.";
  else {
    try {
      var r = lerDocumentoComIA(dados.base64, mime, false);
      texto = (r && r.texto) || "";
      if (!texto) aviso = "A IA não devolveu texto para este arquivo.";
      else id = identificarDocumento(texto);
    } catch (e) { aviso = String(e && e.message || e).slice(0, 200); }
  }
  if (ORIGENS_DO_AJUDANTE.indexOf(String(dados.origemAjudante || "")) !== -1 && TIPOS_DO_AJUDANTE.indexOf(String(dados.tipoSugerido || "")) !== -1) {
    id = { tipo: String(dados.tipoSugerido), pessoa: textoCliente(dados.pessoaSugerida, 80), confianca: "alta" };
  }
  var confirmar = !!aviso || id.tipo === "OUTRO" || id.confianca !== "alta" || (TIPOS_QUE_PEDEM_PESSOA.indexOf(id.tipo) !== -1 && !id.pessoa);
  var nome;
  lock.waitLock(30000);
  try {
    nome = (id.tipo === "OUTRO" && !id.pessoa) ? arquivo.getName() : nomeDoArquivoDoCard(pasta, id.pessoa, id.tipo, ext, arquivo.getId());
    if (nome !== arquivo.getName()) arquivo.setName(nome);
  } finally { lock.releaseLock(); }
  firebaseGravar("patch", caminho, { nome: nome, tipoDocumento: id.tipo, pessoa: id.pessoa, texto: texto || null, truncado: false, lendo: null, confirmar: confirmar, avisoLeitura: aviso || null });
  var resposta = { ok: true, docKey: docKey, nome: nome, tipo: id.tipo, pessoa: id.pessoa, confirmar: confirmar, leu: !!texto, aviso: aviso };
  if (dados.origemAjudante === "jucesp" && String(dados.tipoSugerido || "") === "FICHA_CADASTRAL_JUCESP") resposta.consolidacao = consolidacaoDoPdf(dados.base64);
  return resposta;
}

// ── A caixa de entrada do WhatsApp ───────────────────────────────────────────────────────────
// O que chega no número do cartório (API oficial da Meta) é recebido pela Vercel (lib/whatsapp-entrada.js), que baixa
// o arquivo e o entrega aqui (entrada-receber, com o segredo combinado). Ele fica numa pasta de espera, ENTRADA
// WHATSAPP, e vira um aviso no painel ("Chegaram N arquivos"). Só quando ela escolhe o caso (entrada-atribuir) o arquivo
// segue o caminho de sempre: pasta do caso, leitura pela IA, nome padrão, "confirmar o nome". O que não é dela, descarta.
var NOME_PASTA_ENTRADA = "ENTRADA WHATSAPP";
function pastaDeEntrada() {
  var raiz = DriveApp.getFolderById(PASTA_RAIZ_ID), busca = raiz.getFoldersByName(NOME_PASTA_ENTRADA);
  return busca.hasNext() ? busca.next() : raiz.createFolder(NOME_PASTA_ENTRADA);
}
function segredoIgual(a, b) {
  a = String(a || ""); b = String(b || "");
  if (!a || !b || a.length !== b.length) return false;
  var r = 0; for (var i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
function chaveDaEntrada(msgId) { return "w_" + String(msgId || "").replace(/[^A-Za-z0-9]/g, "").slice(-60); }

function entradaReceber(dados) {
  var esperado = PropertiesService.getScriptProperties().getProperty("ENTRADA_SEGREDO");
  if (!esperado) return resp({ ok: false, erro: "ENTRADA_SEGREDO não configurado no Apps Script." });
  if (!segredoIgual(dados.segredo, esperado)) return resp({ ok: false, erro: "Não autorizado." });
  var mime = String(dados.mimetype || "").toLowerCase(), ext = MIMES_CLIENTE[mime];
  if (!ext) return resp({ ok: false, erro: "Tipo de arquivo não aceito (só PDF e imagem)." });
  var msgId = String(dados.msgId || ""); if (!msgId) return resp({ ok: false, erro: "Mensagem sem identificação." });
  var chave = chaveDaEntrada(msgId), caminho = "/entrada/" + chave;
  var bytes;
  try { bytes = Utilities.base64Decode(dados.base64 || ""); } catch (e) { return resp({ ok: false, erro: "Arquivo ilegível." }); }
  if (!bytes.length || bytes.length > CLIENTE_MAX_BYTES) return resp({ ok: false, erro: "Arquivo vazio ou grande demais (máx. 10 MB)." });
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  var arquivo;
  try {
    if (firebaseLer(caminho)) return resp({ ok: true, repetida: true });   // a Meta reentrega quando demora: a mensagem só entra uma vez
    var data = Utilities.formatDate(new Date(), "America/Sao_Paulo", "yyyy-MM-dd");
    var nome = textoCliente(dados.nomeArquivo, 120) || ("WhatsApp_" + chave + "." + ext);
    arquivo = pastaDeEntrada().createFile(Utilities.newBlob(bytes, mime, data + "_" + nomeSeguroCliente(dados.remetente, 20) + "_" + nome));
    var g = firebaseGravar("put", caminho, {
      nome: nome, remetente: textoCliente(dados.remetente, 30), nomeRemetente: textoCliente(dados.nomeRemetente, 80), mime: mime,
      tamanho: bytes.length, link: arquivo.getUrl(), selo: seloDoArquivo(chave, arquivo.getId()), em: Date.now()
    });
    if (g.getResponseCode() >= 300) { try { arquivo.setTrashed(true); } catch (e) { /* ficou solto na pasta de entrada */ } return resp({ ok: false, erro: "O banco recusou o registro (" + g.getResponseCode() + ")." }); }
  } finally { lock.releaseLock(); }
  return resp({ ok: true, chave: chave });
}

function entradaDoPainel(dados) {
  var chave = String(dados.entradaId || "");
  if (!/^w_[A-Za-z0-9]{1,60}$/.test(chave)) return { erro: "Arquivo da entrada inválido." };
  var reg = firebaseLer("/entrada/" + chave);
  if (!reg) return { erro: "Esse arquivo já foi tratado ou não existe mais." };
  var id = extrairIdArquivo(reg.link);
  if (!id || !reg.selo || reg.selo !== seloDoArquivo(chave, id)) return { erro: "O registro não tem o selo do arquivo." };
  return { chave: chave, reg: reg, id: id };
}

function entradaAtribuir(dados) {
  var e = entradaDoPainel(dados); if (e.erro) return resp({ ok: false, erro: e.erro });
  var casoId = String(dados.casoId || "");
  if (!/^[A-Za-z0-9_-]{6,40}$/.test(casoId) || !firebaseLer("/casos/" + casoId + "/nome")) return resp({ ok: false, erro: "Caso não encontrado." });
  var arquivo;
  try { arquivo = DriveApp.getFileById(e.id); } catch (x) { return resp({ ok: false, erro: "O arquivo não está mais na pasta de entrada." }); }
  var r = painelArquivoInterno({ casoId: casoId, nomeArquivo: e.reg.nome, mimetype: e.reg.mime, base64: Utilities.base64Encode(arquivo.getBlob().getBytes()) });
  if (!r.ok) return resp(r);   // se falhou, o arquivo continua na entrada para tentar de novo
  try { arquivo.setTrashed(true); } catch (x) { /* a cópia na pasta do caso já existe */ }
  firebaseFetchOperacional("/entrada/" + e.chave, { method: "delete", muteHttpExceptions: true });
  return resp(r);
}

function entradaDescartar(dados) {
  var e = entradaDoPainel(dados); if (e.erro) return resp({ ok: false, erro: e.erro });
  try { DriveApp.getFileById(e.id).setTrashed(true); } catch (x) { /* já não estava lá */ }
  var r = firebaseFetchOperacional("/entrada/" + e.chave, { method: "delete", muteHttpExceptions: true });
  if (r.getResponseCode() >= 300) return resp({ ok: false, erro: "O banco recusou a remoção (" + r.getResponseCode() + ")." });
  return resp({ ok: true });
}

// Corrigir depois: ela escolhe o tipo e escreve o nome da pessoa; o arquivo é renomeado no Drive e o registro acompanha.
function painelRenomear(dados) {
  var casoId = String(dados.casoId || ""), docKey = String(dados.docKey || "");
  if (!/^[A-Za-z0-9_-]{6,40}$/.test(casoId) || !/^pnl_[A-Za-z0-9_-]{4,40}$/.test(docKey)) return resp({ ok: false, erro: "Documento inválido." });
  var tipo = String(dados.tipo || "").toUpperCase();
  if (TIPOS_DOC_CARD.indexOf(tipo) === -1) return resp({ ok: false, erro: "Tipo de documento inválido." });
  var pessoa = textoCliente(dados.pessoa, 80);
  var caminho = "/casos/" + casoId + "/documentos/" + docKey;
  var doc = firebaseLer(caminho);
  if (!doc || doc.origem !== "arrastado no card") return resp({ ok: false, erro: "Documento não encontrado." });
  var idArq = extrairIdArquivo(doc.link);
  if (!idArq || !doc.selo || doc.selo !== seloDoArquivo(docKey, idArq)) return resp({ ok: false, erro: "O registro não tem o selo do arquivo." });
  var arquivo = DriveApp.getFileById(idArq), nome = doc.nome;
  var pasta = arquivo.getParents().hasNext() ? arquivo.getParents().next() : null;
  var ext = String(arquivo.getName()).split(".").pop();
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    if (pasta) { nome = nomeDoArquivoDoCard(pasta, pessoa, tipo, ext, idArq); arquivo.setName(nome); }
  } finally { lock.releaseLock(); }
  firebaseGravar("patch", caminho, { nome: nome, tipoDocumento: tipo, pessoa: pessoa, confirmar: false, corrigidoEm: new Date().toISOString() });
  return resp({ ok: true, nome: nome });
}

function clienteArquivo(dados) {
  var ctx = pedidoDoCliente(dados.t);
  if (!ctx) return resp({ ok: false, erro: "Link inválido, vencido ou já usado." });
  var mime = String(dados.mimetype || "").toLowerCase();
  var ext = MIMES_CLIENTE[mime];
  if (!ext) return resp({ ok: false, erro: "Tipo de arquivo não aceito." });
  var bytes;
  try { bytes = Utilities.base64Decode(dados.base64 || ""); } catch (e) { return resp({ ok: false, erro: "Arquivo ilegível." }); }
  if (!bytes.length || bytes.length > CLIENTE_MAX_BYTES) return resp({ ok: false, erro: "Arquivo vazio ou grande demais." });

  // A trava cobre só o que não pode correr em paralelo: o número do nome (dois arquivos do mesmo tipo
  // chegando juntos ganhariam o mesmo) e a pasta (duas primeiras gravações criariam duas pastas). Criar o
  // arquivo no Drive e gravar o registro — o que demora — ficam FORA dela, para os envios andarem juntos
  // em vez de em fila. A leitura pela IA também fica de fora.
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  var docKey, nome, arquivo, pasta;
  try {
    // A numeração e o limite vêm de um contador pequeno do próprio pedido: ler todos os documentos do
    // caso (cada um com o texto lido pela IA) a cada arquivo era o que mais pesava no envio.
    var cont = firebaseLer("/pedidos/" + ctx.token + "/contagem") || {};
    var total = Number(cont._total) || 0;
    if (total >= CLIENTE_MAX_ARQUIVOS) return resp({ ok: false, erro: "Limite de arquivos deste link atingido." });
    var data = Utilities.formatDate(new Date(), "America/Sao_Paulo", "yyyy-MM-dd");
    var prefixo = [nomeSeguroCliente(dados.papel), nomeSeguroCliente(dados.pessoa), nomeSeguroCliente(dados.tipo)].filter(Boolean).join("_") + "_" + data + "_";
    var chaveCont = prefixo.replace(/[^A-Za-z0-9_-]/g, "_");
    var n = (Number(cont[chaveCont]) || 0) + 1;
    var novaCont = { _total: total + 1 }; novaCont[chaveCont] = n;
    firebaseGravar("patch", "/pedidos/" + ctx.token + "/contagem", novaCont);
    nome = prefixo + n + "." + ext;
    pasta = pastaDoCaso(ctx.caso, ctx.casoId);
  } finally { lock.releaseLock(); }
  {
    arquivo = pasta.createFile(Utilities.newBlob(bytes, mime, nome));
    docKey = "cli_" + ctx.token.slice(0, 6) + "_" + String(Utilities.getUuid()).replace(/-/g, "").slice(0, 8);
    var gravou = firebaseGravar("put", "/casos/" + ctx.casoId + "/documentos/" + docKey, {
      nome: nome, tipo: "documento", tipoDocumento: textoCliente(dados.tipo, 60), papel: textoCliente(dados.papel, 40),
      pessoa: textoCliente(dados.pessoa, 80), origem: "link do cliente", link: arquivo.getUrl(), salvoEm: new Date().toISOString(),
      selo: seloDoArquivo(docKey, arquivo.getId()),
      provisorio: true // o cliente ainda pode trocar ou tirar; deixa de ser provisório quando ele conclui o envio
    });
    if (gravou.getResponseCode() >= 300) return resp({ ok: false, erro: "O banco recusou o registro (" + gravou.getResponseCode() + ")." });
  }

  var leu = false;
  // Página nova: devolve já, e a leitura pela IA vem numa chamada à parte (cliente-ler), que corre
  // enquanto o cliente termina de enviar — a IA era o que deixava o envio lento.
  if (dados.lerDepois) return resp({ ok: true, nome: nome, leu: false, docKey: docKey });
  if (MIMES_LEITURA_IA.indexOf(mime) !== -1) {
    try {
      var r = lerDocumentoComIA(dados.base64, mime, false);
      if (r && r.texto) {
        firebaseGravar("patch", "/casos/" + ctx.casoId + "/documentos/" + docKey, { texto: r.texto, truncado: !!r.truncou });
        leu = true;
      }
    } catch (e) { /* o arquivo fica salvo; a minuta avisa que não conseguiu ler */ }
  }
  return resp({ ok: true, nome: nome, leu: leu, docKey: docKey });
}

// O cliente tirou ou trocou um arquivo que já tinha anexado (o envio acontece ao anexar). Só enquanto o link
// está aberto, só o que nasceu deste link e só toca no Drive com o selo certo: vai para a lixeira.
function clienteRemover(dados) {
  var ctx = pedidoDoCliente(dados.t);
  if (!ctx) return resp({ ok: false, erro: "Link inválido, vencido ou já usado." });
  var docKey = String(dados.docKey || "");
  if (!/^[A-Za-z0-9_-]{1,120}$/.test(docKey) || docKey.indexOf("cli_" + ctx.token.slice(0, 6) + "_") !== 0) return resp({ ok: false, erro: "Documento inválido." });
  var caminho = "/casos/" + ctx.casoId + "/documentos/" + docKey;
  var doc = firebaseLer(caminho);
  if (!doc || doc.origem !== "link do cliente") return resp({ ok: false, erro: "Documento não encontrado." });
  var id = extrairIdArquivo(doc.link);
  if (id && doc.selo && doc.selo === seloDoArquivo(docKey, id)) { try { DriveApp.getFileById(id).setTrashed(true); } catch (e) { /* já não estava lá */ } }
  var r = firebaseFetchOperacional(caminho, { method: "delete", muteHttpExceptions: true });
  if (r.getResponseCode() >= 300) return resp({ ok: false, erro: "O banco recusou a remoção (" + r.getResponseCode() + ")." });
  try { var cont = firebaseLer("/pedidos/" + ctx.token + "/contagem/_total"); if (Number(cont) > 0) firebaseGravar("patch", "/pedidos/" + ctx.token + "/contagem", { _total: Number(cont) - 1 }); } catch (e) { /* só um contador */ }
  return resp({ ok: true });
}

// A leitura pela IA de um arquivo já guardado. Vale também depois de o link ser concluído (a leitura
// termina depois do envio). O arquivo é lido do Drive, pelo registro do card; o código do link só
// autoriza documentos nascidos dele (a chave leva o começo do código).
function clienteLer(dados) {
  var ctx = pedidoDoCliente(dados.t, true);
  if (!ctx) return resp({ ok: false, erro: "Link inválido ou vencido." });
  var docKey = String(dados.docKey || "");
  if (!/^[A-Za-z0-9_-]{1,120}$/.test(docKey) || docKey.indexOf("cli_" + ctx.token.slice(0, 6) + "_") !== 0) return resp({ ok: false, erro: "Documento inválido." });
  var caminho = "/casos/" + ctx.casoId + "/documentos/" + docKey;
  var doc = firebaseLer(caminho);
  if (!doc || doc.origem !== "link do cliente") return resp({ ok: false, erro: "Documento não encontrado." });
  if (doc.texto) return resp({ ok: true, leu: true });
  var r = lerArquivoDoCliente(caminho, docKey, doc);
  return resp({ ok: true, leu: r.leu });
}

// Lê do Drive o arquivo de um registro do card e grava o texto. Devolve {leu, erro}: o erro vai escrito
// para quem pediu a leitura de novo, em vez de o arquivo ficar "sem leitura" sem ninguém saber por quê.
function lerArquivoDoCliente(caminho, docKey, doc) {
  firebaseGravar("patch", caminho, { lendo: Date.now() });
  var id = extrairIdArquivo(doc.link), leu = false, erro = "";
  try {
    if (!id || !doc.selo || doc.selo !== seloDoArquivo(docKey, id)) throw new Error("O registro não tem o selo do envio pelo link.");
    var blob = DriveApp.getFileById(id).getBlob(), mime = String(blob.getContentType() || "").toLowerCase();
    if (MIMES_LEITURA_IA.indexOf(mime) === -1) throw new Error("A IA só lê PDF e imagem (JPG, PNG, WEBP, GIF); este arquivo é " + (mime || "de tipo desconhecido") + ".");
    var r = lerDocumentoComIA(Utilities.base64Encode(blob.getBytes()), mime, false);
    if (r && r.texto) { firebaseGravar("patch", caminho, { texto: r.texto, truncado: !!r.truncou, lendo: null }); leu = true; }
    else erro = "A IA não devolveu texto para este arquivo.";
  } catch (e) { erro = String(e && e.message || e).slice(0, 300); }
  if (!leu) firebaseGravar("patch", caminho, { lendo: null });
  return { leu: leu, erro: erro };
}

// Pedido do painel: "ler de novo" um arquivo que o cliente mandou e ficou sem leitura. O Drive só é
// tocado quando o selo confere (mesma regra de cliente-excluir): o banco é aberto.
function clienteReler(dados) {
  var casoId = String(dados.casoId || ""), docKey = String(dados.docKey || "");
  if (!/^[A-Za-z0-9_-]{6,40}$/.test(casoId) || !/^[A-Za-z0-9_-]{1,120}$/.test(docKey)) return resp({ ok: false, erro: "Documento inválido." });
  var caminho = "/casos/" + casoId + "/documentos/" + docKey;
  var doc = firebaseLer(caminho);
  if (!doc || ORIGENS_ARQUIVO.indexOf(doc.origem) === -1) return resp({ ok: false, erro: "Só dá para reler por aqui o que o cliente enviou pelo link ou o que foi arrastado para o card." });
  var r = lerArquivoDoCliente(caminho, docKey, doc);
  return resp(r.leu ? { ok: true, leu: true } : { ok: false, erro: r.erro || "Não consegui ler." });
}

// Os dados que o cliente digitou, em texto corrido: é assim que a minuta os lê.
function montarFichaCliente(d, dataTxt, rotulos) {
  d = d || {}; rotulos = rotulos || {};
  var L = ["DADOS INFORMADOS PELO CLIENTE (preenchidos por ele no link de envio, em " + dataTxt + "; ainda não conferidos pela equipe)"];
  if (d.ato) L.push("Ato: " + textoCliente(d.ato, 120));
  if (Array.isArray(d.documentosFaltando) && d.documentosFaltando.length) L.push("", "DOCUMENTOS QUE O CLIENTE NÃO TINHA NA HORA DO ENVIO (ele confirmou o envio mesmo assim; a equipe deve pedir): " + d.documentosFaltando.slice(0, 40).map(function (x) { return textoCliente(x, 100); }).join("; "));
  (Array.isArray(d.pessoas) ? d.pessoas : []).slice(0, 30).forEach(function (p) {
    p = p || {};
    L.push("", textoCliente(p.papel, 40).toUpperCase() + " — " + textoCliente(p.nome, 120));
    if (p.estadoCivil) L.push("  Estado civil: " + textoCliente(p.estadoCivil, 40));
    if (p.profissao) L.push("  Profissão: " + textoCliente(p.profissao, 80));
    if (p.endereco) L.push("  Endereço: " + textoCliente(p.endereco, 300));
    if (p.regime) L.push("  Regime de bens: " + textoCliente(p.regime, 80));
    if (p.uniaoEstavel) L.push("  Vive em união estável: sim (a escritura foi pedida)");
    if (p.conjuge && p.conjuge.nome) {
      L.push("  Cônjuge: " + textoCliente(p.conjuge.nome, 120) + (p.conjuge.profissao ? ", " + textoCliente(p.conjuge.profissao, 80) : "") + (p.conjuge.endereco ? ", " + textoCliente(p.conjuge.endereco, 300) : ""));
    }
  });
  (Array.isArray(d.falecidos) ? d.falecidos : []).slice(0, 5).forEach(function (f) {
    f = f || {};
    L.push("", "FALECIDO(A) — " + textoCliente(f.nome, 120));
    if (f.estadoCivil) L.push("  Estado civil na data do óbito: " + textoCliente(f.estadoCivil, 40));
    if (f.regime) L.push("  Regime de bens: " + textoCliente(f.regime, 80));
    if (f.conjuge && f.conjuge.nome) L.push("  Cônjuge: " + textoCliente(f.conjuge.nome, 120) + (f.conjuge.profissao ? ", " + textoCliente(f.conjuge.profissao, 80) : ""));
  });
  var c = d.campos && typeof d.campos === "object" ? d.campos : {};
  Object.keys(c).slice(0, 40).forEach(function (b) {
    var campos = c[b] && typeof c[b] === "object" ? c[b] : {};
    Object.keys(campos).slice(0, 20).forEach(function (f) {
      var v = textoCliente(campos[f], 300); if (!v) return;
      L.push("", (rotulos[b + "." + f] || textoCliente(f, 40)) + ": " + v);
    });
  });
  var bancos = d.banco && typeof d.banco === "object" ? d.banco : {};
  Object.keys(bancos).slice(0, 5).forEach(function (b) {
    var v = bancos[b] || {};
    var titulo = /\.pagador$/.test(b) ? "CONTA DE ONDE SAIRÁ O PAGAMENTO" : /\.recebedor$/.test(b) ? "CONTA QUE RECEBERÁ O PAGAMENTO" : "DADOS BANCÁRIOS";
    L.push("", titulo, "  Banco: " + textoCliente(v.banco, 60) + " · Agência: " + textoCliente(v.agencia, 20) + " · Conta: " + textoCliente(v.conta, 30) + " · Titular: " + textoCliente(v.titular, 120) + (v.pix ? " · PIX: " + textoCliente(v.pix, 80) : ""));
  });
  if (d.advogado && (d.advogado.nome || d.advogado.oab)) {
    L.push("", "ADVOGADO(A) — " + textoCliente(d.advogado.nome, 120) + " · OAB " + textoCliente(d.advogado.oab, 30) + (d.advogado.ec ? " · " + textoCliente(d.advogado.ec, 40) : "") + (d.advogado.end ? " · " + textoCliente(d.advogado.end, 300) : ""));
  }
  (Array.isArray(d.filhos) ? d.filhos : []).slice(0, 20).forEach(function (f, i) {
    f = f || {};
    L.push("", "FILHO(A) " + (i + 1) + " — " + textoCliente(f.nome, 120) + (f.ec ? " · " + textoCliente(f.ec, 40) : "") + (f.prof ? " · " + textoCliente(f.prof, 80) : "") + (f.end ? " · " + textoCliente(f.end, 300) : ""));
  });
  if (Array.isArray(d.clausulas) && d.clausulas.length) L.push("", "CLÁUSULAS QUE O CLIENTE QUER: " + d.clausulas.slice(0, 10).map(function (x) { return textoCliente(x, 60); }).join(", "));
  if (d.observacoes) L.push("", "OBSERVAÇÕES DO CLIENTE (para a equipe conferir antes de usar na minuta): " + textoCliente(d.observacoes, 1500));
  return L.join("\n");
}

function clienteDados(dados) {
  var ctx = pedidoDoCliente(dados.t);
  if (!ctx) return resp({ ok: false, erro: "Link inválido, vencido ou já usado." });
  var rotulos = {};
  (ctx.pedido.blocos || []).forEach(function (b) { (b.campos || []).forEach(function (c) { rotulos[b.id + "." + c.id] = c.rotulo; }); });
  var agora = new Date();
  var ficha = montarFichaCliente(dados.dados, Utilities.formatDate(agora, "America/Sao_Paulo", "dd/MM/yyyy"), rotulos);
  var fichaKey = "ficha_" + ctx.token.slice(0, 10);
  var registroFicha = { nome: "DADOS_INFORMADOS_PELO_CLIENTE", tipo: "informacoes", origem: "link do cliente", texto: ficha, salvoEm: agora.toISOString() };
  try {
    var txt = pastaDoCaso(ctx.caso, ctx.casoId).createFile("DADOS_INFORMADOS_PELO_CLIENTE_" + Utilities.formatDate(agora, "America/Sao_Paulo", "yyyy-MM-dd") + ".txt", ficha, MimeType.PLAIN_TEXT);
    registroFicha.link = txt.getUrl(); registroFicha.selo = seloDoArquivo(fichaKey, txt.getId());
  } catch (e) { /* o registro no card é o que importa */ }
  var gravou = firebaseGravar("put", "/casos/" + ctx.casoId + "/documentos/" + fichaKey, registroFicha);
  if (gravou.getResponseCode() >= 300) return resp({ ok: false, erro: "O banco recusou os dados (" + gravou.getResponseCode() + ")." });
  // Os arquivos enviados ao anexar deixam de ser provisórios: o cliente concluiu.
  var chavesOk = (Array.isArray(dados.docKeys) ? dados.docKeys : []).slice(0, CLIENTE_MAX_ARQUIVOS).filter(function (k) {
    return /^[A-Za-z0-9_-]{1,120}$/.test(String(k)) && String(k).indexOf("cli_" + ctx.token.slice(0, 6) + "_") === 0;
  });
  chavesOk.forEach(function (k) { try { firebaseGravar("patch", "/casos/" + ctx.casoId + "/documentos/" + k, { provisorio: null }); } catch (e) { /* o card mostra "aguardando" */ } });
  // O link fecha (concluidoEm) e o card ganha o aviso que o Jornal mostra no topo do painel.
  try { firebaseGravar("patch", "/pedidos/" + ctx.token, { concluidoEm: Date.now() }); } catch (e) { /* só um carimbo */ }
  try { firebaseGravar("put", "/casos/" + ctx.casoId + "/envioCliente", { em: Date.now(), pedido: ctx.token, arquivos: chavesOk.length || Math.max(0, Math.min(999, Number(dados.nArquivos) || 0)), ato: textoCliente(ctx.pedido.ato, 80), faltando: Array.isArray(dados.dados && dados.dados.documentosFaltando) ? Math.min(99, dados.dados.documentosFaltando.length) : 0, visto: false }); } catch (e) { /* o aviso é cortesia */ }
  try { enviarWhatsApp("📥 O cliente do caso \"" + textoCliente(ctx.caso.nome, 80) + "\" enviou os documentos pelo link. Já estão no card."); } catch (e) { /* aviso é cortesia */ }
  return resp({ ok: true });
}

// Exclui um documento que o cliente enviou: o arquivo vai para a LIXEIRA do Drive (volta por até 30
// dias, como a exclusão de pasta) e o registro sai do card — então a minuta deixa de usá-lo.
// Só mexe no que veio pelo link (origem) e só toca no Drive quando o selo confere.
function clienteExcluir(dados) {
  var casoId = String(dados.casoId || ""), docKey = String(dados.docKey || "");
  if (!/^[A-Za-z0-9_-]{6,40}$/.test(casoId) || !/^[A-Za-z0-9_-]{1,120}$/.test(docKey)) return resp({ ok: false, erro: "Documento inválido." });
  var caminho = "/casos/" + casoId + "/documentos/" + docKey;
  var doc = firebaseLer(caminho);
  if (!doc || ORIGENS_ARQUIVO.indexOf(doc.origem) === -1) return resp({ ok: false, erro: "Só dá para excluir por aqui o que o cliente enviou pelo link ou o que foi arrastado para o card." });
  var arquivo = "sem arquivo";
  var idArquivo = extrairIdArquivo(doc.link);
  if (idArquivo) {
    if (doc.selo && doc.selo === seloDoArquivo(docKey, idArquivo)) {
      try { DriveApp.getFileById(idArquivo).setTrashed(true); arquivo = "lixeira"; } catch (e) { arquivo = "não encontrado"; }
    } else {
      arquivo = "sem selo"; // registro antigo ou forjado: sai do card, mas o Drive não é tocado
    }
  }
  var r = firebaseFetchOperacional(caminho, { method: "delete", muteHttpExceptions: true });
  if (r.getResponseCode() >= 300) return resp({ ok: false, erro: "O banco recusou a exclusão (" + r.getResponseCode() + ")." });
  return resp({ ok: true, arquivo: arquivo });
}

// ── Pagamento: o cliente paga e anexa o comprovante (pagar.html) ───────────
// O painel grava a cobrança em /cobrancas/{código}: "meta" (pequeno: o caso, a validade, quais cobranças e os
// comprovantes), "dados" (valores e textos) e "imagens" (recibo, boleto e orçamento, pesados). Aqui só se lê o
// "meta", para não trazer as imagens a cada arquivo. O comprovante vai para a pasta do caso e NÃO entra em
// /casos/{id}/documentos: lá a minuta lê tudo, e um comprovante sem texto lido travaria a geração.
var PAGAMENTO_ROTULO = { escritura: "escritura", registro: "registro de imóveis" };
var PAGAMENTO_MAX_COMPROVANTES = 10;

function cobrancaDoCliente(token, aceitaConcluido) {
  token = String(token || "");
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return null;
  var meta = firebaseLer("/cobrancas/" + token + "/meta");
  if (!meta || !meta.casoId || !/^[A-Za-z0-9_-]{6,40}$/.test(String(meta.casoId))) return null;
  if (meta.tipo === "orcamento") return null; // o link do orçamento não serve de link de pagamento
  if (meta.expiraEm && Date.now() > meta.expiraEm) return null;
  if (meta.concluidoEm && !aceitaConcluido) return null; // já enviado: o link fecha
  var lido = firebaseLerVarios(["/casos/" + meta.casoId + "/nome", "/casos/" + meta.casoId + "/driveUrl"]);
  if (lido[0] === undefined || lido[0] === null) return null;
  var caso = { nome: lido[0], driveUrl: lido[1] || "" };
  return { meta: meta, caso: caso, casoId: meta.casoId, token: token };
}

function pagamentoArquivo(dados) {
  var ctx = cobrancaDoCliente(dados.t);
  if (!ctx) return resp({ ok: false, erro: "Link inválido, vencido ou já usado." });
  var qual = String(dados.qual || "");
  // Os comprovantes ficam num lugar só: a página manda um código novo a cada arquivo ("c…"); "escritura"/"registro" são dos links antigos.
  if (!PAGAMENTO_ROTULO[qual] && !/^c[a-z0-9]{4,16}$/.test(qual)) return resp({ ok: false, erro: "Comprovante inválido." });
  if (Object.keys(ctx.meta.comprovantes || {}).length >= PAGAMENTO_MAX_COMPROVANTES && !(ctx.meta.comprovantes || {})[qual]) return resp({ ok: false, erro: "Limite de comprovantes deste link atingido." });
  var mime = String(dados.mimetype || "").toLowerCase();
  var ext = MIMES_CLIENTE[mime];
  if (!ext) return resp({ ok: false, erro: "Tipo de arquivo não aceito." });
  var bytes;
  try { bytes = Utilities.base64Decode(dados.base64 || ""); } catch (e) { return resp({ ok: false, erro: "Arquivo ilegível." }); }
  if (!bytes.length || bytes.length > CLIENTE_MAX_BYTES) return resp({ ok: false, erro: "Arquivo vazio ou grande demais." });

  // A trava só existe para duas primeiras gravações não criarem duas pastas: com a pasta do caso já conhecida, não há o que travar.
  var pasta = null, idPasta = extrairIdPasta(ctx.caso.driveUrl || "");
  if (idPasta) { try { pasta = DriveApp.getFolderById(idPasta); } catch (e) { pasta = null; } }
  if (!pasta) {
    var lock = LockService.getScriptLock();
    lock.waitLock(30000);
    try { pasta = pastaDoCaso(ctx.caso, ctx.casoId); } finally { lock.releaseLock(); }
  }

  var agora = new Date();
  var nome = "Comprovante_" + (qual === "escritura" ? "Escritura_" : qual === "registro" ? "Registro_" : "") + nomeSeguroCliente(ctx.caso.nome, 30) + "_" +
    Utilities.formatDate(agora, "America/Sao_Paulo", "yyyy-MM-dd") + "_" + String(Utilities.getUuid()).replace(/-/g, "").slice(0, 4) + "." + ext;
  var arquivo = pasta.createFile(Utilities.newBlob(bytes, mime, nome));
  var docKey = "pag_" + ctx.token.slice(0, 6) + "_" + String(Utilities.getUuid()).replace(/-/g, "").slice(0, 8);
  var reg = { docKey: docKey, nome: textoCliente(dados.nomeArquivo, 120) || nome, arquivo: nome, link: arquivo.getUrl(), selo: seloDoArquivo(docKey, arquivo.getId()), em: Date.now(), mime: mime };
  var anterior = (ctx.meta.comprovantes || {})[qual];
  var gravou = firebaseGravar("put", "/cobrancas/" + ctx.token + "/meta/comprovantes/" + qual, reg);
  if (gravou.getResponseCode() >= 300) return resp({ ok: false, erro: "O banco recusou o registro (" + gravou.getResponseCode() + ")." });
  // Trocou o comprovante: o anterior vai para a lixeira, só se o selo conferir.
  if (anterior && anterior.docKey) {
    var idAnt = extrairIdArquivo(anterior.link);
    if (idAnt && anterior.selo && anterior.selo === seloDoArquivo(anterior.docKey, idAnt)) { try { DriveApp.getFileById(idAnt).setTrashed(true); } catch (e) { /* já não estava lá */ } }
  }
  return resp({ ok: true, nome: nome, docKey: docKey });
}

// O cliente anexou o comprovante errado e quer tirá-lo, enquanto o link está aberto. O arquivo só vai para a lixeira do Drive
// se o selo conferir (o banco é aberto: um registro forjado poderia apontar para outro arquivo).
function pagamentoRemover(dados) {
  var ctx = cobrancaDoCliente(dados.t);
  if (!ctx) return resp({ ok: false, erro: "Link inválido, vencido ou já usado." });
  var qual = String(dados.qual || "");
  if (!/^c[a-z0-9]{4,16}$/.test(qual) && !PAGAMENTO_ROTULO[qual]) return resp({ ok: false, erro: "Comprovante inválido." });
  var reg = (ctx.meta.comprovantes || {})[qual];
  if (!reg || !reg.docKey) return resp({ ok: true }); // já não estava lá
  var id = extrairIdArquivo(reg.link);
  if (id && reg.selo && reg.selo === seloDoArquivo(reg.docKey, id)) { try { DriveApp.getFileById(id).setTrashed(true); } catch (e) { /* já não estava lá */ } }
  var r = firebaseGravar("delete", "/cobrancas/" + ctx.token + "/meta/comprovantes/" + qual, null);
  if (r.getResponseCode() >= 300) return resp({ ok: false, erro: "O banco recusou a remoção (" + r.getResponseCode() + ")." });
  return resp({ ok: true });
}

function pagamentoConcluir(dados) {
  var ctx = cobrancaDoCliente(dados.t);
  if (!ctx) return resp({ ok: false, erro: "Link inválido, vencido ou já usado." });
  var itens = Object.keys(ctx.meta.itens || {}).filter(function (k) { return ctx.meta.itens[k]; });
  var comps = ctx.meta.comprovantes || {};
  var chegaram = Object.keys(comps).filter(function (k) { return (comps[k] || {}).docKey; }).length;
  // Um comprovante para cada pagamento, no mínimo: os dois podem vir juntos, na ordem que o cliente anexar.
  if (!itens.length || chegaram < itens.length) return resp({ ok: false, erro: "Faltam comprovantes: anexe um para cada pagamento (" + itens.map(function (k) { return PAGAMENTO_ROTULO[k]; }).join(" e ") + ")." });
  var agora = Date.now();
  var a = firebaseGravar("patch", "/cobrancas/" + ctx.token + "/meta", { concluidoEm: agora });
  if (a.getResponseCode() >= 300) return resp({ ok: false, erro: "O banco recusou a conclusão (" + a.getResponseCode() + ")." });
  try { firebaseGravar("patch", "/casos/" + ctx.casoId + "/pagamento", { status: "recebido", recebidoEm: agora, visto: false, comprovantes: chegaram }); } catch (e) { /* o aviso é cortesia */ }
  try { enviarWhatsApp("💳 O cliente do caso \"" + textoCliente(ctx.caso.nome, 80) + "\" enviou os comprovantes de pagamento (" + chegaram + " arquivo" + (chegaram > 1 ? "s" : "") + "). Estão no card."); } catch (e) { /* aviso é cortesia */ }
  return resp({ ok: true });
}

// O cliente toca em "Aprovo este orçamento": fica registrado no card (versão, data e hora) para o link de pagamento
// e para a equipe. Só vale para um link de orçamento (meta.tipo) ainda aberto, e aprovar de novo não muda a data.
function orcamentoAprovar(dados) {
  var token = String(dados.t || "");
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return resp({ ok: false, erro: "Link inválido." });
  var meta = firebaseLer("/cobrancas/" + token + "/meta");
  if (!meta || meta.tipo !== "orcamento" || !meta.casoId || !/^[A-Za-z0-9_-]{6,40}$/.test(String(meta.casoId))) return resp({ ok: false, erro: "Link inválido." });
  if (meta.aprovadoEm) return resp({ ok: true, em: meta.aprovadoEm, ja: true });
  if (meta.expiraEm && Date.now() > meta.expiraEm) return resp({ ok: false, erro: "Este link venceu. Peça um novo ao cartório." });
  var nome = firebaseLer("/casos/" + meta.casoId + "/nome");
  if (nome === undefined || nome === null) return resp({ ok: false, erro: "Link inválido." });
  var agora = Date.now();
  var a = firebaseGravar("patch", "/cobrancas/" + token + "/meta", { aprovadoEm: agora });
  if (a.getResponseCode() >= 300) return resp({ ok: false, erro: "O banco recusou o registro (" + a.getResponseCode() + ")." });
  var b = firebaseGravar("put", "/casos/" + meta.casoId + "/orcAprovacao", { orcId: String(meta.orcId || "").slice(0, 60), versao: String(meta.versao || "").slice(0, 20), em: agora, token: token, visto: false });
  if (b.getResponseCode() >= 300) return resp({ ok: false, erro: "O banco recusou o registro no card (" + b.getResponseCode() + ")." });
  try { enviarWhatsApp("✅ O cliente do caso \"" + textoCliente(nome, 80) + "\" aprovou o orçamento (versão " + String(meta.versao || "") + "). Está no card."); } catch (e) { /* aviso é cortesia */ }
  return resp({ ok: true, em: agora });
}

// O painel pede para a IA ler o recibo ou o boleto que acabou de anexar, e preencher os campos da janela de pagamento.
// O que volta é HIPÓTESE: o painel confere as contas (o total do recibo contra a soma das parcelas; o valor e o
// vencimento do boleto contra a linha digitável) antes de preencher qualquer coisa, e ela ainda confere à vista.
var PAGAMENTO_LER_MAX_BASE64 = 7 * 1024 * 1024;
function instrucaoLerPagamento(tipo) {
  if (tipo === "recibo") {
    return "Este é o recibo de pagamento de um cartório de notas. Responda SOMENTE com um JSON, sem explicação e sem formatação, neste formato exato: " +
      '{"total_das_custas":"3.039,89","total_recebido":"3.039,89","parcelas":["1.810,12","514,46"]}. ' +
      "total_das_custas é o valor da linha 'TOTAL DAS CUSTAS'; total_recebido é o da linha 'Total Recebido'; parcelas são os valores de cada linha de despesa listada (emolumentos, estado, secretaria da fazenda, ISS, ministério público, registro civil, tribunal de justiça, santa casa etc.), na ordem em que aparecem, sem o total. " +
      "Copie os números dígito por dígito, exatamente como estão impressos, no formato brasileiro (ponto de milhar, vírgula nos centavos). Dígitos parecidos (0/6/8, 1/7, 3/8, 5/6) devem ser conferidos duas vezes. Se algum valor não estiver nítido, use null no lugar dele em vez de adivinhar.";
  }
  return "Este é um boleto bancário. Responda SOMENTE com um JSON, sem explicação e sem formatação, neste formato exato: " +
    '{"linha_digitavel":"26091.90299 37227.373505 99600.000006 2 16080000386807","beneficiario":"NOME DO BENEFICIÁRIO","cnpj":"47.141.731/0001-10"}. ' +
    "linha_digitavel é a sequência de 47 dígitos impressa acima do código de barras (a 'ficha de compensação'), com a pontuação e os espaços do jeito que aparecem; beneficiario é o nome de quem recebe (o 'Beneficiário'); cnpj é o CNPJ ou CPF do beneficiário. " +
    "Copie os números dígito por dígito, exatamente como estão impressos. Dígitos parecidos (0/6/8, 1/7, 3/8, 5/6) devem ser conferidos duas vezes. Se algum campo não estiver nítido, use null no lugar dele em vez de adivinhar.";
}
function pagamentoLer(dados) {
  var tipo = String(dados.tipo || ""), mime = String(dados.mimetype || "").toLowerCase(), b64 = String(dados.base64 || "");
  if (tipo !== "recibo" && tipo !== "boleto") return resp({ ok: false, erro: "Pedido inválido." });
  if (MIMES_LEITURA_IA.indexOf(mime) === -1) return resp({ ok: false, erro: "A IA só lê PDF e imagem." });
  if (!b64 || b64.length > PAGAMENTO_LER_MAX_BASE64) return resp({ ok: false, erro: "Arquivo vazio ou grande demais para ler." });
  var bloco = mime === "application/pdf"
    ? { type: "document", source: { type: "base64", media_type: mime, data: b64 } }
    : { type: "image", source: { type: "base64", media_type: mime, data: b64 } };
  var r;
  try { r = chamarClaudeArquivoRaw([bloco, { type: "text", text: instrucaoLerPagamento(tipo) }]); }
  catch (e) { return resp({ ok: false, erro: String(e && e.message || e).slice(0, 200) }); }
  var texto = String((r && r.texto) || "");
  var m = texto.match(/\{[\s\S]*\}/);
  if (!m) return resp({ ok: false, erro: "A IA não devolveu os dados em formato legível." });
  var obj;
  try { obj = JSON.parse(m[0]); } catch (e) { return resp({ ok: false, erro: "A IA devolveu os dados em formato ilegível." }); }
  if (!obj || typeof obj !== "object") return resp({ ok: false, erro: "A IA não devolveu os dados." });
  return resp({ ok: true, dados: obj });
}

// O painel pede o comprovante de volta para imprimir (a equipe leva ao financeiro do cartório). O banco é aberto,
// então o Drive só é lido quando o selo do registro confere.
function pagamentoVer(dados) {
  var casoId = String(dados.casoId || ""), qual = String(dados.qual || "todos");
  if (!/^[A-Za-z0-9_-]{6,40}$/.test(casoId) || (qual !== "todos" && !PAGAMENTO_ROTULO[qual] && !/^c[a-z0-9]{4,16}$/.test(qual))) return resp({ ok: false, erro: "Pedido inválido." });
  var token = firebaseLer("/casos/" + casoId + "/pagamento/token");
  if (!token || !/^[A-Za-z0-9_-]{16,64}$/.test(String(token))) return resp({ ok: false, erro: "Este caso não tem cobrança." });
  var comps = firebaseLer("/cobrancas/" + token + "/meta/comprovantes") || {};
  var chaves = Object.keys(comps).filter(function (k) { return (qual === "todos" || k === qual) && (comps[k] || {}).docKey; }).sort(function (a, b) { return (comps[a].em || 0) - (comps[b].em || 0); });
  if (!chaves.length) return resp({ ok: false, erro: "Ainda não há comprovante desta cobrança." });
  var itens = [], recusados = 0;
  chaves.forEach(function (k) {
    var reg = comps[k], id = extrairIdArquivo(reg.link);
    // O Drive só é lido quando o selo confere: o banco é aberto e um registro forjado poderia apontar para outro arquivo.
    if (!id || !reg.selo || reg.selo !== seloDoArquivo(reg.docKey, id)) { recusados++; return; }
    try { var blob = DriveApp.getFileById(id).getBlob(); itens.push({ mime: String(blob.getContentType() || reg.mime || ""), nome: reg.nome || reg.arquivo || "comprovante", base64: Utilities.base64Encode(blob.getBytes()) }); }
    catch (e) { recusados++; }
  });
  if (!itens.length) return resp({ ok: false, erro: recusados ? "O registro do comprovante não confere, ou o arquivo não está mais no Drive." : "Ainda não há comprovante desta cobrança." });
  // O primeiro vai também nos campos de sempre, para o painel antigo continuar funcionando.
  return resp({ ok: true, itens: itens, recusados: recusados, mime: itens[0].mime, nome: itens[0].nome, base64: itens[0].base64 });
}

// ── Criar minuta doc (via Vercel proxy — retorna resp()) ───────────────────

function criarMinutaDoc(dados) {
  var result = _criarMinutaDocInterno(dados);
  return resp({ ok: true, url: result.url, folderUrl: result.folderUrl, nome: result.nome });
}

function _criarMinutaDocInterno(dados) {
  var nomeCliente = (dados.nome || "Caso").toUpperCase();
  var pastaCliente = getPastaCliente(nomeCliente);

  var nomeDoc = "MINUTA - " + abreviarTipoAto(dados.tipo) + " - " + dados.nome;

  var doc = DocumentApp.create(nomeDoc);
  var docId = doc.getId();
  DriveApp.getFileById(docId).moveTo(pastaCliente);

  var body = doc.getBody();
  body.clear();

  if (dados.minuta) {
    var linhas = dados.minuta.split("\n");
    linhas.forEach(function(linha) {
      if (!linha.trim()) return;
      var textoMd = linha;
      var tipoHeading = 0;
      if (linha.indexOf("# ") === 0) { tipoHeading = 1; textoMd = linha.substring(2).trim(); }
      else if (linha.indexOf("## ") === 0) { tipoHeading = 2; textoMd = linha.substring(3).trim(); }
      else if (linha.indexOf("### ") === 0) { tipoHeading = 3; textoMd = linha.substring(4).trim(); }
      inserirParagrafoFormatado(body, textoMd, tipoHeading);
    });
  }

  doc.saveAndClose();

  var token = ScriptApp.getOAuthToken();
  var comentarios = dados.comentarios || [];
  comentarios.forEach(function(comentario) {
    try {
      UrlFetchApp.fetch(
        "https://www.googleapis.com/drive/v3/files/" + docId + "/comments?fields=id",
        {
          method: "post",
          headers: { "Authorization": "Bearer " + token, "Content-Type": "application/json" },
          payload: JSON.stringify({ content: comentario }),
          muteHttpExceptions: true
        }
      );
    } catch(e) {}
  });

  return {
    url: "https://docs.google.com/document/d/" + docId + "/edit",
    folderUrl: pastaCliente.getUrl(),
    nome: nomeDoc
  };
}

// ── Formatação do documento ────────────────────────────────────────────────

function inserirParagrafoFormatado(body, textoMd, tipoHeading) {
  // Negrito com número ÍMPAR de "**" na linha (a IA abriu e não fechou, ou
  // fechou numa linha diferente — mais fácil de acontecer agora que o negrito
  // é pedido em muito mais lugares, ver FORMATAÇÃO DA MINUTA) nunca pode virar
  // asterisco literal no documento: essa linha perde o negrito (fica só
  // texto normal) em vez de arriscar mostrar "**" pra ela.
  if (((textoMd.match(/\*\*/g) || []).length) % 2 !== 0) textoMd = textoMd.split("**").join("");

  var segmentos = [];
  var regex = /\*\*([^*]+)\*\*/g;
  var lastIndex = 0;
  var match;
  while ((match = regex.exec(textoMd)) !== null) {
    if (match.index > lastIndex) segmentos.push({ t: textoMd.slice(lastIndex, match.index), b: false });
    segmentos.push({ t: match[1], b: true });
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < textoMd.length) segmentos.push({ t: textoMd.slice(lastIndex), b: false });
  if (segmentos.length === 0) segmentos.push({ t: textoMd, b: false });

  var textoLimpo = segmentos.map(function(s) { return s.t; }).join("");
  var para = body.appendParagraph(textoLimpo);
  para.setHeading(DocumentApp.ParagraphHeading.NORMAL);
  para.setLineSpacing(1.15);
  para.setSpacingBefore(0);
  para.setSpacingAfter(0);
  if (tipoHeading === 1) {
    para.setAlignment(DocumentApp.HorizontalAlignment.CENTER);
  } else {
    para.setAlignment(DocumentApp.HorizontalAlignment.JUSTIFY);
  }

  var textEl = para.editAsText();
  if (textoLimpo.length > 0) {
    textEl.setFontFamily(0, textoLimpo.length - 1, "Tahoma");
    textEl.setFontSize(0, textoLimpo.length - 1, 12);
    textEl.setBold(0, textoLimpo.length - 1, false);
  }

  if (tipoHeading > 0 && textoLimpo.length > 0) {
    textEl.setBold(0, textoLimpo.length - 1, true);
  }

  var pos = 0;
  segmentos.forEach(function(seg) {
    if (seg.t.length > 0 && seg.b) {
      textEl.setBold(pos, pos + seg.t.length - 1, true);
    }
    pos += seg.t.length;
  });

  return para;
}

// ── Utilitários ────────────────────────────────────────────────────────────

function resp(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function doGet(e) {
  return resp({ ok: true, status: "Cartório Drive API ativa" });
}

// Minutas e leitura: Anthropic. A auditoria e a Joaninha usam OpenAI.
// Configuração privada nas propriedades do script; não registrar as chaves.
function chamarAnthropicCartorio(opcoes) {
  var props=PropertiesService.getScriptProperties();
  var chave=props.getProperty('ANTHROPIC_API_KEY');
  if(!chave)throw new Error('A chave da Anthropic não está configurada nas propriedades do script.');
  var payload={model:props.getProperty('ANTHROPIC_MODEL')||'claude-sonnet-4-6',max_tokens:opcoes.max_tokens||8000,messages:opcoes.messages};
  if(opcoes.system)payload.system=opcoes.system;
  var r=UrlFetchApp.fetch('https://api.anthropic.com/v1/messages',{method:'post',contentType:'application/json',headers:{'x-api-key':chave,'anthropic-version':'2023-06-01'},payload:JSON.stringify(payload),muteHttpExceptions:true});
  var status=r.getResponseCode();
  if(status<200||status>=300){
    if(status===401||status===403)throw new Error('A Anthropic não aceitou a chave ou a permissão configurada.');
    if(status===429)throw new Error('A Anthropic atingiu um limite de uso. Confira o limite e o saldo dessa conta antes de repetir.');
    throw new Error('A Anthropic não concluiu a solicitação (HTTP '+status+').');
  }
  var d;try{d=JSON.parse(r.getContentText());}catch(_){throw new Error('A Anthropic respondeu em formato inválido.');}
  if(d.error)throw new Error('A Anthropic não concluiu a solicitação.');
  var textos=(d.content||[]).filter(function(b){return b.type==='text';}).map(function(b){return b.text;});
  return {texto:textos.join(''),truncou:d.stop_reason==='max_tokens',recusa:d.stop_reason==='refusal'};
}
function testarAnthropicCartorio() {
  return verificarConexaoAnthropic();
}
function verificarConexaoAnthropic() {
  var r=chamarAnthropicCartorio({max_tokens:256,messages:[{role:'user',content:'Responda brevemente com OK para confirmar esta conexão de teste.'}]});
  Logger.log('Teste com texto fictício: '+JSON.stringify({resposta:r.texto||'',incompleta:!!r.truncou,recusada:!!r.recusa}));
  if(r.recusa)throw new Error('A conexão respondeu, mas o teste foi recusado.');
  if(r.truncou)throw new Error('A conexão respondeu, mas o teste atingiu o limite de saída.');
  if(!String(r.texto||'').trim())throw new Error('A conexão respondeu sem texto visível.');
  Logger.log('Conexão Anthropic confirmada. Nenhum card ou documento foi alterado.');
}
