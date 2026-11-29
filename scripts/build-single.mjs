// 把 index.html 和 src/*.js 打包成一个可以单独分享的 HTML 文件: dist/paper-plane-simulator.html
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
let html = readFileSync(join(root, 'index.html'), 'utf8');
for (const f of ['physics', 'ui']) {
  const js = readFileSync(join(root, 'src', f + '.js'), 'utf8');
  html = html.replace(`<script src="src/${f}.js"></script>`, () => `<script>\n${js}\n</script>`);
}
mkdirSync(join(root, 'dist'), { recursive: true });
writeFileSync(join(root, 'dist', 'paper-plane-simulator.html'), html);
console.log('dist/paper-plane-simulator.html', (html.length / 1024).toFixed(0) + ' KB');
