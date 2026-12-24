import { defineConfig } from 'vite';
import { copyFileSync, mkdirSync, readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Tiny plugin that resolves <%- include('partials/_foo.html') %> at build/dev time.
// Replaces vite-plugin-html with zero extra dependencies.
function htmlPartials() {
  return {
    name: 'html-partials',
    // order:'pre' runs this hook before Vite's parse5 HTML parser sees the file,
    // so <%- include() %> tags are replaced with real HTML before any parsing occurs.
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        return html.replace(/<%- include\('(.+?)'\) %>/g, (_, file) => {
          const abs = path.join(__dirname, file);
          return readFileSync(abs, 'utf-8');
        });
      },
    },
  };
}

// Publish the standalone embedding SDK at a stable /sdk/ path in dev and builds.
function embedSdkAsset() {
  const source = path.resolve(__dirname, 'sdk/litabase-embed.js');
  return {
    name: 'embed-sdk-asset',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url?.split('?')[0] !== '/sdk/litabase-embed.js') return next();
        res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.end(readFileSync(source));
      });
    },
    writeBundle(options) {
      const outDir = options.dir || path.resolve(__dirname, 'dist');
      const target = path.join(outDir, 'sdk', 'litabase-embed.js');
      mkdirSync(path.dirname(target), { recursive: true });
      copyFileSync(source, target);
    },
  };
}

export default defineConfig({
  plugins: [htmlPartials(), embedSdkAsset()],
  server: {
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    rollupOptions: {
      input: {
        main: path.resolve(__dirname, 'index.html'),
        embed: path.resolve(__dirname, 'embed.html'),
      },
    },
  },
});
