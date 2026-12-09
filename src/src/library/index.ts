import type { Project } from '../core/contracts';
import { parseProject, serializeProject } from '../core/serialization';
import type { WorkStore, WorkSummary } from './types';
import { createIndexedDbStore } from './indexed-db';
import { renderWorkThumbnail, verifyWorkImages } from './thumbnail';
export type { WorkSummary, WorkRecord, WorkWrite, WorkStore } from './types';

export function createLibrary(store?:WorkStore){
  const bridge=typeof window==='undefined'?undefined:window.desktop;
  const persistence=store||(bridge?.listWorks?{
    list:(includeDeleted=false)=>bridge.listWorks(includeDeleted),read:(id:string)=>bridge.readWork(id),write:bridge.writeWork,
    trash:bridge.trashWork,restore:bridge.restoreWork,migrationDone:bridge.workMigrationDone,markMigrationDone:bridge.markWorkMigrationDone,
  } satisfies WorkStore:createIndexedDbStore());
  async function open(id:string){const record=await persistence.read(id);if(!record)throw new Error('作品不存在。');if(record.deletedAt)throw new Error('作品在回收站，请先恢复。');const parsed=parseProject(record.content);if(!parsed.ok)throw new Error(`作品无法打开：${parsed.errors.join('；')}`);await verifyWorkImages(parsed.project);const {content,...entry}=record;return {entry,project:parsed.project};}
  async function save(project:Project,entry?:WorkSummary){const content=serializeProject(project);const thumbnailDataUrl=await renderWorkThumbnail(project);return persistence.write({id:entry?.id||crypto.randomUUID(),expectedRevision:entry?.revision||0,name:project.name.trim().slice(0,120)||'未命名作品',content,thumbnailDataUrl,widthMm:project.surface.widthMm,heightMm:project.surface.heightMm,placementCount:project.placements.length});}
  return {
    list:({includeDeleted=false}:{includeDeleted?:boolean}={})=>persistence.list(includeDeleted),open,save,
    create:(project:Project)=>save(project),
    rename:async(id:string,name:string)=>{if(!name.trim()||name.trim().length>120)throw new Error('作品名称需为 1–120 字。');const {entry,project}=await open(id);return save({...project,name:name.trim()},entry);},
    duplicate:async(id:string)=>{const {project}=await open(id);return save({...project,name:`${project.name.slice(0,115)} 副本`});},
    trash:(id:string)=>persistence.trash(id),restore:(id:string)=>persistence.restore(id),
    async migrateLegacy(load:()=>Promise<string|null>):Promise<WorkSummary|null>{
      if(await persistence.migrationDone())return null;
      const id='legacy-autosave-v1',existing=await persistence.read(id);
      if(existing){await persistence.markMigrationDone();return null;}
      const content=await load();if(!content){await persistence.markMigrationDone();return null;}
      const parsed=parseProject(content);if(!parsed.ok)throw new Error('旧草稿无法迁入作品库，原草稿已保留。可打开自己的方案备份。');await verifyWorkImages(parsed.project);
      const p=parsed.project,entry=await persistence.write({id,expectedRevision:0,name:p.name||'恢复的旧草稿',content:serializeProject(p),thumbnailDataUrl:await renderWorkThumbnail(p),widthMm:p.surface.widthMm,heightMm:p.surface.heightMm,placementCount:p.placements.length});
      await persistence.markMigrationDone();return entry;
    },
  };
}
export type WorkLibrary=ReturnType<typeof createLibrary>;
export {createWorkSession} from './session';
