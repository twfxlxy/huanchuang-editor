const fs=require('node:fs');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'..');
const output=path.resolve(process.argv[2]||path.join(root,'..','通用空白版'));
if(process.platform!=='win32'||process.arch!=='x64')throw new Error('请在 Windows x64 的 Node.js 环境构建。');
if(fs.existsSync(output))throw new Error('输出路径已存在，请指定新的空路径，避免覆盖：'+output);
const electronDist=path.dirname(require('electron'));
if(!fs.existsSync(path.join(electronDist,'electron.exe')))throw new Error('未找到已安装的 Windows x64 Electron。请先执行 npm ci。');
for(const item of ['dist/index.html','dist/assets','electron/main.cjs','electron/preload.cjs','electron/work-store.cjs','electron/image-inputs.cjs','electron/products.cjs'])if(!fs.existsSync(path.join(root,item)))throw new Error('缺少构建输入：'+item);
fs.mkdirSync(output,{recursive:true});const copy=spawnSync('robocopy',[electronDist,output,'/E','/R:1','/W:1','/NFL','/NDL','/NJH','/NJS'],{stdio:'inherit',windowsHide:true});if(copy.error||copy.status>=8||copy.status===null)throw new Error('Electron 复制失败：'+(copy.error||copy.status));
fs.renameSync(path.join(output,'electron.exe'),path.join(output,'环创编辑神器.exe'));
// 1.1.0: keep only the Chinese and English Chromium language packs (saves ~46 MB). Chromium falls back to en-US.
const KEEP_LOCALES=new Set(['zh-CN.pak','en-US.pak']);const localeDir=path.join(output,'locales');let removedLocales=0;
for(const name of fs.readdirSync(localeDir))if(name.endsWith('.pak')&&!KEEP_LOCALES.has(name)){fs.unlinkSync(path.join(localeDir,name));removedLocales++;}
for(const name of KEEP_LOCALES)if(!fs.existsSync(path.join(localeDir,name)))throw new Error('缺少语言包：'+name);
console.log(`已删除 ${removedLocales} 个用不到的语言包，保留 zh-CN、en-US`);
const appDir=path.join(output,'resources','app');fs.mkdirSync(appDir,{recursive:true});
// 1.0.1: fs.cpSync crashed natively (no error, negative exit code) with Node 24.14 on a Chinese output path; copy with plain JS instead.
function copyTree(from,to){const st=fs.statSync(from);if(st.isDirectory()){fs.mkdirSync(to,{recursive:false});for(const name of fs.readdirSync(from))copyTree(path.join(from,name),path.join(to,name));}else{if(fs.existsSync(to))throw new Error('输出已存在：'+to);fs.copyFileSync(from,to);}}
for(const item of ['dist','electron','package.json'])copyTree(path.join(root,item),path.join(appDir,item));
console.log('便携目录已生成：'+output);
