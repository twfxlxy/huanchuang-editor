import type { Project } from '../core/contracts';
import type { WorkSummary } from './types';
import type { WorkLibrary } from './index';

/** One session owns one library entry. Flush errors retain pending edits for retry. */
export function createWorkSession(options:{library:Pick<WorkLibrary,'save'>;onStatus?:(status:'dirty'|'saving'|'saved'|'error',entry?:WorkSummary)=>void;onError?:(error:Error)=>void;delayMs?:number}){
  let entry:WorkSummary|undefined,pending:Project|undefined,timer:ReturnType<typeof setTimeout>|undefined,queue=Promise.resolve<WorkSummary|undefined>(undefined),saving=false;
  const clear=()=>{if(timer!==undefined)clearTimeout(timer);timer=undefined;};
  function flush():Promise<WorkSummary|undefined>{
    clear();queue=queue.catch(()=>undefined).then(async()=>{
      while(pending){const project=pending;pending=undefined;saving=true;options.onStatus?.('saving',entry);
        try{entry=await options.library.save(project,entry);options.onStatus?.('saved',entry);}
        catch(error){if(!pending)pending=project;const failure=error instanceof Error?error:new Error(String(error));options.onStatus?.('error',entry);options.onError?.(failure);throw failure;}
        finally{saving=false;}
      }return entry;
    });return queue;
  }
  return {
    get currentId(){return entry?.id;},get currentEntry(){return entry;},get dirty(){return !!pending||saving;},
    bind(value?:WorkSummary){if(pending||saving)throw new Error('当前作品尚未保存，请先重试保存再切换。');clear();entry=value;},
    schedule(project:Project){pending=project;options.onStatus?.('dirty',entry);clear();timer=setTimeout(()=>{void flush().catch(()=>{});},options.delayMs??900);},
    flush,
  };
}
