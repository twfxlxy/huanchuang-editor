const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const MAX_CONTENT = 256 * 1024 * 1024;
const idPattern = /^[a-zA-Z0-9_-]{1,80}$/;
function checkId(id) { if (typeof id !== 'string' || !idPattern.test(id)) throw new Error('作品编号无效。'); return id; }
function validate(input) {
  checkId(input?.id);
  if (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0) throw new Error('作品版本无效。');
  if (typeof input.name !== 'string' || !input.name.trim() || input.name.length > 120) throw new Error('作品名称需为 1–120 字。');
  if (typeof input.content !== 'string' || Buffer.byteLength(input.content, 'utf8') > MAX_CONTENT) throw new Error('作品超过 256 MB，请导出备份并拆分作品。');
  try { JSON.parse(input.content); } catch { throw new Error('作品内容不是有效 JSON。'); }
  if (typeof input.thumbnailDataUrl !== 'string' || input.thumbnailDataUrl.length > 2 * 1024 * 1024 || !/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(input.thumbnailDataUrl)) throw new Error('作品缩略图无效。');
  for (const key of ['widthMm', 'heightMm']) if (!Number.isFinite(input[key]) || input[key] <= 0) throw new Error('作品尺寸无效。');
  if (!Number.isSafeInteger(input.placementCount) || input.placementCount < 0) throw new Error('作品素材数量无效。');
}
async function atomicWrite(target, value) {
  const temporary = `${target}.${crypto.randomUUID()}.tmp`;
  try { await fs.writeFile(temporary, value, { flag: 'wx' }); await fs.rename(temporary, target); }
  finally { await fs.unlink(temporary).catch(() => {}); }
}
/** Metadata points to an immutable content revision: failed metadata writes keep the old work usable. */
function createWorkStore(directory) {
  let queue = Promise.resolve();
  const serial = fn => { const next=queue.catch(()=>{}).then(fn);queue=next;return next; };
  const entryDir = id => path.join(directory, checkId(id));
  async function metadata(id) { checkId(id);try { return JSON.parse(await fs.readFile(path.join(entryDir(id),'meta.json'),'utf8')); } catch (e) { if(e.code==='ENOENT')return null;throw new Error(`作品 ${id} 的索引无法读取，请保留本地数据并使用导出的方案备份。`); } }
  const clean = meta => {const {contentFile,...summary}=meta;return summary;};
  return {
    list(includeDeleted=false) {return serial(async()=>{
      await fs.mkdir(directory,{recursive:true});
      const entries=await fs.readdir(directory,{withFileTypes:true}), result=[];
      for(const entry of entries){if(!entry.isDirectory()||entry.isSymbolicLink()||!idPattern.test(entry.name))continue;const item=await metadata(entry.name);if(item&&(!item.deletedAt||includeDeleted))result.push(clean(item));}
      return result.sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
    });},
    read(id) {return serial(async()=>{
      const meta=await metadata(id);if(!meta)return null;
      if(!/^content-[a-f0-9-]+\.json$/.test(meta.contentFile))throw new Error('作品数据索引无效。');
      const target=path.join(entryDir(id),meta.contentFile),stat=await fs.lstat(target);
      if(!stat.isFile()||stat.isSymbolicLink()||stat.size>MAX_CONTENT)throw new Error('作品文件无效或过大。');
      return {...clean(meta),content:await fs.readFile(target,'utf8')};
    });},
    write(input) {return serial(async()=>{
      validate(input);const previous=await metadata(input.id);
      if((previous?.revision||0)!==input.expectedRevision)throw new Error('这份作品已被另一窗口更新。请保留当前编辑，另存为新作品后再打开最新版本。');
      if(previous?.deletedAt)throw new Error('这份作品已在回收站，请先恢复或另存为新作品。');
      const dir=entryDir(input.id);await fs.mkdir(dir,{recursive:true});const contentFile=`content-${crypto.randomUUID()}.json`,now=new Date().toISOString();
      const meta={id:input.id,name:input.name.trim(),createdAt:previous?.createdAt||now,updatedAt:now,thumbnailDataUrl:input.thumbnailDataUrl,widthMm:input.widthMm,heightMm:input.heightMm,placementCount:input.placementCount,revision:(previous?.revision||0)+1,contentFile};
      await atomicWrite(path.join(dir,contentFile),input.content);
      try{await atomicWrite(path.join(dir,'meta.json'),JSON.stringify(meta));}catch(error){await fs.unlink(path.join(dir,contentFile)).catch(()=>{});throw error;}
      if(previous?.contentFile)await fs.unlink(path.join(dir,previous.contentFile)).catch(()=>{});
      return clean(meta);
    });},
    trash(id) {return serial(async()=>{const meta=await metadata(id);if(!meta)throw new Error('作品不存在。');if(meta.deletedAt)return;meta.deletedAt=new Date().toISOString();meta.revision++;await atomicWrite(path.join(entryDir(id),'meta.json'),JSON.stringify(meta));});},
    restore(id) {return serial(async()=>{const meta=await metadata(id);if(!meta)throw new Error('作品不存在。');delete meta.deletedAt;meta.updatedAt=new Date().toISOString();meta.revision++;await atomicWrite(path.join(entryDir(id),'meta.json'),JSON.stringify(meta));});},
    async migrationDone(){try{return JSON.parse(await fs.readFile(path.join(directory,'legacy-migration.json'),'utf8')).done===true;}catch(e){if(e.code==='ENOENT')return false;throw e;}},
    markMigrationDone(){return serial(async()=>{await fs.mkdir(directory,{recursive:true});await atomicWrite(path.join(directory,'legacy-migration.json'),JSON.stringify({done:true,at:new Date().toISOString()}));});},
    flush(){return queue;},
  };
}
module.exports={createWorkStore};
