const API = require('../lib/central-prime-api');
const mcp = require('../lib/central-prime-mcp');

const PROJETO = 'central-prime-teste';
const BANCO = 'https://central-prime-teste-default-rtdb.firebaseio.com';

module.exports = (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (process.env.CENTRAL_PRIME_DB_URL !== BANCO || !process.env.CENTRAL_PRIME_FIREBASE_API_KEY) {
    return res.status(503).json({ mensagem: 'A conta técnica e o Firebase de teste ainda precisam ser configurados.' });
  }
  if (req.query?.rota === 'configuracao') {
    if (req.method !== 'GET') return res.status(405).end();
    const dominio = process.env.VERCEL_BRANCH_URL;
    const enderecoPlugin = /^[a-z0-9-]+\.vercel\.app$/i.test(dominio || '') ? 'https://' + dominio + '/mcp/central-prime' : '';
    return res.status(200).json({
      enderecoPlugin,
      projectId: PROJETO,
      authDomain: PROJETO + '.firebaseapp.com',
      databaseURL: BANCO,
      apiKey: process.env.CENTRAL_PRIME_FIREBASE_API_KEY
    });
  }
  if (req.query?.rota === 'central-prime') return API(req, res);
  if (req.query?.rota === 'central-prime-mcp' || req.query?.rota === 'central-prime-mcp-metadata') return mcp(req, res);
  return res.status(404).end();
};
