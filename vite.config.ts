import { defineConfig, type Plugin } from 'vite';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Inline every emitted JS/CSS asset into index.html and emit ONE *.html file.
 * The result runs from file:// with a plain double click (classic <script>,
 * no module loading, no CORS/no separate asset requests).
 */
function inlineSingleFile(): Plugin {
  return {
    name: 'war-observe-inline-single-file',
    apply: 'build',
    enforce: 'post',
    closeBundle() {
      const outDir = path.resolve(process.cwd(), 'dist-single');
      const htmlPath = path.join(outDir, 'index.html');
      if (!fs.existsSync(htmlPath)) return;
      let html = fs.readFileSync(htmlPath, 'utf8');

      // 1) gather all emitted JS/CSS files
      const jsFiles: string[] = [];
      const cssFiles: string[] = [];
      const walk = (dir: string) => {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
          const p = path.join(dir, e.name);
          if (e.isDirectory()) walk(p);
          else if (e.name.endsWith('.js')) jsFiles.push(p);
          else if (e.name.endsWith('.css')) cssFiles.push(p);
        }
      };
      walk(outDir);

      // NOTE: String.prototype.replace treats "$&", "$1", "$'" etc. in the
      // replacement string specially — minified JS is full of "$" so we never
      // pass code through replace(); we splice with index arithmetic instead.

      // 2) inline the emitted <script src> files (classic script, works on file://)
      const scriptTags = [...html.matchAll(/<script\b[^>]*src="([^"]+)"[^>]*><\/script>/g)];
      let inlinedJs = '';
      let head = html;
      for (const m of scriptTags) {
        const src = m[1];
        const file = path.join(outDir, src.replace(/^\.\//, ''));
        if (fs.existsSync(file)) {
          inlinedJs += `\n/* ---- ${path.basename(file)} ---- */\n` + fs.readFileSync(file, 'utf8') + '\n';
        }
      }
      for (const m of [...scriptTags].reverse()) {
        head = head.slice(0, m.index) + head.slice(m.index + m[0].length);
      }

      // 3) inline stylesheet links
      let inlinedCss = '';
      for (const f of cssFiles) {
        if (!head.includes(path.basename(f))) continue;
        inlinedCss += `\n/* ---- ${path.basename(f)} ---- */\n` + fs.readFileSync(f, 'utf8') + '\n';
      }
      const linkTag = /<link\b[^>]*rel="stylesheet"[^>]*>/g;
      let hm: RegExpExecArray | null;
      while ((hm = linkTag.exec(head))) {
        head = head.slice(0, hm.index) + head.slice(hm.index + hm[0].length);
        linkTag.lastIndex = 0;
      }

      const guard = `<script>
  (function () {
    // Friendly diagnostics: never leave the "INITIALIZING…" placeholder forever.
    window.addEventListener('error', function (e) {
      var boot = document.querySelector('.boot');
      if (boot && !document.querySelector('#btnStart')) {
        boot.innerHTML = '<b style="color:#ff6b6b">Не удалось запустить игру</b><br><br>' +
          '<span style="font-size:12px;line-height:1.6">' +
          String((e && (e.message || e.error)) || 'неизвестная ошибка') + '<br><br>' +
          'Попробуйте Chrome, Edge или Firefox, либо запустите через start-скрипт.' +
          '</span>';
      }
    });
  })();
</script>`;

      // insert CSS + guard right before </head>
      const headIdx = head.indexOf('</head>');
      const cssBlock = inlinedCss ? `<style>${inlinedCss}</style>\n` : '';
      head = head.slice(0, headIdx) + cssBlock + guard + '\n' + head.slice(headIdx);

      // insert the app script right before </body>
      const bodyIdx = head.lastIndexOf('</body>');
      html = head.slice(0, bodyIdx) + `<script>${inlinedJs}</script>\n` + head.slice(bodyIdx);

      // 4) drop the now-unused asset files
      for (const f of [...jsFiles, ...cssFiles]) fs.unlinkSync(f);
      for (const d of ['assets']) {
        const p = path.join(outDir, d);
        if (fs.existsSync(p) && fs.readdirSync(p).length === 0) fs.rmdirSync(p);
      }
      fs.writeFileSync(htmlPath, html);
      console.log(`single-file: index.html ${(html.length / 1024).toFixed(0)} KiB (js+css inlined)`);
    },
  };
}

export default defineConfig({
  /*
   * Two build modes:
   *   vite build                → dist/        (normal build, used by server/launcher)
   *   SINGLE_FILE=1 vite build  → dist-single/  (one self-contained HTML, runs from file://)
   */
  base: './',
  server: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: true,
    allowedHosts: true,
  },
  preview: {
    host: '0.0.0.0',
    allowedHosts: true,
  },
  plugins: process.env.SINGLE_FILE ? [inlineSingleFile()] : [],
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 40000,
    outDir: process.env.SINGLE_FILE ? 'dist-single' : 'dist',
    ...(process.env.SINGLE_FILE
      ? {
          assetsInlineLimit: 100_000_000,
          cssCodeSplit: false,
          modulePreload: false,
          rollupOptions: {
            output: {
              format: 'iife',
              entryFileNames: 'app.js',
            },
          },
        }
      : {}),
  },
});
