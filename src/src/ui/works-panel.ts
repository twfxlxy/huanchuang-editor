import type { WorkSummary } from '../library/types';
import './works-panel.css';

export interface WorksPanelOptions {
  entries: WorkSummary[];
  onOpen:(id:string)=>void|Promise<void>;
  onRename:(id:string,name:string)=>void|Promise<void>;
  onDuplicate:(id:string)=>void|Promise<void>;
  onTrash:(id:string)=>void|Promise<void>;
  onRestore:(id:string)=>void|Promise<void>;
  onNew:()=>void|Promise<void>;
  notify?:(message:string)=>void;
}
const element=<K extends keyof HTMLElementTagNameMap>(tag:K,cls='',text='')=>{const el=document.createElement(tag);el.className=cls;el.textContent=text;return el;};
export function renderWorksPanel(host:HTMLElement,options:WorksPanelOptions):void {
  let trash=false,query='',busy=false;host.replaceChildren();host.classList.add('works-host');
  const header=element('div','works-heading'),title=element('div');title.append(element('p','works-eyebrow','留住每一次好想法'),element('h1','','我的作品'),element('p','works-intro','之前做过的布置，都从这里继续。'));header.append(title);
  const newButton=element('button','btn primary','新建作品');newButton.dataset.testid='works-new';newButton.onclick=()=>{if(!busy)void Promise.resolve(options.onNew()).catch(error=>options.notify?.(error instanceof Error?error.message:String(error)));};header.append(newButton);host.append(header);
  const controls=element('div','works-controls'),tabs=element('div','works-tabs'),activeButton=element('button','active','全部作品'),trashButton=element('button','','回收站');activeButton.dataset.testid='works-active';trashButton.dataset.testid='works-trash';tabs.append(activeButton,trashButton);
  const search=element('input');search.placeholder='搜索作品名称';search.type='search';search.setAttribute('aria-label','搜索作品');search.dataset.testid='works-search';controls.append(tabs,search);host.append(controls);
  const content=element('div','works-grid');host.append(content);
  host.append(element('p','works-storage-note',window.desktop?'作品保存在本机；移入回收站后可恢复，不会删除素材原文件。想备份，可以在编辑页「文件」里另存为作品文件。':'作品保存在当前浏览器；清理网站数据会删除本地库。建议另存为作品文件备份，或使用桌面版。'));
  async function run(action:()=>void|Promise<void>){if(busy)return;busy=true;const controls=[...host.querySelectorAll<HTMLButtonElement|HTMLInputElement>('button,input')].map(el=>({el,disabled:el.disabled}));for(const {el} of controls)el.disabled=true;host.setAttribute('aria-busy','true');try{await action();}catch(error){options.notify?.(error instanceof Error?error.message:String(error));}finally{busy=false;for(const {el,disabled} of controls)el.disabled=disabled;host.removeAttribute('aria-busy');}}
  const action=(label:string,testid:string,fn:()=>void|Promise<void>)=>{const b=element('button','work-action',label);b.dataset.testid=testid;b.onclick=()=>{b.disabled=true;void run(fn).finally(()=>{b.disabled=false;});};return b;};
  function draw(){
    activeButton.classList.toggle('active',!trash);trashButton.classList.toggle('active',trash);content.replaceChildren();
    const entries=options.entries.filter(e=>!!e.deletedAt===trash&&e.name.toLocaleLowerCase().includes(query.toLocaleLowerCase()));
    if(!entries.length){const empty=element('div','works-empty');empty.append(element('h2','',trash?'回收站是空的':query?'没有找到这个作品':'你的第一份作品，从这里开始'),element('p','',trash?'移入回收站的作品可以随时恢复。':query?'换一个名字试试。':'新建作品后会自动保存，下一次可在这里继续。'));content.append(empty);return;}
    for(const entry of entries){
      const card=element('article','work-card');card.dataset.workId=entry.id;
      const preview=element('button','work-preview');preview.dataset.testid=`work-open-${entry.id}`;preview.disabled=trash;preview.setAttribute('aria-label',`继续编辑 ${entry.name}`);preview.onclick=()=>void run(()=>options.onOpen(entry.id));const image=element('img');image.src=entry.thumbnailDataUrl;image.alt=`${entry.name}的作品预览`;image.loading='lazy';preview.append(image);card.append(preview);
      const body=element('div','work-card-body'),name=element('h2','work-name',entry.name),info=element('p','work-meta',`${entry.widthMm/10} × ${entry.heightMm/10} cm · ${entry.placementCount} 个素材`),date=element('p','work-updated',`${trash?'移入回收站':'更新于'} ${new Date(entry.deletedAt||entry.updatedAt).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})}`);body.append(name,info,date);
      const actions=element('div','work-actions');
      if(trash)actions.append(action('恢复作品',`work-restore-${entry.id}`,()=>options.onRestore(entry.id)));
      else{
        actions.append(action('继续编辑',`work-continue-${entry.id}`,()=>options.onOpen(entry.id)),action('复制',`work-duplicate-${entry.id}`,()=>options.onDuplicate(entry.id)));
        actions.append(action('重命名',`work-rename-${entry.id}`,()=>{
          const form=element('form','work-rename-form'),input=element('input');input.value=entry.name;input.maxLength=120;input.setAttribute('aria-label','作品新名称');input.dataset.testid=`work-name-${entry.id}`;const commit=element('button','btn small','保存名称');commit.type='submit';const cancel=element('button','btn outline small','取消');cancel.type='button';cancel.onclick=()=>{form.remove();actions.hidden=false;};form.append(input,commit,cancel);body.append(form);actions.hidden=true;input.focus();input.select();form.onsubmit=e=>{e.preventDefault();commit.disabled=true;void run(()=>options.onRename(entry.id,input.value)).finally(()=>{commit.disabled=false;});};
        }),action('移入回收站',`work-delete-${entry.id}`,()=>options.onTrash(entry.id)));
      }
      body.append(actions);card.append(body);content.append(card);
    }
  }
  activeButton.onclick=()=>{trash=false;draw();};trashButton.onclick=()=>{trash=true;draw();};search.oninput=()=>{query=search.value;draw();};draw();
}
