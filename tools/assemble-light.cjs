// 组装轻量版程序文件目录；默认保持环创版旧用法，可切换手抄报版。
// 用法：node 组装轻量版.cjs <源码目录> <外壳编译输出目录> <输出目录> [--variant decor|handcopy] [--name 名称] [--version 版本]
const fs = require('node:fs');
const path = require('node:path');
const [source, hostOut, out, ...rest] = process.argv.slice(2);
if (!source || !hostOut || !out) throw new Error('用法：node 组装轻量版.cjs <源码目录> <外壳编译输出目录> <输出目录> [--variant decor|handcopy] [--name 名称] [--version 版本]');
const options = { variant: 'decor' };
for (let i = 0; i < rest.length; i++) {
  if (['--variant', '--name', '--version'].includes(rest[i])) options[rest[i].slice(2)] = rest[++i];
  else throw new Error('未知参数：' + rest[i]);
}
if (!['decor', 'handcopy'].includes(options.variant)) throw new Error('--variant 只能是 decor 或 handcopy');
const name = options.name || (options.variant === 'handcopy' ? '手抄报编辑神器' : '环创编辑神器');
const version = options.version || JSON.parse(fs.readFileSync(path.join(source, 'package.json'), 'utf8')).version;
if (fs.existsSync(out)) throw new Error('输出已存在，请换一个新名字：' + out);
const variantDist = path.join(source, 'dist', options.variant);
const dist = fs.existsSync(path.join(variantDist, 'index.html')) ? variantDist : path.join(source, 'dist');
for (const f of [path.join(dist, 'index.html'), path.join(hostOut, 'HuanChuangHost.exe'), path.join(hostOut, 'Microsoft.Web.WebView2.Core.dll'), path.join(hostOut, 'Microsoft.Web.WebView2.WinForms.dll')])
  if (!fs.existsSync(f)) throw new Error('缺少：' + f);
function find(dir, wanted) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isFile() && entry.name.toLowerCase() === wanted.toLowerCase()) return file;
    if (entry.isDirectory()) { const hit = find(file, wanted); if (hit) return hit; }
  }
  return null;
}
const loaderCandidates = [path.join(hostOut, 'WebView2Loader.dll'), path.join(hostOut, 'runtimes', 'win-x64', 'native', 'WebView2Loader.dll')];
const loader = loaderCandidates.find(file => fs.existsSync(file)) || find(hostOut, 'WebView2Loader.dll');
if (!loader) throw new Error('缺少 WebView2Loader.dll（x64）');
function copyTree(from, to) {
  const stat = fs.statSync(from);
  if (stat.isDirectory()) {
    fs.mkdirSync(to, { recursive: true });
    for (const entry of fs.readdirSync(from)) copyTree(path.join(from, entry), path.join(to, entry));
  } else {
    if (fs.existsSync(to)) throw new Error('输出已存在：' + to);
    fs.copyFileSync(from, to);
  }
}
const programFiles = path.join(out, '程序文件');
fs.mkdirSync(programFiles, { recursive: true });
fs.copyFileSync(path.join(hostOut, 'HuanChuangHost.exe'), path.join(programFiles, `${name}.exe`));
for (const dll of ['Microsoft.Web.WebView2.Core.dll', 'Microsoft.Web.WebView2.WinForms.dll']) fs.copyFileSync(path.join(hostOut, dll), path.join(programFiles, dll));
fs.copyFileSync(loader, path.join(programFiles, 'WebView2Loader.dll'));
copyTree(dist, path.join(programFiles, 'app'));
fs.writeFileSync(path.join(programFiles, '版本.txt'), `${name} 轻量版 ${version}\r\n使用 Windows 自带的 Microsoft Edge WebView2。\r\n`, 'utf8');
function size(dir) {
  let bytes = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    bytes += entry.isDirectory() ? size(file) : fs.statSync(file).size;
  }
  return bytes;
}
console.log(`LIGHT-OK ${out}  程序文件 ${(size(programFiles) / 1048576).toFixed(1)} MB  ${name} ${version}`);
console.log('文件：' + fs.readdirSync(programFiles).join('  '));
