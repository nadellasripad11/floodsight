import { defineConfig } from 'vite';
import { handleSeaLevel } from './worker/sea-level.js';

// in dev, answer /api/sea-level the same way the cloudflare worker does
const seaLevelApi = {
  name: 'sea-level-api',
  configureServer(server) {
    server.middlewares.use(async (req, res, next) => {
      if (!req.url.startsWith('/api/sea-level')) return next();
      const r = await handleSeaLevel(new URL(req.url, 'http://localhost'));
      res.statusCode = r.status;
      res.setHeader('content-type', 'application/json');
      res.end(await r.text());
    });
  },
};

export default defineConfig({ plugins: [seaLevelApi] });
