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
export function exportAnnotationsCoco(bundle: AnnotationBundle, image: { id:string; name:string; width:number; height:number }) {
  const orderedClasses=[...bundle.classes].sort((left,right)=>left.value-right.value);
  const categoryIds=new Map(orderedClasses.map((item,index)=>[item.id,index+1]));
  const categories=orderedClasses.map((item,index)=>({id:index+1,name:item.name,supercategory:"object",maskforge_id:item.id,maskforge_value:item.value}));
  const annotations=bundle.annotations.map((annotation,index)=>{
    const bounds=imageBounds(annotation.geometry,image.width,image.height);
    // COCO polygon segmentation cannot represent open lines. Export their enclosing
    // rectangle as interoperable geometry while retaining the exact line in metadata.
    const points=polygonForExport(annotation.geometry,image.width,image.height);
    const validPoints=points.length>=3?points:[];
    const segmentation=validPoints.length?[validPoints.flatMap(point=>[point.x,point.y])]:[];
    const area=validPoints.length?Math.abs(validPoints.reduce((sum,point,i)=>{const next=validPoints[(i+1)%validPoints.length];return sum+point.x*next.y-next.x*point.y;},0))/2:0;
    return {id:index+1,image_id:1,category_id:categoryIds.get(annotation.classId)??1,segmentation,bbox:[bounds.x,bounds.y,bounds.width,bounds.height],area,iscrowd:0,
      maskforge:{id:annotation.id,classId:annotation.classId,classValue:annotation.classValue,instanceId:annotation.instanceId??null,geometry:annotation.geometry}};
  });
  const document={info:{year:new Date().getFullYear(),version:"1.0",description:"maskforge vector annotation export",contributor:"maskforge",url:"https://github.com/dasdebjeet/maskforge",date_created:new Date().toISOString()},
    licenses:[{id:0,name:"Unknown License",url:""}],
    images:[{id:1,file_name:image.name,width:image.width,height:image.height,license:0,date_captured:""}],
    categories,annotations};
  downloadText(JSON.stringify(document,null,2),cleanName(image.name)+"-coco.json","application/json");
}

/**
 * VIA 2.x native project JSON. Its image key is filename + file size, matching
 * VIA's own _via_get_image_id(); this merges regions into an image already open in VIA.
 */
