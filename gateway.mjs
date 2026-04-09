import { ApiPromise, WsProvider } from '@polkadot/api';
import { ContractPromise } from '@polkadot/api-contract';
import express from 'express';
import mime from 'mime-types';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const metadata = require('./metadata.json');

const WS_ENDPOINT = 'wss://ws.azero.dev';
const CONTRACT_ADDRESS = '5HYjvNCuYxMYUz2wg9z2qMRQ5kWKfcRfymZ53iHycnN5q3QR';
const PORT = 3000;

const cache = new Map();
let api, contract;

async function init() {
  console.log('Connecting to Aleph Zero mainnet...');
  const provider = new WsProvider(WS_ENDPOINT);
  api = await ApiPromise.create({ provider });
  contract = new ContractPromise(api, metadata, CONTRACT_ADDRESS);
  console.log('Connected. Gateway ready.');
}

async function fetchFile(filename) {
  if (cache.has(filename)) return cache.get(filename);

  const countResult = await contract.query.getChunkCount(
    CONTRACT_ADDRESS,
    { gasLimit: api.registry.createType('WeightV2', { refTime: 10_000_000_000n, proofSize: 1_000_000n }) },
    filename
  );

  const totalChunks = countResult.output?.toJSON()?.ok;
  if (totalChunks == null) return null;

  console.log(`  fetching ${filename} (${totalChunks} chunks)...`);

  const chunkPromises = [];
  for (let i = 0; i < totalChunks; i++) {
    chunkPromises.push(
      contract.query.getChunk(
        CONTRACT_ADDRESS,
        { gasLimit: api.registry.createType('WeightV2', { refTime: 10_000_000_000n, proofSize: 1_000_000n }) },
        filename, i
      )
    );
  }

  const results = await Promise.all(chunkPromises);
  const buffers = results.map(r => {
    const bytes = r.output?.toJSON()?.ok;
    if (!bytes) return Buffer.alloc(0);
    if (typeof bytes === 'string') {
      return Buffer.from(bytes.replace('0x', ''), 'hex');
    }
    return Buffer.from(bytes);
  });

  const full = Buffer.concat(buffers);
  cache.set(filename, full);
  return full;
}

async function start() {
  await init();

  const app = express();

  app.get('*', async (req, res) => {
    let path = req.path === '/' ? 'index.html' : req.path.replace(/^\//, '');

    try {
      console.log(`GET ${path}`);
      let file = await fetchFile(path);

      if (!file) {
        file = await fetchFile('index.html');
        if (!file) return res.status(404).send('Not found');
        path = 'index.html';
      }

      const mimeType = mime.lookup(path) || 'application/octet-stream';
      res.setHeader('Content-Type', mimeType);
      res.send(file);
    } catch (err) {
      console.error(err);
      res.status(500).send('Error fetching from chain');
    }
  });

  app.listen(PORT, () => {
    console.log(`\nGateway running at http://localhost:${PORT}`);
  });
}

start().catch(console.error);
