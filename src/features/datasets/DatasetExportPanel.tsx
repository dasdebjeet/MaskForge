import { useEffect, useMemo, useState } from "react";
import { Archive, AlertTriangle, CheckCircle2, Download, FileJson, LoaderCircle, RefreshCw } from "lucide-react";
import { getDatasetExports, saveDatasetExport } from "../../storage/database";
import type { DatasetExportRecord, DatasetRecord, ImportedImage, ProjectRecord } from "./types";
import { buildDatasetSnapshot } from "./datasetExport";

type Props = { dataset: DatasetRecord; images: ImportedImage[]; projects: ProjectRecord[]; onNotice: (message: string) => void };
function downloadSnapshot(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url; anchor.download = fileName; anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}
function formatBytes(bytes: number) {
  return bytes >= 1024 * 1024 ? (bytes / (1024 * 1024)).toFixed(1) + " MB" : (bytes / 1024).toFixed(0) + " KB";
}
export function DatasetExportPanel({ dataset, images, projects, onNotice }: Props) {
  const [history, setHistory] = useState<DatasetExportRecord[]>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const unassigned = useMemo(() => images.filter(image => (image.splitByDataset?.[dataset.id] ?? "unassigned") === "unassigned").length, [images, dataset.id]);

  async function refreshHistory() {
    try { setHistory(await getDatasetExports(dataset.id)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not load export history."); }
  }
  useEffect(() => { void refreshHistory(); }, [dataset.id]);

  async function createExport() {
    if (busy || !images.length) return;
    setBusy(true); setProgress(0); setError("");
    try {
      const result = await buildDatasetSnapshot(dataset, images, projects, checked => setProgress(checked));
      const record: DatasetExportRecord = {
        id: result.manifest.snapshotId, datasetId: dataset.id, datasetName: dataset.name,
        createdAt: Date.now(), fileName: result.fileName, size: result.blob.size, blob: result.blob,
        imageCount: images.length, projectCount: projects.length, unassignedCount: unassigned,
      };
      await saveDatasetExport(record);
      downloadSnapshot(result.blob, result.fileName);
      await refreshHistory();
      onNotice("Immutable dataset snapshot exported and saved to local export history.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create the dataset snapshot.");
    } finally { setBusy(false); }
  }

  return <section className="dataset-export-panel" aria-labelledby="dataset-export-title">
    <div className="dataset-export-heading">
      <div><span className="section-kicker"><Archive size={12}/> DATASET EXPORT</span><h2 id="dataset-export-title">Reproducible snapshot</h2><p>Capture the dataset, split assignments, source images and project-scoped annotations as one immutable package.</p></div>
      <button className="dataset-primary-button" type="button" disabled={busy || !images.length || unassigned > 0} onClick={() => void createExport()}>
        {busy ? <LoaderCircle size={14} className="dataset-export-spinner"/> : <Download size={14}/>} {busy ? "Preparing…" : "Create snapshot"}
      </button>
    </div>
    {busy && <div className="dataset-export-progress"><div><span>Packaging original images and annotations</span><strong>{progress}/{images.length}</strong></div><div className="dataset-export-track"><span style={{ width: (images.length ? progress / images.length * 100 : 0) + "%" }}/></div></div>}
    {unassigned > 0 && <p className="dataset-export-warning"><AlertTriangle size={13}/> Assign all {unassigned} unassigned image(s) to Train, Validation or Test before exporting.</p>}
    {!unassigned && images.length > 0 && <p className="dataset-export-ready"><CheckCircle2 size={13}/> All {images.length} images have a split assignment. Missing originals are checked during packaging.</p>}
    {error && <p className="dataset-export-error" role="alert">{error}</p>}
    <div className="dataset-export-history">
      <div className="dataset-export-history-head"><h3>Export history</h3><button type="button" className="dataset-export-refresh" onClick={() => void refreshHistory()} aria-label="Refresh export history"><RefreshCw size={13}/></button></div>
      {history.length ? history.map(item => <article className="dataset-export-history-item" key={item.id}>
        <div className="dataset-export-file-icon"><FileJson size={16}/></div>
        <div className="dataset-export-file-meta"><strong>{new Date(item.createdAt).toLocaleString()}</strong><small>{item.imageCount} images · {item.projectCount} projects · {formatBytes(item.size)}</small><small className="dataset-export-file-name">{item.fileName}</small></div>
        <button className="dataset-row-action" type="button" title="Download this snapshot" aria-label={"Download snapshot from " + new Date(item.createdAt).toLocaleString()} onClick={() => downloadSnapshot(item.blob, item.fileName)}><Download size={14}/></button>
      </article>) : <div className="dataset-export-empty">No snapshots yet. Create one to preserve this dataset's current state.</div>}
    </div>
    <p className="dataset-export-footnote">Format: MaskForge Dataset Snapshot v1 (JSON). Includes original image bytes, SHA-256 checksums, split assignments, class palettes and isolated annotations for every linked project. This is a portable MaskForge archive, not a YOLO/COCO export.</p>
  </section>;
}