export function exportAnnotationsVggVia(bundle: AnnotationBundle, image: { name: string; width: number; height: number; size: number }) {
  const filename = image.name.split(/[\\/]/).pop() || image.name;
  const regions = bundle.annotations.map(annotation => {
    const geometry = annotation.geometry;
    let shape_attributes: Record<string, string | number>;
    if (geometry.type === "rectangle") {
      shape_attributes = { name: "rect", x: geometry.x, y: geometry.y, width: geometry.width, height: geometry.height };
    } else if (geometry.type === "circle") {
      shape_attributes = { name: "circle", cx: geometry.center.x, cy: geometry.center.y, r: geometry.radius };
    } else if (geometry.type === "point") {
      shape_attributes = { name: "point", cx: geometry.center.x, cy: geometry.center.y };
    } else if (geometry.type === "ellipse") {
      shape_attributes = { name: "ellipse", cx: geometry.center.x, cy: geometry.center.y, rx: geometry.radiusX, ry: geometry.radiusY, theta: geometry.rotation ?? 0 };
    } else {
      shape_attributes = {
        name: geometry.type === "line" ? "polyline" : "polygon",
        all_points_x: geometry.points.map(point => point.x).join(","),
        all_points_y: geometry.points.map(point => point.y).join(",")
      };
    }
    const className = bundle.classes.find(item => item.id === annotation.classId)?.name ?? annotation.classId;
    return { shape_attributes, region_attributes: { class: className } };
  });
  const imageId = filename + image.size;
  const project = {
    [imageId]: {
      filename,
      size: image.size,
      file_attributes: { width: image.width, height: image.height },
      regions
    }
  };
  downloadText(JSON.stringify(project, null, 2), cleanName(filename) + "-via.json", "application/json");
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


const xmlEscape = (value: string) => value.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&apos;");
const imageBounds = (geometry: VectorGeometry, width: number, height: number) => {
  const b = getVectorBounds(geometry);
  const x0 = Math.max(0, Math.min(width, b.x));
  const y0 = Math.max(0, Math.min(height, b.y));
  const x1 = Math.max(0, Math.min(width, b.x + b.width));
  const y1 = Math.max(0, Math.min(height, b.y + b.height));
  return { x: x0, y: y0, width: Math.max(0, x1 - x0), height: Math.max(0, y1 - y0) };
};
const polygonForExport = (geometry: VectorGeometry, width: number, height: number) =>
  geometryPolygon(geometry, 64).map(point => ({ x: Math.max(0, Math.min(width, point.x)), y: Math.max(0, Math.min(height, point.y)) }));

/** Ultralytics instance-segmentation labels: class followed by normalized polygon vertices. */
export function exportAnnotationsYoloSegmentation(bundle: AnnotationBundle, image: { name: string; width: number; height: number }) {
  const classes = [...bundle.classes].sort((a,b) => a.value - b.value);
  const classIndex = new Map(classes.map((item,index) => [item.id,index]));
  const lines = bundle.annotations.map(annotation => {
    const points = polygonForExport(annotation.geometry,image.width,image.height);
    if (points.length < 3) return "";
    return [classIndex.get(annotation.classId) ?? 0,...points.flatMap(point => [
      (point.x / image.width).toFixed(6),(point.y / image.height).toFixed(6)
    ])].join(" ");
  }).filter(Boolean);
  const base = cleanName(image.name);
  downloadText(lines.join("\n"),base+".txt","text/plain");
  downloadText(classes.map((item,index) => `${index} ${item.name}`).join("\n"),"classes.txt","text/plain");
}

/** Pascal VOC detection XML. Native non-box shapes are represented by their enclosing axis-aligned box. */
export function exportAnnotationsPascalVoc(bundle: AnnotationBundle, image: { name: string; width: number; height: number }) {
  const objects = bundle.annotations.map(annotation => {
    const box = imageBounds(annotation.geometry,image.width,image.height);
    if (!box.width || !box.height) return "";
    const xmin = Math.max(1,Math.floor(box.x)+1), ymin = Math.max(1,Math.floor(box.y)+1);
    const xmax = Math.min(image.width,Math.ceil(box.x+box.width)), ymax = Math.min(image.height,Math.ceil(box.y+box.height));
    const cls = bundle.classes.find(item => item.id === annotation.classId);
    return `  <object>\n    <name>${xmlEscape(cls?.name ?? annotation.classId)}</name>\n    <pose>Unspecified</pose>\n    <truncated>0</truncated>\n    <difficult>0</difficult>\n    <bndbox><xmin>${xmin}</xmin><ymin>${ymin}</ymin><xmax>${xmax}</xmax><ymax>${ymax}</ymax></bndbox>\n  </object>`;
  }).filter(Boolean);
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<annotation>\n  <folder>images</folder>\n  <filename>${xmlEscape(image.name)}</filename>\n  <path>${xmlEscape(image.name)}</path>\n  <source><database>Unknown</database></source>\n  <size><width>${image.width}</width><height>${image.height}</height><depth>3</depth></size>\n  <segmented>0</segmented>\n${objects.join("\n")}\n</annotation>\n`;
  downloadText(xml,cleanName(image.name)+".xml","application/xml");
}

/** LabelMe JSON with native supported shape types and an extension preserving maskforge IDs/geometry. */
export function exportAnnotationsLabelMe(bundle: AnnotationBundle, image: { name: string; width: number; height: number }) {
  const shapes = bundle.annotations.map(annotation => {
    const g = annotation.geometry;
    let shapeType = "polygon";
    let points: VectorPoint[];
    if (g.type === "rectangle") { shapeType = "rectangle"; points = [{x:g.x,y:g.y},{x:g.x+g.width,y:g.y+g.height}]; }
    else if (g.type === "point") { shapeType = "point"; points = [g.center]; }
    else if (g.type === "line") { shapeType = g.points.length === 2 ? "line" : "linestrip"; points = g.points; }
    else if (g.type === "circle") { shapeType = "circle"; points = [g.center,{x:g.center.x+g.radius,y:g.center.y}]; }
    else points = polygonForExport(g,image.width,image.height);
    const cls = bundle.classes.find(item => item.id === annotation.classId);
    const instanceNumber = bundle.instances.find(item => item.id === annotation.instanceId)?.value ?? null;
    return {
      label: cls?.name ?? annotation.classId, points: points.map(point => [point.x,point.y]),
      group_id: instanceNumber, description: "", shape_type: shapeType, flags: {}, mask: null,
      maskforge: { id: annotation.id, classId: annotation.classId, classValue: annotation.classValue, instanceId: annotation.instanceId ?? null, geometry: annotation.geometry }
    };
  });
  const document = { version: "5.0.1", flags: {}, shapes, imagePath: image.name, imageData: null, imageHeight: image.height, imageWidth: image.width,
    maskforge: { format: "maskforge-vector-annotations", version: 1, classes: bundle.classes, instances: bundle.instances } };
  downloadText(JSON.stringify(document,null,2),cleanName(image.name)+"-labelme.json","application/json");
}

/** CVAT for images 1.1 XML. Curves are sampled into polygons; line/point remain native CVAT shapes. */
export function exportAnnotationsCvat(bundle: AnnotationBundle, image: { name: string; width: number; height: number }) {
  const labels = [...new Set(bundle.classes.map(item => item.name))].map(name => `      <label><name>${xmlEscape(name)}</name><attributes/></label>`).join("\n");
  const shapes = bundle.annotations.map(annotation => {
    const g = annotation.geometry, cls = bundle.classes.find(item => item.id === annotation.classId);
    const label = xmlEscape(cls?.name ?? annotation.classId);
    const groupId = bundle.instances.find(item => item.id === annotation.instanceId)?.value ?? 0;
    const common = `label="${label}" source="manual" occluded="0" z_order="0" group_id="${groupId}"`;
    if (g.type === "rectangle") return `    <box ${common} xtl="${g.x}" ytl="${g.y}" xbr="${g.x+g.width}" ybr="${g.y+g.height}"/>`;
    if (g.type === "circle") return `    <ellipse ${common} xtl="${g.center.x-g.radius}" ytl="${g.center.y-g.radius}" xbr="${g.center.x+g.radius}" ybr="${g.center.y+g.radius}"/>`;
    if (g.type === "ellipse") { const b=getVectorBounds(g); return `    <ellipse ${common} xtl="${b.x}" ytl="${b.y}" xbr="${b.x+b.width}" ybr="${b.y+b.height}"/>`; }
    if (g.type === "point") return `    <points ${common} points="${g.center.x},${g.center.y}"/>`;
    if (g.type === "line") return `    <polyline ${common} points="${g.points.map(p=>p.x+","+p.y).join(";")}"/>`;
    const points = polygonForExport(g,image.width,image.height);
    return `    <polygon ${common} points="${points.map(p=>p.x+","+p.y).join(";")}"/>`;
  });
  const timestamp = new Date().toISOString().replace("T"," ").replace(/\.\d{3}Z$/,"+00:00");
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<annotations>\n  <version>1.1</version>\n  <meta><task><name>${xmlEscape(image.name)}</name><size>1</size><mode>annotation</mode><overlap>1</overlap><bugtracker/><created>${timestamp}</created><updated>${timestamp}</updated><labels>\n${labels}\n    </labels></task><dumped>${timestamp}</dumped></meta>\n  <image id="0" name="${xmlEscape(image.name)}" width="${image.width}" height="${image.height}">\n${shapes.join("\n")}\n  </image>\n</annotations>\n`;
  downloadText(xml,cleanName(image.name)+"-cvat.xml","application/xml");
}

/** Supervisely single-image annotation JSON using the documented geometryType/geometry schema. */
export function exportAnnotationsSupervisely(bundle: AnnotationBundle, image: { name: string; width: number; height: number }) {
  const objects = bundle.annotations.map(annotation => {
    const cls = bundle.classes.find(item => item.id === annotation.classId);
    const g = annotation.geometry;
    let geometryType: "point" | "rectangle" | "line" | "polygon";
    let exterior: number[][];
    if (g.type === "point") { geometryType = "point"; exterior = [[g.center.x,g.center.y]]; }
    else if (g.type === "rectangle") { geometryType = "rectangle"; exterior = [[g.x,g.y],[g.x+g.width,g.y+g.height]]; }
    else if (g.type === "line") { geometryType = "line"; exterior = g.points.map(point => [point.x,point.y]); }
    else { geometryType = "polygon"; exterior = polygonForExport(g,image.width,image.height).map(point => [point.x,point.y]); }
    return {
      classId: cls?.value ?? annotation.classValue,
      classTitle: cls?.name ?? annotation.classId,
      description: "",
      geometryType,
      points: { exterior, interior: [] as number[][][] },
      tags: [],
      maskforge: { id: annotation.id, classId: annotation.classId, classValue: annotation.classValue, instanceId: annotation.instanceId ?? null, geometry: annotation.geometry }
    };
  });
  const document = { name: image.name, description: "", size: { width: image.width, height: image.height }, objects, tags: [],
    maskforge: { format: "maskforge-vector-annotations", version: 1, classes: bundle.classes, instances: bundle.instances } };
  downloadText(JSON.stringify(document,null,2),cleanName(image.name)+"-supervisely.json","application/json");
}
