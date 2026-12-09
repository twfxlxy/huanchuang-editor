import * as T from 'three';

export function modelUrl(name:string):string {
  return new URL(`${name}.glb`,new URL('./classroom/models/',document.baseURI)).href;
}
export function materialsIn(root:T.Object3D):Set<T.Material>{
  const result=new Set<T.Material>();root.traverse(o=>{if(o instanceof T.Mesh||o instanceof T.Line){for(const m of Array.isArray(o.material)?o.material:[o.material])result.add(m)}});return result;
}
/** Call once per ownership tree; shared templates/cached materials are explicitly retained. */
export function disposeTree(root:T.Object3D,keepMaterials:ReadonlySet<T.Material>=new Set()):void {
  const geometries=new Set<T.BufferGeometry>(),materials=new Set<T.Material>(),textures=new Set<T.Texture>();
  root.traverse(o=>{
    if(o instanceof T.Mesh||o instanceof T.Line){geometries.add(o.geometry);for(const m of Array.isArray(o.material)?o.material:[o.material])if(!keepMaterials.has(m))materials.add(m);}
    if(o instanceof T.InstancedMesh)o.dispose();
  });
  for(const g of geometries)g.dispose();
  for(const m of materials){for(const v of Object.values(m))if(v instanceof T.Texture)textures.add(v);m.dispose();}
  for(const t of textures){t.dispose();const image=t.image;if(image&&typeof image.close==='function')image.close();}
}
