import { useRef, useState } from "react";
import { Copy, Download, FileUp, BarChart3, X } from "lucide-react";
import type { ProjectRecord, DatasetRecord, ImportedImage, AnnotationClass } from "../datasets/types";
import { duplicateProject, exportProject, importProjectFile } from "./projectArchive";
import { getAnnotation } from "../../storage/database";

type Props = { project: ProjectRecord; datasets: DatasetRecord[]; images: ImportedImage[]; onRefresh: () => Promise<void>; onNotice: (message: string) => void; };
type Overview = { annotated: number; total: number; classes: Array<{ name: string; count: number; color: string }> };

export function ProjectActions({ project, datasets, images, onRefresh, onNotice }: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [overview, setOverview] = useState<Overview | null>(null);

  async function run(action: () => Promise<void>, success: string) {
    if (busy) return;
    setBusy(true);
    try { await action(); await onRefresh(); onNotice(success); }
    catch (error) { onNotice(error instanceof Error ? error.message : "Project action failed."); }
    finally { setBusy(false); }
  }
  async function showOverview() {
    if (overview || busy) return;
    setBusy(true);
    try {
      const projectImages = images.filter((image) => image.projectId === project.id);
      const annotations = await Promise.all(projectImages.map((image) => getAnnotation(image.id)));
      const annotated = annotations.filter((annotation) => Boolean(annotation && ((annotation.vectorObjects?.length ?? 0) > 0 || (annotation.polygons?.length ?? 0) > 0 || annotation.mask || annotation.instanceMask))).length;
      const classes = project.classes ?? [];
      const counts = new Map<number, number>();
      annotations.forEach((annotation) => {
        const objects = annotation?.vectorObjects;
        if (objects?.length) objects.forEach((object) => counts.set(object.classValue, (counts.get(object.classValue) ?? 0) + 1));
        else annotation?.polygons?.forEach((polygon) => counts.set(polygon.classValue, (counts.get(polygon.classValue) ?? 0) + 1));
      });
      setOverview({ annotated, total: projectImages.length, classes: classes.map((item: AnnotationClass) => ({ name: item.name, color: item.color, count: counts.get(item.value) ?? 0 })) });
    } catch (error) { onNotice(error instanceof Error ? error.message : "Could not calculate project statistics."); }
    finally { setBusy(false); }
  }
  return <div className="pm-project-tools">
    <button className="icon-button small" title="Project overview" aria-label={"Project overview for " + project.name} onClick={() => void showOverview()} disabled={busy}><BarChart3 size={14} /></button>
    <button className="icon-button small" title="Duplicate project" aria-label={"Duplicate " + project.name} onClick={() => void run(async () => { await duplicateProject(project.id); }, "Project duplicated with its datasets, images, and annotations.")} disabled={busy}><Copy size={14} /></button>
    <button className="icon-button small" title="Export project backup" aria-label={"Export " + project.name} onClick={() => void run(async () => { await exportProject(project.id); }, "Project backup exported.")} disabled={busy}><Download size={14} /></button>
    <button className="icon-button small" title="Import project backup" aria-label={"Import a project backup for " + project.name} onClick={() => fileRef.current?.click()} disabled={busy}><FileUp size={14} /></button>
    <input ref={fileRef} type="file" accept=".json,.maskforge-project.json,application/json" hidden onChange={(event) => { const file = event.target.files?.[0]; if (file) void run(async () => { await importProjectFile(file); }, "Project backup imported."); event.currentTarget.value = ""; }} />
    {overview && (
      <div className="pm-dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setOverview(null); }}>
        <section className="pm-dialog pm-overview-dialog" role="dialog" aria-modal="true" aria-labelledby="pm-overview-title">
          <div className="pm-dialog-top"><span className="section-kicker">PROJECT INSIGHTS</span><button className="icon-button small" onClick={() => setOverview(null)} aria-label="Close project overview"><X size={15} /></button></div>
          <h2 id="pm-overview-title">{project.name}</h2>
          <p className="pm-dialog-subtitle">Annotation coverage and class distribution</p>
          <div className="pm-overview-metrics"><span><b>{datasets.filter((item) => item.projectId === project.id).length}</b> datasets</span><span><b>{overview.total}</b> images</span><span><b>{overview.annotated}</b> annotated</span></div>
          <div className="pm-progress"><span style={{ width: (overview.total ? overview.annotated / overview.total * 100 : 0) + "%" }} /></div>
          <small className="pm-overview-coverage">{overview.total ? Math.round(overview.annotated / overview.total * 100) : 0}% annotation coverage</small>
          <div className="pm-class-stats"><strong>Class distribution</strong>{overview.classes.length ? overview.classes.map((item) => <div key={item.name}><i style={{ background: item.color }} /><span>{item.name}</span><b>{item.count}</b></div>) : <small>No project classes defined yet.</small>}</div>
          <div className="pm-dialog-actions"><button className="cancel-button" onClick={() => setOverview(null)}>Close</button></div>
        </section>
      </div>
    )}
  </div>;
}
