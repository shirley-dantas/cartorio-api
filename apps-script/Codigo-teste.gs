// Código.gs da cópia Cartório Drive — Teste.
// Ensaio com texto fixo do caminho Google Docs → Firebase. Só execute testarMinutaDrive.
const FIREBASE_URL = "https://central-prime-teste-default-rtdb.firebaseio.com";
const NOME_PASTA_MINUTAS = "Minutas de teste";
const CONFIGURACAO_TESTE = "https://cartorio-api-git-teste-central-pr-483ba9-cartorio-20-s-projects.vercel.app/api/configuracao";
const CASO_TESTE = "inventario-ficticio-alfa";
const JOB_TESTE = "ensaio-drive-inventario-alfa";
const NOME_CASO_TESTE = "Inventário Alfa - caso fictício";
let pastaRaizTeste;

function firebaseConfigOperacional() {
  const senha = PropertiesService.getScriptProperties().getProperty("CENTRAL_PRIME_TESTE_SENHA");
  if (!senha) throw new Error("Adicione CENTRAL_PRIME_TESTE_SENHA nas propriedades da cópia.");
  const r = UrlFetchApp.fetch(CONFIGURACAO_TESTE, { muteHttpExceptions: true, followRedirects: false });
  if (r.getResponseCode() !== 200) throw new Error("O painel de teste não devolveu a configuração.");
  const conf = JSON.parse(r.getContentText());
  if (conf.projectId !== "central-prime-teste" || conf.databaseURL !== FIREBASE_URL || !conf.apiKey) {
    throw new Error("A configuração recebida não é a do Firebase de teste.");
  }
  return { apiKey: conf.apiKey, email: "servico-prime-teste@example.com", senha: senha };
}

function conferirRespostaTeste(resposta, etapa) {
  if (resposta.getResponseCode() !== 200) throw new Error(etapa + ": Firebase de teste respondeu HTTP " + resposta.getResponseCode() + ".");
  return JSON.parse(resposta.getContentText());
}

function testarMinutaDrive() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) throw new Error("Já existe um teste em execução.");
  try {
    const cfg = firebaseConfigOperacional();
    const token = firebaseTokenOperacional(cfg);
    function banco(caminho, metodo, dados) {
      const opcoes = { method: metodo, muteHttpExceptions: true, followRedirects: false };
      if (dados !== undefined) {
        opcoes.contentType = "application/json";
        opcoes.payload = JSON.stringify(dados);
      }
      return UrlFetchApp.fetch(firebaseUrlOperacional(caminho, token), opcoes);
    }
    const caminhoCaso = "/casos/" + CASO_TESTE;
    const caminhoJob = "/jobs/" + JOB_TESTE;
    const caso = conferirRespostaTeste(banco(caminhoCaso, "get"), "Leitura do Inventário Alfa");
    if (!caso || caso.id !== CASO_TESTE || !/caso fictício/i.test(caso.nome || "")) {
      throw new Error("O caso fictício não foi encontrado.");
    }
    const anterior = conferirRespostaTeste(banco(caminhoJob, "get"), "Leitura do job de teste");
    let resultado = anterior;
    if (!resultado || resultado.fonte !== "ensaio-drive" || !/^https:\/\/docs\.google\.com\/document\/d\/[\w-]+\/edit$/.test(resultado.docUrl || "")) {
      conferirRespostaTeste(banco(caminhoJob, "put", { status: "running", fonte: "ensaio-drive" }), "Abertura do job de teste");
      const props = PropertiesService.getScriptProperties();
      const pastaId = props.getProperty("CENTRAL_PRIME_TESTE_PASTA_ID");
      pastaRaizTeste = pastaId ? DriveApp.getFolderById(pastaId) : DriveApp.createFolder("Cartório Drive — Teste Central Prime");
      if (!pastaId) props.setProperty("CENTRAL_PRIME_TESTE_PASTA_ID", pastaRaizTeste.getId());
      const doc = _criarMinutaDocInterno({
        nome: NOME_CASO_TESTE,
        tipo: "Inventário",
        minuta: "# MINUTA FICTÍCIA — CENTRAL PRIME TESTE\nEste documento é apenas uma amostra de homologação, sem valor notarial.",
        comentarios: []
      });
      resultado = { status: "gravado", ok: true, fonte: "ensaio-drive", docUrl: doc.url, folderUrl: doc.folderUrl, docNome: doc.nome };
      conferirRespostaTeste(banco(caminhoJob, "put", resultado), "Registro do documento de teste");
    }
    conferirRespostaTeste(banco(caminhoCaso, "patch", { docUrl: resultado.docUrl, driveUrl: resultado.folderUrl }), "Gravação do link no caso fictício");
    conferirRespostaTeste(banco(caminhoJob, "put", Object.assign({}, resultado, { status: "done" })), "Conclusão do job de teste");
    Logger.log("Teste concluído. O link foi gravado no Inventário Alfa: " + resultado.docUrl);
  } finally {
    lock.releaseLock();
  }
}

function firebaseIdentidadeOperacional(cfg, acao, dados) {
  var resposta = UrlFetchApp.fetch("https://identitytoolkit.googleapis.com/v1/accounts:" + acao + "?key=" + encodeURIComponent(cfg.apiKey), {
    method: "post", contentType: "application/json", payload: JSON.stringify(dados), muteHttpExceptions: true, followRedirects: false
  });
  if (resposta.getResponseCode() !== 200) return null;
  return JSON.parse(resposta.getContentText());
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

function getPastaMinutasIA() {
  const pastaRaiz = pastaRaizTeste;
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
    folderUrl: "https://drive.google.com/drive/folders/" + pastaCliente.getId(),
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
