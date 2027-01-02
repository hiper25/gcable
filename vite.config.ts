import { defineConfig, type Plugin } from 'vite';
import vue from '@vitejs/plugin-vue';
import path from 'node:path';
import fs from 'node:fs';
import zlib from 'node:zlib';

// Keep only gzipped epg.xml.gz in Git (public/exports/epg.xml.gz),
// and materialize plain dist/exports/epg.xml during build for legacy IPTV players.
function materializePlainEpg(): Plugin {
  let outDir = path.resolve(__dirname, 'dist');
  return {
    name: 'materialize-plain-epg',
    configResolved(cfg) {
      outDir = path.resolve(cfg.root, cfg.build.outDir);
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const urlPath = (req.url || '/').split('?')[0];
        if (urlPath === '/exports/epg.xml') {
          const gz = path.resolve(__dirname, 'public/exports/epg.xml.gz');
          if (fs.existsSync(gz)) {
            res.setHeader('Content-Type', 'application/xml; charset=utf-8');
            fs.createReadStream(gz).pipe(zlib.createGunzip()).pipe(res);
            return;
          }
        }
        next();
      });
    },
    closeBundle() {
      const gz = path.join(outDir, 'exports/epg.xml.gz');
      const plain = path.join(outDir, 'exports/epg.xml');
      if (fs.existsSync(gz)) {
        const raw = zlib.gunzipSync(fs.readFileSync(gz));
        fs.writeFileSync(plain, raw);
      }
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [vue(), materializePlainEpg()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    assetsDir: 'assets',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks: {
          pinyin: ['pinyin-pro'],
        },
      },
    },
  },
});
