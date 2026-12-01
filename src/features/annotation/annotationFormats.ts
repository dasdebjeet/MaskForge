import { getVectorBounds, validateVectorAnnotation, type VectorAnnotation, type VectorGeometry, type VectorPoint } from "./vectorGeometry";
import type { AnnotationClass, AnnotationInstance } from "../datasets/types";

export type AnnotationBundle = { annotations: VectorAnnotation[]; classes: AnnotationClass[]; instances: AnnotationInstance[] };
const cleanName = (name: string) => name.replace(/\.[^.]+$/, "").replace(/[^a-zA-Z0-9._-]+/g, "_") || "annotations";
export function downloadText(content: string, filename: string, type = "text/plain") {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement("a"); link.href = url; link.download = filename; link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const geometryPolygon = (g: VectorGeometry, steps = 48): VectorPoint[] => {
  if (g.type === "polygon") return g.points;
  if (g.type === "rectangle") return [{x:g.x,y:g.y},{x:g.x+g.width,y:g.y},{x:g.x+g.width,y:g.y+g.height},{x:g.x,y:g.y+g.height}];
  if (g.type === "circle" || g.type === "point") return Array.from({length:steps},(_,i)=>({x:g.center.x+Math.cos(i*2*Math.PI/steps)*g.radius,y:g.center.y+Math.sin(i*2*Math.PI/steps)*g.radius}));
  if (g.type === "ellipse") { const a=g.rotation??0; return Array.from({length:steps},(_,i)=>{const t=i*2*Math.PI/steps,x=Math.cos(t)*g.radiusX,y=Math.sin(t)*g.radiusY;return{x:g.center.x+x*Math.cos(a)-y*Math.sin(a),y:g.center.y+x*Math.sin(a)+y*Math.cos(a)};}); }
  const b=getVectorBounds(g); return [{x:b.x,y:b.y},{x:b.x+b.width,y:b.y},{x:b.x+b.width,y:b.y+b.height},{x:b.x,y:b.y+b.height}];
};
const csvCell=(value:unknown)=>{const text=typeof value==="string"?value:JSON.stringify(value);return /[",\n\r]/.test(text)?'"'+text.replace(/"/g,'""')+'"':text;};
export function exportAnnotationsCsv(bundle: AnnotationBundle, imageName: string) {
  const rows=[["id","class_id","class_value","class_name","instance_id","geometry"]];
  const classNames=new Map(bundle.classes.map(c=>[c.id,c.name]));
  bundle.annotations.forEach(a=>rows.push([a.id,a.classId,String(a.classValue),classNames.get(a.classId)??"",a.instanceId??"",JSON.stringify(a.geometry)]));
  downloadText(rows.map(row=>row.map(csvCell).join(",")).join("\n"),cleanName(imageName)+"-annotations.csv","text/csv");
}
export function exportAnnotationsJson(bundle: AnnotationBundle, image: {id:string;name:string;width:number;height:number}) {
  downloadText(JSON.stringify({format:"maskforge-vector-annotations",version:1,image,...bundle},null,2),cleanName(image.name)+"-annotations.json","application/json");
}
export function exportAnnotationsYolo(bundle: AnnotationBundle, image: {name:string;width:number;height:number}) {
  const classes=[...bundle.classes].sort((a,b)=>a.value-b.value);
  const classIndex=new Map(classes.map((c,i)=>[c.id,i]));
  const lines=bundle.annotations.map(a=>{const b=getVectorBounds(a.geometry),x0=Math.max(0,Math.min(image.width,b.x)),y0=Math.max(0,Math.min(image.height,b.y)),x1=Math.max(0,Math.min(image.width,b.x+b.width)),y1=Math.max(0,Math.min(image.height,b.y+b.height)),cx=(x0+x1)/(2*image.width),cy=(y0+y1)/(2*image.height),w=(x1-x0)/image.width,h=(y1-y0)/image.height;return [classIndex.get(a.classId)??0,cx,cy,w,h].map((v,i)=>i===0?String(v):Math.max(0,Math.min(1,v)).toFixed(6)).join(" ");});
  downloadText(lines.join("\n"),cleanName(image.name)+".txt");
  downloadText(classes.map((c,i)=>`${i} ${c.name}`).join("\n"),"classes.txt");
}
export function exportAnnotationsCoco(bundle: AnnotationBundle, image: {id:string;name:string;width:number;height:number}) {
  const categories=bundle.classes.map(c=>({id:c.value,name:c.name,supercategory:"",maskforge_id:c.id}));
  const annotations=bundle.annotations.map((a,index)=>{const points=geometryPolygon(a.geometry);const xs=points.map(p=>p.x),ys=points.map(p=>p.y),x=Math.min(...xs),y=Math.min(...ys),w=Math.max(...xs)-x,h=Math.max(...ys)-y;const segmentation=[points.flatMap(p=>[p.x,p.y])];let twiceArea=0;for(let i=0;i<points.length;i++){const next=points[(i+1)%points.length];twiceArea+=points[i].x*next.y-next.x*points[i].y;}return{id:index+1,image_id:1,category_id:a.classValue,segmentation,bbox:[x,y,w,h],area:Math.abs(twiceArea)/2,iscrowd:0,maskforge:{id:a.id,classId:a.classId,instanceId:a.instanceId,geometry:a.geometry}};});
  downloadText(JSON.stringify({info:{description:"MaskForge vector annotation export"},images:[{id:1,file_name:image.name,width:image.width,height:image.height}],categories,annotations},null,2),cleanName(image.name)+"-coco.json","application/json");
}
function parseCsv(text:string):Record<string,string>[] {
  const rows:string[][]=[];let row:string[]=[],cell="",quoted=false;
  for(let i=0;i<text.length;i++){const ch=text[i];if(quoted){if(ch==='"'&&text[i+1]==='"'){cell+='"';i++;}else if(ch==='"')quoted=false;else cell+=ch;}else if(ch==='"')quoted=true;else if(ch===","){row.push(cell);cell="";}else if(ch==="\n"||ch==="\r"){if(ch==="\r"&&text[i+1]==="\n")i++;row.push(cell);if(row.some(v=>v.length))rows.push(row);row=[];cell="";}else cell+=ch;}
  row.push(cell);if(row.some(v=>v.length))rows.push(row);const headers=rows.shift()?.map(v=>v.trim())??[];return rows.map(values=>Object.fromEntries(headers.map((h,i)=>[h,values[i]??""])));
}
function normalizeBundle(input:unknown, current:AnnotationBundle):AnnotationBundle {
  const root=input as Record<string,unknown>;
  const rawAnnotations=Array.isArray(input)?input:Array.isArray(root.annotations)?root.annotations:[];
  const rawClasses=Array.isArray(root.classes)?root.classes:Array.isArray(root.categories)?(root.categories as Record<string,unknown>[]).map(category=>({id:String(category.maskforge_id??category.id),value:Number(category.id),name:String(category.name??"Class"),color:"#ff7048"})):current.classes;
  const classes:AnnotationClass[]=rawClasses.map((item,index)=>{const c=item as Record<string,unknown>;return{id:String(c.id??c.name??`class-${index+1}`),value:Number(c.value??c.id??index+1),name:String(c.name??`Class ${index+1}`),color:String(c.color??"#ff7048")};}).filter(c=>Number.isInteger(c.value)&&c.value>0&&c.value<=255);
  const classByName=new Map(classes.map(c=>[c.name.toLowerCase(),c]));
  const instancesFromFile:AnnotationInstance[]=Array.isArray(root.instances)?(root.instances as Record<string,unknown>[]).map((i,index)=>({id:String(i.id??`instance-${index+1}`),value:Number(i.value??index+1),classValue:Number(i.classValue??1),name:String(i.name??`Object ${index+1}`)})):[];
  const output:VectorAnnotation[]=[];
  rawAnnotations.forEach((raw)=>{const item=raw as Record<string,unknown>;const maskforge=item.maskforge as Record<string,unknown>|undefined;let geometry=(item.geometry??maskforge?.geometry) as VectorGeometry|undefined;
    if(!geometry&&Array.isArray(item.segmentation)){const segment=(item.segmentation as number[][])[0];if(segment?.length>=6){const points:VectorPoint[]=[];for(let i=0;i<segment.length;i+=2)points.push({x:Number(segment[i]),y:Number(segment[i+1])});geometry={type:"polygon",points};}}
    if(!geometry&&Array.isArray(item.bbox)){const [x,y,w,h]=(item.bbox as number[]).map(Number);if([x,y,w,h].every(Number.isFinite)&&w>0&&h>0)geometry={type:"rectangle",x,y,width:w,height:h};}
    if(!geometry)return;
    const className=String(item.class_name??item.category_name??"");
    const cls=classes.find(c=>c.id===String(item.classId??maskforge?.classId??item.class_id??""))??classByName.get(className.toLowerCase())??classes.find(c=>c.value===Number(item.classValue??item.category_id))??classes[0];
    if(!cls)return;
    const annotation:VectorAnnotation={id:String(item.id??maskforge?.id??crypto.randomUUID()),classId:String(item.classId??(item.maskforge as Record<string,unknown>|undefined)?.classId??cls.id),classValue:cls.value,instanceId:item.instanceId||item.instance_id||maskforge?.instanceId?String(item.instanceId??item.instance_id??maskforge?.instanceId):undefined,geometry,createdAt:Number(item.createdAt??Date.now()),updatedAt:Number(item.updatedAt??Date.now())};
    if(validateVectorAnnotation(annotation))output.push(annotation);
  });
  const instanceIds=new Set(output.map(annotation=>annotation.instanceId).filter((id):id is string=>Boolean(id)));
  const instances=instancesFromFile.length?instancesFromFile:[...instanceIds].map((id,index)=>({id,value:index+1,classValue:output.find(annotation=>annotation.instanceId===id)?.classValue??1,name:`Object ${index+1}`}));
  return {annotations:output,classes,instances};
}
export async function importAnnotationFile(file:File,current:AnnotationBundle):Promise<AnnotationBundle>{
  const text=await file.text();let parsed:unknown;
  if(file.name.toLowerCase().endsWith(".csv")){const rows=parseCsv(text);const csvClasses=rows.map(row=>({id:row.class_id||row.class_name,value:Number(row.class_value),name:row.class_name||row.class_id,color:current.classes.find(item=>item.id===row.class_id)?.color??"#ff7048"})).filter(item=>item.id&&item.name&&Number.isInteger(item.value)&&item.value>0&&item.value<=255);const mergedClasses=[...current.classes];csvClasses.forEach(item=>{if(!mergedClasses.some(existing=>existing.id===item.id))mergedClasses.push(item);});const csvInstances=[...new Set(rows.map(row=>row.instance_id).filter(Boolean))].map((id,index)=>({id,value:index+1,classValue:Number(rows.find(row=>row.instance_id===id)?.class_value??1),name:`Object ${index+1}`}));parsed={annotations:rows.map(row=>({...row,geometry:JSON.parse(row.geometry)})),classes:mergedClasses,instances:csvInstances.length?csvInstances:current.instances};}
  else parsed=JSON.parse(text);
  const bundle=normalizeBundle(parsed,current);
  if(!bundle.annotations.length)throw new Error("No valid vector annotations were found in this file.");
  return bundle;
}
