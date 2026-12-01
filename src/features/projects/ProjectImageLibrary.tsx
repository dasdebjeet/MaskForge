import { useEffect, useMemo, useRef, useState, type ReactNode, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { ArrowDownToLine, Check, ChevronDown, Clock3, Eye, FileImage, Filter, Flag, Search, Trash2, X } from "lucide-react";
import { deleteImageData, getAnnotation, getOriginalImage, moveImagesToDataset, updateImageWorkflow } from "../../storage/database";
import type { DatasetRecord, ImportedImage, StoredAnnotationRecord } from "../datasets/types";

type Status = "unannotated" | "in-progress" | "annotated" | "needs-review";
type SortKey = "recent" | "oldest" | "name-asc" | "name-desc" | "largest" | "smallest" | "most-annotations";
type Props = { projectId: string; images: ImportedImage[]; datasets: DatasetRecord[]; onOpenImage: (image: ImportedImage) => void; onRefresh: () => Promise<void>; onNotice: (message: string) => void; };
const statusLabels: Record<Status, string> = { unannotated: "Unannotated", "in-progress": "In progress", annotated: "Annotated", "needs-review": "Needs review" };
function hasAnnotation(annotation?: StoredAnnotationRecord) {
  return Boolean(annotation && ((annotation.vectorObjects?.length ?? 0) > 0 || (annotation.polygons?.length ?? 0) > 0 || annotation.mask || annotation.instanceMask));
}

type DropdownOption = { value: string; label: string; };
function LibraryDropdown({ value, options, onChange, ariaLabel, icon, className = "" }: {
  value: string; options: DropdownOption[]; onChange: (value: string) => void;
  ariaLabel: string; icon?: ReactNode; className?: string;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const selected = options.find(option => option.value === value);
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") { setOpen(false); triggerRef.current?.focus(); }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    rootRef.current?.querySelector<HTMLButtonElement>(".pil-dropdown-option.active")?.focus();
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);
  function handleMenuKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const items = Array.from(rootRef.current?.querySelectorAll<HTMLButtonElement>(".pil-dropdown-option") ?? []);
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1
      : event.key === "ArrowDown" ? (current + 1 + items.length) % items.length
      : (current - 1 + items.length) % items.length;
    items[next]?.focus();
  }
  return <div className={`pil-dropdown ${className}`} ref={rootRef}>
    <button ref={triggerRef} type="button" className="pil-dropdown-trigger" aria-label={ariaLabel}
      aria-haspopup="listbox" aria-expanded={open}
      onClick={() => setOpen(current => !current)}
      onKeyDown={event => { if (event.key === "ArrowDown" && !open) { event.preventDefault(); setOpen(true); } }}>
      {icon}<span>{selected?.label ?? "Choose…"}</span><ChevronDown size={13} className={open ? "is-open" : ""}/>
    </button>
    {open && <div className="pil-dropdown-menu" role="listbox" aria-label={ariaLabel} onKeyDown={handleMenuKeyDown}>
      {options.map(option => <button type="button" role="option" aria-selected={option.value === value}
        className={`pil-dropdown-option${option.value === value ? " active" : ""}`} key={option.value}
        onClick={() => { onChange(option.value); setOpen(false); }}>
        <span>{option.label}</span>{option.value === value && <Check size={13}/>}
      </button>)}
    </div>}
  </div>;
}
function bytes(value: number) { return value < 1024 * 1024 ? Math.round(value / 1024) + " KB" : (value / (1024 * 1024)).toFixed(1) + " MB"; }

