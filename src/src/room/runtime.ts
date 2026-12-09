import {Classroom} from './scene';
import {fresh} from './model';
import type {Zone} from './model';

export type {Zone,Wall} from './model';
export {Classroom} from './scene';
export interface RoomRuntime {
  studio:Classroom;
  zones:Zone[];
  setActive(active:boolean):void;
  setView(mode:'sandbox'|'walk'):void;
  setArtwork(id:string,canvas:HTMLCanvasElement,widthMm:number,heightMm:number):void;
  dispose():void;
}
export async function createRoom(host:HTMLElement,onSelect:(id:string)=>void):Promise<RoomRuntime>{
  const project=fresh(),studio=new Classroom(host,project);studio.onSelect=onSelect;
  studio.onError=message=>{host.dispatchEvent(new CustomEvent('room-warning',{bubbles:true,detail:message}));console.warn(message)};
  try{await studio.init();}catch(error){studio.dispose();throw error;}
  return {studio,zones:project.zones,setActive:active=>studio.setActive(active),setView:mode=>studio.setMode(mode),setArtwork:(id,canvas,w,h)=>studio.setArtwork(id,canvas,w,h),dispose:()=>studio.dispose()};
}
