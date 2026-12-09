import type { WorkRecord, WorkStore, WorkSummary, WorkWrite } from './types';

const databaseName = 'decor-work-library';
function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open(databaseName,1);
    request.onupgradeneeded=()=>{for(const name of ['summaries','contents','settings'])request.result.createObjectStore(name);};
    request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);request.onblocked=()=>reject(new Error('请关闭其他旧版工作台页面后重试。'));
  });
}
const result = <T>(request:IDBRequest<T>) => new Promise<T>((resolve,reject)=>{request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
async function transaction<T>(names:string[],mode:IDBTransactionMode,fn:(tx:IDBTransaction)=>Promise<T>):Promise<T>{
  const db=await openDatabase();
  try{
    const tx=db.transaction(names,mode),done=new Promise<void>((resolve,reject)=>{tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||new Error('作品保存已取消。'));});
    // Attach rejection handling immediately, including when fn itself fails first.
    void done.catch(()=>{});
    try{const value=await fn(tx);await done;return value;}catch(error){try{tx.abort();}catch{}throw error;}
  }catch(error){if(error instanceof DOMException&&error.name==='QuotaExceededError')throw new Error('浏览器存储空间不足，作品尚未保存。请导出方案备份，或使用桌面版；旧作品不会自动删除。');throw error;}
  finally{db.close();}
}
export function createIndexedDbStore():WorkStore {
  return {
    list:async(includeDeleted=false)=>(await transaction(['summaries'],'readonly',tx=>result<WorkSummary[]>(tx.objectStore('summaries').getAll()))).filter(s=>includeDeleted||!s.deletedAt).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)),
    read:id=>transaction(['summaries','contents'],'readonly',async tx=>{const entry=await result<WorkSummary|undefined>(tx.objectStore('summaries').get(id));if(!entry)return null;const content=await result<string|undefined>(tx.objectStore('contents').get(id));if(typeof content!=='string')throw new Error('作品内容无法读取，请使用导出的方案备份。');return {...entry,content};}),
    write:(input:WorkWrite)=>transaction(['summaries','contents'],'readwrite',async tx=>{
      const store=tx.objectStore('summaries'),previous=await result<WorkSummary|undefined>(store.get(input.id));
      if((previous?.revision||0)!==input.expectedRevision)throw new Error('这份作品已被其他页面更新，请另存为新作品后再打开最新版本。');
      if(previous?.deletedAt)throw new Error('作品已在回收站，请先恢复。');
      const now=new Date().toISOString();const entry:WorkSummary={id:input.id,name:input.name.trim(),createdAt:previous?.createdAt||now,updatedAt:now,thumbnailDataUrl:input.thumbnailDataUrl,widthMm:input.widthMm,heightMm:input.heightMm,placementCount:input.placementCount,revision:(previous?.revision||0)+1};
      store.put(entry,entry.id);tx.objectStore('contents').put(input.content,entry.id);return entry;
    }),
    trash:id=>transaction(['summaries'],'readwrite',async tx=>{const store=tx.objectStore('summaries'),entry=await result<WorkSummary|undefined>(store.get(id));if(!entry)throw new Error('作品不存在。');store.put({...entry,deletedAt:new Date().toISOString(),revision:entry.revision+1},id);}),
    restore:id=>transaction(['summaries'],'readwrite',async tx=>{const store=tx.objectStore('summaries'),entry=await result<WorkSummary|undefined>(store.get(id));if(!entry)throw new Error('作品不存在。');delete entry.deletedAt;store.put({...entry,updatedAt:new Date().toISOString(),revision:entry.revision+1},id);}),
    migrationDone:()=>transaction(['settings'],'readonly',async tx=>(await result(tx.objectStore('settings').get('legacy-autosave-v1')))===true),
    markMigrationDone:()=>transaction(['settings'],'readwrite',async tx=>{tx.objectStore('settings').put(true,'legacy-autosave-v1');}),
  };
}
