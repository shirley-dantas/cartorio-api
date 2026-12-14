const acessoOperacional = require("../lib/acesso-operacional");
const https = require("https");
const { ATOS_SECUNDARIOS } = require("../lib/tipos-de-ato");

const DRIVE_URL = "https://script.google.com/macros/s/AKfycbz6NoiizP5ThvPWZ1ZZ_HAvJworawPrmfzCAXyCfY2n9oB8Qx4oFfYw0trGgm5liXHY/exec";

function dispararAppsScript(payload) {
  // Retorna uma Promise que resolve assim que o pedido foi TOTALMENTE
  // enviado (não quando a resposta chega — o Apps Script demora dezenas de
  // segundos para responder, e essa função do Vercel só tem 10s de limite).
  // Isso é essencial: a função do Vercel pode ser encerrada assim que
  // respondemos ao navegador, o que antes cortava o envio pela metade
  // (fire-and-forget sem aguardar nada) e deixava a geração travada de forma
  // imprevisível. Aguardamos só o suficiente para garantir que os dados
  // saíram — o Apps Script continua processando em segundo plano no Google.
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(payload);
    const u = new URL(DRIVE_URL);
    const options = {
      hostname: u.hostname,
      path: u.pathname + u.search,
      method: "POST",
      headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) }
    };
    const req = https.request(options);
    req.on("error", reject);
    req.setTimeout(8000, () => req.destroy(new Error('Não consegui confirmar o envio ao Google.')));
    req.on("finish", () => { req.setTimeout(0); resolve(); }); // dados totalmente enviados ao socket
    req.write(body);
    req.end();
  });
}

module.exports = async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "POST") return res.status(405).json({ ok: false, erro: "Método não permitido" });
  if (!await acessoOperacional.autorizar(req, res)) return;

  let dados;
  try { dados = typeof req.body === "string" ? JSON.parse(req.body) : req.body; }
  catch { return res.status(400).json({ ok: false, erro: "JSON inválido" }); }

  if(!dados || typeof dados !== 'object' || Array.isArray(dados)) return res.status(400).json({ok:false,erro:'Pedido inválido.'});
  if(dados.solicitacaoId !== undefined && !/^[a-zA-Z0-9_-]{16,100}$/.test(dados.solicitacaoId)) return res.status(400).json({ok:false,erro:'Identificador de execução inválido.'});
  if(dados.casoId !== undefined && !/^[-_a-zA-Z0-9]{1,180}$/.test(dados.casoId)) return res.status(400).json({ok:false,erro:'Identificador do caso inválido.'});
  const jobId = dados.solicitacaoId ? 'joaninha-'+dados.solicitacaoId : Date.now() + "-" + Math.random().toString(36).slice(2, 8);

  try { await dispararAppsScript({
    acao: "gerar-e-criar-minuta",
      ...acessoOperacional.camposDrive(),
    jobId,
    casoId: dados.casoId || '',
    nome: dados.nome,
    tipo: dados.tipo,
    obs: dados.obs,
    documentos: dados.documentos,
    instrucao: dados.instrucao || "",
    // Não assume "digital": o painel já garante que só chama isto com a
    // modalidade escolhida (ver gerarAnalise/gerarReeditar no index.html); sem
    // ela, o Apps Script recusa gerar em vez de adivinhar a abertura errada.
    modalidade: dados.modalidade || "",
    avisosDocumentos: dados.avisosDocumentos || "",
    // Reeditar sem anexo manual: o link do Doc já gerado do caso, para o Apps
    // Script buscar sozinho o texto ATUAL dele como MINUTA ATUAL (ver
    // gerarReeditar no index.html). Vazio quando ela anexou a minuta na mão
    // (o texto já vem embutido em `documentos`) ou quando o caso ainda não
    // tem nenhuma minuta gerada.
    minutaAtualUrl: dados.minutaAtualUrl || "",
    // Filtra contra a lista fechada (lib/tipos-de-ato.js) — o painel só deixa
    // marcar um destes pelo checkbox, mas isso é defesa contra um cliente
    // desatualizado ou uma chamada direta, não desconfiança dela.
    atosSecundarios: (Array.isArray(dados.atosSecundarios) ? dados.atosSecundarios : []).filter(a => ATOS_SECUNDARIOS.includes(a))
  }); } catch (_) {
    return res.status(502).json({ok:false,jobId,erro:'Não consegui confirmar o envio ao Google. Confira o acompanhamento antes de repetir a geração.'});
  }

  return res.status(200).json({ ok: true, jobId });
};