export function ProjectImageLibrary({ projectId, images, datasets, onOpenImage, onRefresh, onNotice }: Props) {
  const [annotations, setAnnotations] = useState<Record<string, StoredAnnotationRecord | undefined>>({});
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<"all" | Status>("all");
  const [datasetId, setDatasetId] = useState("all");
  const [sort, setSort] = useState<SortKey>("recent");
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [targetDatasetId, setTargetDatasetId] = useState("");
  const projectImages = useMemo(() => images.filter(image => image.projectId === projectId), [images, projectId]);

  useEffect(() => {
    let cancelled = false;
    Promise.all(projectImages.map(async image => [image.id, await getAnnotation(image.id)] as const))
      .then(entries => { if (!cancelled) setAnnotations(Object.fromEntries(entries)); })
      .catch(error => onNotice(error instanceof Error ? error.message : "Could not load image annotation status."));
    return () => { cancelled = true; };
  }, [projectImages, onNotice]);

  const getStatus = (image: ImportedImage): Status => {
    const explicit = (image as ImportedImage & { workflowStatus?: Status }).workflowStatus;
    if (explicit) return explicit;
    return hasAnnotation(annotations[image.id]) ? "in-progress" : "unannotated";
  };
  const counts = useMemo(() => {
    const result: Record<"all" | Status, number> = { all: projectImages.length, unannotated: 0, "in-progress": 0, annotated: 0, "needs-review": 0 };
    projectImages.forEach(image => { result[getStatus(image)] += 1; });
    return result;
  // getStatus depends on the latest annotation snapshot.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectImages, annotations]);
  const visible = useMemo(() => {
    const term = query.trim().toLowerCase();
    const rows = projectImages.filter(image => (status === "all" || getStatus(image) === status)
      && (datasetId === "all" || image.datasetId === datasetId)
      && (!term || image.name.toLowerCase().includes(term)));
    const annotationCount = (id: string) => annotations[id]?.vectorObjects?.length ?? annotations[id]?.polygons?.length ?? 0;
    rows.sort((a,b) => {
      switch (sort) {
        case "oldest": return a.createdAt - b.createdAt;
        case "name-asc": return a.name.localeCompare(b.name);
        case "name-desc": return b.name.localeCompare(a.name);
        case "largest": return b.size - a.size;
        case "smallest": return a.size - b.size;
        case "most-annotations": return annotationCount(b.id) - annotationCount(a.id);
        default: return b.createdAt - a.createdAt;
      }
    });
    return rows;
  }, [projectImages, query, status, datasetId, sort, annotations]);

  function toggleSelected(id: string) { setSelected(current => current.includes(id) ? current.filter(item => item !== id) : [...current, id]); }
  function setSelectionStatus(next: Status) {
    if (!selected.length || busy) return;
    setBusy(true);
    Promise.all(selected.map(id => updateImageWorkflow(id, next)))
      .then(async () => { await onRefresh(); setSelected([]); onNotice("Updated workflow status for the selected images."); })
      .catch(error => onNotice(error instanceof Error ? error.message : "Could not update image status."))
      .finally(() => setBusy(false));
  }
  async function removeSelected() {
    if (!selected.length || busy) return;
    setBusy(true);
    try { await deleteImageData(selected); setSelected([]); setConfirmDelete(false); await onRefresh(); onNotice("Selected images and their annotation data were deleted."); }
    catch (error) { onNotice(error instanceof Error ? error.message : "Could not delete selected images."); }
    finally { setBusy(false); }
  }
  async function moveSelected() {
    if (!selected.length || !targetDatasetId || busy) return;
    setBusy(true);
    try { await moveImagesToDataset(selected, targetDatasetId); setSelected([]); await onRefresh(); onNotice("Moved selected images to the chosen dataset. Annotation references were preserved."); }
    catch (error) { onNotice(error instanceof Error ? error.message : "Could not move selected images."); }
    finally { setBusy(false); }
  }
  async function downloadOriginal(image: ImportedImage) {
    try {
      const blob = await getOriginalImage(image.id);
      if (!blob) throw new Error("The original image file is missing.");
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a"); anchor.href = url; anchor.download = image.name; anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) { onNotice(error instanceof Error ? error.message : "Could not download the original image."); }
  }
  async function changeStatus(image: ImportedImage, next: Status) {
    try { await updateImageWorkflow(image.id, next); await onRefresh(); onNotice("Image marked as " + statusLabels[next].toLowerCase() + "."); }
    catch (error) { onNotice(error instanceof Error ? error.message : "Could not update image status."); }
  }

  return <section className="project-image-library">
    <div className="date-line"><span className="date-rule" /> PROJECT WORKSPACE <span className="date-dot">•</span> IMAGE LIBRARY</div>
    <div className="pil-heading"><div><h1>Image <em>library.</em></h1><p className="welcome-copy">Review, organise and track annotation progress across every dataset in this project.</p></div><span className="pil-total">{projectImages.length} IMAGES</span></div>
    <div className="pil-status-tabs" role="group" aria-label="Filter images by annotation status">
      {(["all","unannotated","in-progress","annotated","needs-review"] as const).map(key => <button key={key} className={status===key?"active":""} onClick={()=>setStatus(key)}>{key==="all"?"All":statusLabels[key]} <span>{counts[key]}</span></button>)}
    </div>
    <div className="pil-toolbar">
      <label className="search-field"><Search size={15}/><input value={query} onChange={event=>setQuery(event.target.value)} placeholder="Search filenames..." aria-label="Search images"/></label>
      <LibraryDropdown className="pil-filter-dropdown" icon={<Filter size={13}/>} value={datasetId} onChange={setDatasetId} ariaLabel="Filter by dataset" options={[{value:"all",label:"All datasets"},...datasets.filter(item=>item.projectId===projectId).map(item=>({value:item.id,label:item.name}))]}/>
      <LibraryDropdown className="pil-sort-dropdown" value={sort} onChange={value=>setSort(value as SortKey)} ariaLabel="Sort images" options={[{value:"recent",label:"Recently added"},{value:"oldest",label:"Oldest first"},{value:"name-asc",label:"Filename A–Z"},{value:"name-desc",label:"Filename Z–A"},{value:"largest",label:"Largest files"},{value:"smallest",label:"Smallest files"},{value:"most-annotations",label:"Most annotations"}]}/>
    </div>
    <div className={`pil-bulk-reveal${selected.length ? " is-visible" : ""}`} aria-hidden={selected.length === 0} inert={selected.length === 0}><div className="pil-bulk" role="region" aria-label="Bulk image actions" aria-live="polite"><span>{selected.length} selected</span><button onClick={()=>setSelectionStatus("annotated")} disabled={busy}><Check size={13}/> Mark complete</button><button onClick={()=>setSelectionStatus("needs-review")} disabled={busy}><Flag size={13}/> Needs review</button><button onClick={()=>setSelectionStatus("in-progress")} disabled={busy}><Clock3 size={13}/> In progress</button><LibraryDropdown className="pil-move-dropdown" value={targetDatasetId} onChange={setTargetDatasetId} ariaLabel="Move selected images to dataset" options={[{value:"",label:"Move to dataset…"},...datasets.filter(item=>item.projectId===projectId).map(item=>({value:item.id,label:item.name}))]}/><button onClick={()=>void moveSelected()} disabled={busy||!targetDatasetId}>Move</button><button className="danger" onClick={()=>setConfirmDelete(true)} disabled={busy}><Trash2 size={13}/> Delete</button><button className="pil-clear" onClick={()=>setSelected([])}>Clear</button></div></div>
    {visible.length ? <div className="pil-grid">{visible.map(image => {
      const imageStatus = getStatus(image), annotationCount = annotations[image.id]?.vectorObjects?.length ?? annotations[image.id]?.polygons?.length ?? 0;
      return <article className={"pil-card"+(selected.includes(image.id)?" selected":"")} key={image.id}>
        <div className="pil-thumb"><img src={image.thumbnailUrl} alt=""/><label className="pil-check" title={"Select "+image.name}><input type="checkbox" checked={selected.includes(image.id)} onChange={()=>toggleSelected(image.id)} aria-label={"Select "+image.name}/><span className="pil-checkbox-visual" aria-hidden="true"><Check size={13}/></span></label><button className="pil-open" onClick={()=>onOpenImage(image)} aria-label={"Open "+image.name+" in annotation studio"}><Eye size={15}/></button></div>
        <div className="pil-card-body"><div className="pil-file-name" title={image.name}>{image.name}</div><div className="pil-meta">{image.width} × {image.height} · {bytes(image.size)} · {annotationCount} objects</div>
          <div className={"pil-status "+imageStatus.replace("-","-")}>{statusLabels[imageStatus]}</div>
          <div className="pil-card-actions"><button onClick={()=>void downloadOriginal(image)} title="Download original"><ArrowDownToLine size={13}/></button><LibraryDropdown className="pil-status-dropdown" value={imageStatus} onChange={value=>void changeStatus(image,value as Status)} ariaLabel={"Set annotation status for "+image.name} options={[{value:"unannotated",label:"Unannotated"},{value:"in-progress",label:"In progress"},{value:"annotated",label:"Annotated"},{value:"needs-review",label:"Needs review"}]}/></div>
        </div>
      </article>;
    })}</div> : <div className="pil-empty"><FileImage size={28}/><h2>{projectImages.length?"No images match these filters.":"No images in this project yet."}</h2><p>{projectImages.length?"Try changing the search or status filters.":"Import images from the Datasets workspace to see them here."}</p></div>}
    {confirmDelete && <div className="pm-dialog-backdrop" role="presentation" onMouseDown={event=>{if(event.target===event.currentTarget&&!busy)setConfirmDelete(false);}}><section className="pm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="pil-delete-title"><div className="pm-dialog-top"><span className="section-kicker">DELETE IMAGES</span><button className="icon-button small" onClick={()=>setConfirmDelete(false)} aria-label="Close delete confirmation"><X size={15}/></button></div><h2 id="pil-delete-title">Delete {selected.length} selected image{selected.length===1?"":"s"}?</h2><p>The original files, thumbnails and annotations for these images will be permanently deleted. This cannot be undone.</p><div className="pm-dialog-actions"><button className="cancel-button" onClick={()=>setConfirmDelete(false)} disabled={busy}>Cancel</button><button className="pm-dialog-danger-button" onClick={()=>void removeSelected()} disabled={busy}>{busy?"Deleting…":"Delete images"}</button></div></section></div>}
  </section>;
}
