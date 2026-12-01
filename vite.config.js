import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import fs from 'node:fs';
import path from 'node:path';

// Dev-only image gallery at /gallery: the proof shots in docs/ and the reference photos in refs/, with credits.
// Without it, a folder URL like /refs/ falls back to the app's index.html instead of showing the images.
function gallery() {
  const root = process.cwd();
  const list = (dir) => {
    const out = [];
    const walk = (d) => { if (!fs.existsSync(d)) return; for (const f of fs.readdirSync(d).sort()) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walk(p); else if (/\.(jpe?g|png|webp)$/i.test(f)) out.push(path.relative(root, p).split(path.sep).join('/')); } };
    walk(path.join(root, dir)); return out;
  };
  const credits = () => {
    const m = {}; const f = path.join(root, 'refs/CREDITS.md'); if (!fs.existsSync(f)) return m;
    for (const line of fs.readFileSync(f, 'utf8').split('\n')) { const c = line.split('|').map((s) => s.trim()); if (c.length > 6 && /\.(jpe?g|png|webp)$/i.test(c[1])) m['refs/' + c[1]] = `${c[2]} · ${c[3]} · ${c[4]}`; }
    return m;
  };
  const esc = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
  const page = () => {
    const cr = credits();
    const section = (title, files) => `<h2>${title}</h2><div class="grid">${files.map((f) => `<figure><a href="/${encodeURI(f)}" target="_blank"><img loading="lazy" src="/${encodeURI(f)}"></a><figcaption>${esc(f)}${cr[f] ? `<br><span>${esc(cr[f])}</span>` : ''}</figcaption></figure>`).join('')}</div>`;
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Voyage · images</title><style>
      body{margin:0;padding:28px 36px;background:#14110f;color:#eee6da;font:14px/1.5 -apple-system,Helvetica,Arial,sans-serif}
      h1{font:400 30px Georgia,serif;letter-spacing:.12em;margin:0 0 4px} h2{font:400 18px Georgia,serif;margin:30px 0 12px;color:#d9b98a}
      a.back{color:#d9b98a} .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(360px,1fr));gap:16px}
      figure{margin:0;background:#1e1a17;border-radius:6px;overflow:hidden} img{width:100%;display:block}
      figcaption{padding:8px 10px;font-size:12px;color:#bdb3a6;word-break:break-all} figcaption span{color:#8f867b}
    </style></head><body><h1>VOYAGE · IMAGES</h1><a class="back" href="/">← back to the voyage</a>
    ${section('Proof shots (docs/)', list('docs'))}${section('Reference photos (refs/)', list('refs'))}</body></html>`;
  };
  return {
    name: 'voyage-gallery', apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const u = (req.url || '').split('?')[0];
        if (u === '/gallery' || u === '/gallery/' || u === '/docs/' || u === '/refs/') { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(page()); return; }
        next();
      });
    },
  };
}

export default defineConfig({ plugins: [viteSingleFile(), gallery()], build: { target: 'es2022' } });
