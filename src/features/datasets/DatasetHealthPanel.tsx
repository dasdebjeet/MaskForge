import { useRef, useState } from "react";
import { Activity, AlertTriangle, CheckCircle2, Copy, LoaderCircle, RefreshCw, ShieldCheck, XCircle } from "lucide-react";
import type { ImportedImage } from "./types";
import { scanDatasetHealth, type DatasetHealthReport } from "./datasetHealth";

type Props = { images: ImportedImage[]; datasetId: string };

const issueLabels: Record<string, string> = {
  "missing-original": "Missing original",
  "unreadable-original": "Unreadable original",
  "size-mismatch": "File size mismatch",
  "dimension-mismatch": "Dimension mismatch",
  "broken-preview": "Broken thumbnail",
  "storage-read-error": "Storage read error",
};

export function DatasetHealthPanel({ images, datasetId }: Props) {
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [report, setReport] = useState<DatasetHealthReport | null>(null);
  const cancelled = useRef(false);

  async function runScan() {
    if (!images.length || running) return;
    cancelled.current = false;
    setRunning(true);
    setProgress(0);
    setReport(null);
    try {
      const result = await scanDatasetHealth(images, checked => setProgress(checked), () => cancelled.current, datasetId);
      setReport(result);
    } finally {
      setRunning(false);
    }
  }

  function cancelScan() {
    cancelled.current = true;
  }

  const issueCount = report?.issues.length ?? 0;
  const duplicateCount = report?.duplicates.reduce((total, group) => total + group.images.length - 1, 0) ?? 0;
  const leakageCount = report?.splitLeakage.length ?? 0;
  const hasFindings = issueCount > 0 || duplicateCount > 0 || leakageCount > 0;

  return (
    <section className="dataset-health-panel" aria-labelledby="dataset-health-title">
      <div className="dataset-health-heading">
        <div className="dataset-health-heading-copy">
          <span className="section-kicker"><Activity size={12} /> DATASET INTEGRITY</span>
          <h2 id="dataset-health-title">Health check</h2>
          <p>Verify source files, previews, dimensions and exact duplicates before you annotate or export.</p>
        </div>
        <div className="dataset-health-actions">
          {running ? (
            <button type="button" className="dataset-health-cancel" onClick={cancelScan}>Cancel scan</button>
          ) : (
            <button type="button" className="create-button dataset-health-run" onClick={() => void runScan()} disabled={!images.length}>
              <RefreshCw size={14} /> {report ? "Run again" : "Scan dataset"}
            </button>
          )}
        </div>
      </div>

      {running && (
        <div className="dataset-health-progress" role="status" aria-live="polite">
          <div className="dataset-health-progress-copy"><LoaderCircle size={14} /> Checked {progress} of {images.length} images…</div>
          <div className="dataset-health-progress-track"><span style={{ width: `${images.length ? (progress / images.length) * 100 : 0}%` }} /></div>
        </div>
      )}

      {!report && !running && (
        <div className="dataset-health-idle"><ShieldCheck size={17} /><span>Run a scan to check {images.length} image{images.length === 1 ? "" : "s"} in this dataset.</span></div>
      )}

      {report && (
        <div className="dataset-health-results">
          <div className="dataset-health-summary">
            <div className={hasFindings ? "dataset-health-state has-findings" : "dataset-health-state is-healthy"}>
              {hasFindings ? <AlertTriangle size={17} /> : <CheckCircle2 size={17} />}
              <span>{report.cancelled ? "Scan cancelled" : hasFindings ? "Issues found" : "All checks passed"}</span>
            </div>
            <div className="dataset-health-stat"><strong>{report.checked}/{report.total}</strong><span>images checked</span></div>
            <div className="dataset-health-stat"><strong>{issueCount}</strong><span>file issues</span></div>
            <div className="dataset-health-stat"><strong>{report.duplicates.length}</strong><span>duplicate groups</span></div>
            <div className="dataset-health-stat"><strong>{leakageCount}</strong><span>split leakage groups</span></div>
          </div>

          {report.hashingUnavailable && <p className="dataset-health-note">SHA-256 duplicate detection was unavailable for some files in this browser. File integrity checks still completed.</p>}

          {issueCount > 0 && (
            <div className="dataset-health-findings">
              <h3><XCircle size={14} /> File integrity</h3>
              {report.issues.map((issue, index) => (
                <div className="dataset-health-finding" key={issue.imageId + issue.kind + index}>
                  <div><strong>{issue.imageName}</strong><span>{issue.detail}</span></div>
                  <small>{issueLabels[issue.kind]}</small>
                </div>
              ))}
            </div>
          )}

          {report.splitLeakage.length > 0 && (
            <div className="dataset-health-findings">
              <h3><AlertTriangle size={14} /> Exact duplicates across splits</h3>
              {report.splitLeakage.map(group => (
                <div className="dataset-health-duplicate" key={group.fingerprint}>
                  <div>{group.images.map(image => <span key={image.id}>{image.name} <small>({image.split})</small></span>)}</div>
                  <small>Same source content assigned to different splits</small>
                </div>
              ))}
            </div>
          )}

          {report.duplicates.length > 0 && (
            <div className="dataset-health-findings">
              <h3><Copy size={14} /> Exact duplicate images</h3>
              {report.duplicates.map(group => (
                <div className="dataset-health-duplicate" key={group.fingerprint}>
                  <div>{group.images.map(image => <span key={image.id}>{image.name}</span>)}</div>
                  <small>Identical SHA-256 content</small>
                </div>
              ))}
            </div>
          )}

          {!hasFindings && !report.cancelled && <p className="dataset-health-clean">No missing originals, unreadable files, preview errors, dimension mismatches or exact duplicate files were detected.</p>}
          {report.cancelled && <p className="dataset-health-note">Partial results only. Run the scan again to check the remaining images.</p>}
        </div>
      )}
    </section>
  );
}
