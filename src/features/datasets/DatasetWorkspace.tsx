// CI validation touch: keep dataset gallery changes covered by push checks.
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpRight, Check, CircleHelp, Database, FolderPlus, ImagePlus, Link2, Pencil, Plus, Search, Trash2, Unlink, X } from "lucide-react";
import { CustomDropdown } from "../../components/CustomDropdown";
import { addImagesToDataset, applyDatasetSplitAssignments, deleteDataset, getDatasetProjectAnnotationAnalytics, linkDatasetToProject, removeImagesFromDataset, renameDataset, saveDataset, unlinkDatasetFromProject, updateDatasetImageSplit } from "../../storage/database";
import type { DatasetRecord, DatasetSplit, DatasetSplitConfig, ImportedImage, ProjectDatasetLink, ProjectRecord } from "./types";
import { DatasetHealthPanel } from "./DatasetHealthPanel";
import { DatasetReadinessPanel } from "./DatasetReadinessPanel";
import { DatasetExportPanel } from "./DatasetExportPanel";
import { DatasetFrameworkExportPanel } from "./DatasetFrameworkExportPanel";

type Props = {
  datasets: DatasetRecord[];
  projects: ProjectRecord[];
  images: ImportedImage[];
  links: ProjectDatasetLink[];
  onRefresh: () => Promise<void>;
  onOpenImage: (image: ImportedImage, projectId: string) => void;
  onNotice: (message: string) => void;
};

const splitLabels: Record<DatasetSplit, string> = {
  unassigned: "Unassigned",
  train: "Train",
  validation: "Validation",
  test: "Test",
};

function getSplitAllocation(total: number, ratios: { train: number; validation: number; test: number }) {
  const raw = [
    { split: "train" as const, value: total * ratios.train / 100 },
    { split: "validation" as const, value: total * ratios.validation / 100 },
    { split: "test" as const, value: total * ratios.test / 100 },
  ];
  const counts = raw.map(item => Math.floor(item.value));
  let remaining = total - counts.reduce((sum, count) => sum + count, 0);
  const priority = raw.map((item, index) => ({ index, fraction: item.value - counts[index] }))
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index);
  for (let i = 0; i < remaining; i++) counts[priority[i].index] += 1;
  return { train: counts[0], validation: counts[1], test: counts[2] };
}

function seededRandom(seed: number) {
  let state = seed >>> 0;
  return () => {
    state += 0x6D2B79F5;
    let value = state;
    value = Math.imul(value ^ value >>> 15, value | 1);
    value ^= value + Math.imul(value ^ value >>> 7, value | 61);
    return ((value ^ value >>> 14) >>> 0) / 4294967296;
  };
}

const formatBytes = (bytes: number) => bytes >= 1024 * 1024 * 1024
  ? (bytes / (1024 * 1024 * 1024)).toFixed(2) + " GB"
  : bytes >= 1024 * 1024 ? (bytes / (1024 * 1024)).toFixed(1) + " MB" : (bytes / 1024).toFixed(0) + " KB";

export function DatasetWorkspace({ datasets, projects, images, links, onRefresh, onOpenImage, onNotice }: Props) {
  const [activeId, setActiveId] = useState("");
  const [query, setQuery] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [linkProjectId, setLinkProjectId] = useState("");
  const [selectedImages, setSelectedImages] = useState<string[]>([]);
  const [showAddImages, setShowAddImages] = useState(false);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showAutoSplitModal, setShowAutoSplitModal] = useState(false);
  const [showAllImages, setShowAllImages] = useState(false);
  const [showDatasetHelp, setShowDatasetHelp] = useState(false);
  const [showRenameModal, setShowRenameModal] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [renameName, setRenameName] = useState("");
  const [renameDescription, setRenameDescription] = useState("");
  const [galleryQuery, setGalleryQuery] = useState("");
  const [gallerySplit, setGallerySplit] = useState<DatasetSplit | "all">("all");
  const [splitRatios, setSplitRatios] = useState({ train: 80, validation: 10, test: 10 });
  const [shuffleBeforeSplit, setShuffleBeforeSplit] = useState(true);
  const [splitSeed, setSplitSeed] = useState(() => Math.floor(Math.random() * 2_147_483_647));
  const [busy, setBusy] = useState(false);
  const datasetPreviewRef = useRef<HTMLDivElement>(null);
  const [previewColumnCount, setPreviewColumnCount] = useState(4);

  const activeDataset = datasets.find(dataset => dataset.id === activeId) ?? datasets[0];
  const activeLinks = links.filter(link => link.datasetId === activeDataset?.id);
  const linkedProjects = projects.filter(project => activeLinks.some(link => link.projectId === project.id));
  const linkedProjectIds = useMemo(() => links.filter(link => link.datasetId === activeDataset?.id).map(link => link.projectId), [links, activeDataset?.id]);
  const datasetImages = useMemo(() => images.filter(image => (image.datasetIds ?? [image.datasetId]).includes(activeDataset?.id ?? "")), [images, activeDataset?.id]);
  const visibleLibraryImages = useMemo(() => {
    const term = query.trim().toLowerCase();
    return images.filter(image => !((image.datasetIds ?? [image.datasetId]).includes(activeDataset?.id ?? "")) && (!term || image.name.toLowerCase().includes(term)));
  }, [images, query, activeDataset?.id]);
  const allVisibleLibraryImagesSelected = visibleLibraryImages.length > 0 && visibleLibraryImages.every(image => selectedImages.includes(image.id));
  function toggleVisibleLibrarySelection() {
    const visibleIds = visibleLibraryImages.map(image => image.id);
    setSelectedImages(current => allVisibleLibraryImagesSelected
      ? current.filter(id => !visibleIds.includes(id))
      : [...new Set([...current, ...visibleIds])]);
  }
  const splitCounts = useMemo(() => datasetImages.reduce((counts, image) => {
    const split = image.splitByDataset?.[activeDataset?.id ?? ""] ?? "unassigned";
    counts[split] += 1;
    return counts;
  }, { unassigned: 0, train: 0, validation: 0, test: 0 }), [datasetImages, activeDataset?.id]);
  const previewImages = datasetImages.slice(0, previewColumnCount * 2);
  const galleryImages = useMemo(() => {
    const term = galleryQuery.trim().toLowerCase();
    return datasetImages.filter(image => {
      const split = image.splitByDataset?.[activeDataset?.id ?? ""] ?? "unassigned";
      return (!term || image.name.toLowerCase().includes(term)) && (gallerySplit === "all" || split === gallerySplit);
    });
  }, [datasetImages, galleryQuery, gallerySplit, activeDataset?.id]);
  useEffect(() => {
    const container = datasetPreviewRef.current;
    if (!container) return;
    const updateColumns = () => {
      const compact = window.matchMedia("(max-width: 680px)").matches;
      const padding = compact ? 14 : 16;
      const gap = compact ? 7 : 8;
      const minCardWidth = compact ? 136 : 156;
      const availableWidth = container.clientWidth - padding;
      if (availableWidth <= 0) return;
      const fittedColumns = Math.max(1, Math.floor((availableWidth + gap) / (minCardWidth + gap)));
      const columns = compact ? Math.min(2, fittedColumns) : fittedColumns;
      setPreviewColumnCount(current => current === columns ? current : columns);
    };
    updateColumns();
    const observer = new ResizeObserver(updateColumns);
    observer.observe(container);
    return () => observer.disconnect();
  }, [activeDataset?.id, datasetImages.length]);

  const totalBytes = datasetImages.reduce((total, image) => total + image.size, 0);
  const assignedCount = splitCounts.train + splitCounts.validation + splitCounts.test;
  const assignedPercent = datasetImages.length ? Math.round(assignedCount / datasetImages.length * 100) : 0;
  const splitRatioTotal = splitRatios.train + splitRatios.validation + splitRatios.test;
  const splitRatiosValid = splitRatioTotal === 100 && Object.values(splitRatios).every(value => Number.isInteger(value) && value >= 0 && value <= 100);
  const splitPreviewCounts = splitRatiosValid ? getSplitAllocation(datasetImages.length, splitRatios) : null;
  const [annotationAnalytics, setAnnotationAnalytics] = useState<Awaited<ReturnType<typeof getDatasetProjectAnnotationAnalytics>>>([]);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const datasetImageIds = useMemo(() => datasetImages.map(image => image.id), [datasetImages]);

  useEffect(() => {
    let cancelled = false;
    if (!activeDataset || !linkedProjectIds.length) {
      setAnnotationAnalytics([]);
      setAnalyticsLoading(false);
      return;
    }
    setAnalyticsLoading(true);
    getDatasetProjectAnnotationAnalytics(datasetImageIds, linkedProjectIds)
      .then(result => { if (!cancelled) setAnnotationAnalytics(result); })
      .catch(() => { if (!cancelled) setAnnotationAnalytics([]); })
      .finally(() => { if (!cancelled) setAnalyticsLoading(false); });
    return () => { cancelled = true; };
  }, [activeDataset?.id, datasetImageIds, linkedProjectIds]);

  async function createDataset() {
    const cleanName = name.trim();
    if (!cleanName || busy) return;
    setBusy(true);
    const now = Date.now();
    const dataset: DatasetRecord = { id: crypto.randomUUID(), name: cleanName, description: description.trim(), imageCount: 0, createdAt: now, updatedAt: now };
    try {
      await saveDataset(dataset);
      setName(""); setDescription(""); setActiveId(dataset.id); setShowCreateModal(false); setShowAllImages(false);
      await onRefresh();
      onNotice("Dataset “" + cleanName + "” created. It is ready to be linked to projects and populated from the Image Library.");
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "Could not create the dataset.");
    } finally { setBusy(false); }
  }

  async function attachProject() {
    if (!activeDataset || !linkProjectId || busy) return;
    setBusy(true);
    try {
      await linkDatasetToProject(activeDataset.id, linkProjectId);
      await onRefresh();
      setLinkProjectId("");
      onNotice("Dataset linked to the selected project. Annotation work remains isolated per project.");
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "Could not link this dataset.");
    } finally { setBusy(false); }
  }

  async function addSelectedImages() {
    if (!activeDataset || !selectedImages.length || busy) return;
    setBusy(true);
    try {
      await addImagesToDataset(selectedImages, activeDataset.id);
      await onRefresh();
      setSelectedImages([]); setShowAddImages(false);
      onNotice("Added the selected library images to “" + activeDataset.name + "” without copying their original files.");
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "Could not add images to this dataset.");
    } finally { setBusy(false); }
  }

  async function setSplit(imageId: string, split: DatasetSplit) {
    if (!activeDataset || busy) return;
    try {
      await updateDatasetImageSplit(activeDataset.id, imageId, split);
      await onRefresh();
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "Could not update the image split.");
    }
  }

  async function autoAssignSplits() {
    if (!activeDataset || !datasetImages.length || busy) return;
    const totalRatio = splitRatios.train + splitRatios.validation + splitRatios.test;
    if (totalRatio !== 100 || Object.values(splitRatios).some(value => !Number.isInteger(value) || value < 0 || value > 100)) {
      onNotice("Split ratios must be whole numbers that add up to 100%.");
      return;
    }
    setBusy(true);
    try {
      const counts = getSplitAllocation(datasetImages.length, splitRatios);
      const ordered = [...datasetImages];
      if (shuffleBeforeSplit) {
        const random = seededRandom(splitSeed);
        for (let index = ordered.length - 1; index > 0; index--) {
          const swapIndex = Math.floor(random() * (index + 1));
          [ordered[index], ordered[swapIndex]] = [ordered[swapIndex], ordered[index]];
        }
      }
      const assignments = ordered.map((image, index) => ({
        imageId: image.id,
        split: index < counts.train ? "train" as const
          : index < counts.train + counts.validation ? "validation" as const : "test" as const,
      }));
      const config: DatasetSplitConfig = { ...splitRatios, shuffle: shuffleBeforeSplit, seed: splitSeed, assignedAt: Date.now() };
      await applyDatasetSplitAssignments(activeDataset.id, assignments, config);
      await onRefresh();
      setShowAutoSplitModal(false);
      onNotice(`Assigned ${counts.train} train, ${counts.validation} validation and ${counts.test} test images. Seed: ${splitSeed}.`);
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "Could not automatically assign dataset splits.");
    } finally { setBusy(false); }
  }

  async function removeImage(imageId: string) {
    if (!activeDataset || busy) return;
    setBusy(true);
    try {
      await removeImagesFromDataset([imageId], activeDataset.id);
      await onRefresh();
      onNotice("Image removed from this dataset. The global library original was kept.");
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "Could not remove the image from this dataset.");
    } finally { setBusy(false); }
  }

  function openRenameModal() {
    if (!activeDataset) return;
    setRenameName(activeDataset.name);
    setRenameDescription(activeDataset.description ?? "");
    setShowRenameModal(true);
  }

  async function renameActiveDataset() {
    if (!activeDataset || busy || !renameName.trim()) return;
    setBusy(true);
    try {
      await renameDataset(activeDataset.id, renameName, renameDescription);
      await onRefresh();
      setShowRenameModal(false);
      onNotice("Dataset collection renamed.");
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "Could not rename the dataset.");
    } finally { setBusy(false); }
  }

  async function deleteActiveDataset() {
    if (!activeDataset || busy) return;
    const deletedId = activeDataset.id;
    setBusy(true);
    try {
      await deleteDataset(deletedId);
      setActiveId(datasets.find(dataset => dataset.id !== deletedId)?.id ?? "");
      setSelectedImages([]);
      setShowAddImages(false);
      setShowAllImages(false);
      setShowDeleteModal(false);
      await onRefresh();
      onNotice("Dataset deleted. Global image originals and other collection memberships were preserved.");
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "Could not delete the dataset.");
    } finally { setBusy(false); }
  }

  async function detachProject(projectId: string) {
    if (!activeDataset || busy) return;
    setBusy(true);
    try {
      await unlinkDatasetFromProject(activeDataset.id, projectId);
      await onRefresh();
      onNotice("Dataset unlinked from the project. The dataset and its images were kept.");
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "Could not unlink the project.");
    } finally { setBusy(false); }
  }

  return <section className="dataset-workspace dataset-v2 dataset-page">
    <header className="dataset-page-header">
      <div className="date-line"><span className="date-rule" /> WORKSPACE / DATASETS <span className="date-dot">•</span> COLLECTION LIBRARY</div>
      <div className="dataset-page-title-row">
        <div><h1>Datasets,<br /><em>in good order.</em></h1><p>Build reusable image collections for computer-vision work. Keep assets organised, splits balanced, and project access clear.</p></div>
        <div className="dataset-header-actions"><button className="dataset-help-button" type="button" onClick={() => setShowDatasetHelp(true)} aria-haspopup="dialog"><CircleHelp size={15}/> Help</button><div className="dataset-total-pill"><Database size={14}/><strong>{datasets.length.toString().padStart(2, "0")}</strong><span>COLLECTIONS</span></div></div>
      </div>

    </header>


    <div className="dataset-page-layout">
      <div className="dataset-page-main">
      <div className="dataset-page-summary">
        <div><span>IMAGE ASSETS</span><strong>{images.length.toLocaleString()}</strong><small>Available in your global library</small></div>
        <div><span>DATASETS</span><strong>{datasets.length.toLocaleString()}</strong><small>Reusable collections</small></div>
        <div><span>PROJECT LINKS</span><strong>{links.length.toLocaleString()}</strong><small>Dataset access connections</small></div>
      </div>
        {!datasets.length ? <div className="dataset-first-empty"><div className="dataset-empty-symbol"><Database size={25}/></div><h2>Your dataset workspace starts here</h2><p>Create a collection, then bring in images from the Image Library. Your original files stay in one place.</p><button className="dataset-secondary-button" onClick={() => setShowCreateModal(true)}><Plus size={14}/> Create your first dataset</button></div> : activeDataset ? <div className="dataset-v2-detail dataset-studio-detail">
          <div className="dataset-detail-topline"><span>COLLECTION OVERVIEW</span><span className="dataset-detail-id">ID / {activeDataset.id.slice(0, 8).toUpperCase()}</span></div>
          <div className="dataset-v2-detail-head dataset-studio-detail-head">
            <div><h2>{activeDataset.name}</h2><p>{activeDataset.description || "A reusable image collection for computer-vision workflows."}</p></div>
            <div className="dataset-collection-actions">
              <button className="dataset-secondary-button" type="button" disabled={busy} onClick={openRenameModal}><Pencil size={13}/> Rename</button>
              <button className="dataset-danger-button" type="button" disabled={busy} onClick={() => setShowDeleteModal(true)}><Trash2 size={13}/> Delete</button>
              <button className="dataset-primary-button" type="button" onClick={() => setShowAddImages(value => !value)}><ImagePlus size={15}/>{showAddImages ? "Close library" : "Add images"}</button>
            </div>
          </div>

          <div className="dataset-overview-metrics">
            <div className="dataset-overview-main"><span>SOURCE IMAGES</span><strong>{datasetImages.length.toLocaleString()}</strong><small>{formatBytes(totalBytes)} of original image data</small></div>
            <div><span>ASSIGNED TO SPLITS</span><strong>{assignedPercent}%</strong><small>{assignedCount} of {datasetImages.length} images</small></div>
            <div><span>PROJECT ACCESS</span><strong>{linkedProjects.length}</strong><small>{linkedProjects.length === 1 ? "Linked project" : "Linked projects"}</small></div>
          </div>

          <div className="dataset-split-overview">
            <div className="dataset-split-heading"><div><span className="section-kicker">DATA SPLITS</span><small>Allocation across your collection</small></div><strong>{assignedCount} / {datasetImages.length} assigned</strong></div>
            <div className="dataset-split-bar" role="img" aria-label={`Train ${splitCounts.train}, validation ${splitCounts.validation}, test ${splitCounts.test}, unassigned ${splitCounts.unassigned}`}>
              {datasetImages.length > 0 && <><span className="train" style={{width: (splitCounts.train / datasetImages.length * 100) + "%"}}/><span className="validation" style={{width: (splitCounts.validation / datasetImages.length * 100) + "%"}}/><span className="test" style={{width: (splitCounts.test / datasetImages.length * 100) + "%"}}/></>}
            </div>
            <div className="dataset-split-legend">
              <span><i className="train"/>Train <b>{splitCounts.train}</b></span><span><i className="validation"/>Validation <b>{splitCounts.validation}</b></span><span><i className="test"/>Test <b>{splitCounts.test}</b></span><span><i className="unassigned"/>Unassigned <b>{splitCounts.unassigned}</b></span>
            </div>
          </div>

          <section className="dataset-annotation-analytics">
            <div className="dataset-section-heading"><div><span className="section-kicker">ANNOTATION COVERAGE</span><p>Saved labels are measured separately for each linked project.</p></div><span className="dataset-analytics-state">{analyticsLoading ? "Updating…" : linkedProjects.length + (linkedProjects.length === 1 ? " project" : " projects")}</span></div>
            {!linkedProjects.length ? <div className="dataset-analytics-empty">Link a project to see its annotation coverage and class distribution.</div> : <div className="dataset-analytics-projects">
              {linkedProjects.map(project => {
                const stats = annotationAnalytics.find(item => item.projectId === project.id);
                const annotated = stats?.annotatedImages ?? 0;
                const coverage = datasetImages.length ? Math.round(annotated / datasetImages.length * 100) : 0;
                return <article className="dataset-analytics-project" key={project.id}>
                  <div className="dataset-analytics-project-head"><div><strong>{project.name}</strong><small>{project.taskType ? project.taskType.replaceAll("-", " ") : "Computer vision project"}</small></div><span>{annotated} / {datasetImages.length} labelled</span></div>
                  <div className="dataset-analytics-progress" role="img" aria-label={project.name + ": " + coverage + "% annotation coverage"}><span style={{ width: coverage + "%" }}/></div>
                  <div className="dataset-analytics-foot"><span>{coverage}% coverage</span><span>{datasetImages.length - annotated} without saved labels</span><span>{stats?.annotationObjects ?? 0} vector objects</span></div>
                  {stats?.classCounts.length ? <div className="dataset-analytics-classes">{stats.classCounts.map(item => <span key={item.value}><i/> {item.name} <b>{item.count}</b></span>)}</div> : <p className="dataset-analytics-no-classes">No vector class instances recorded for this project yet.</p>}
                </article>;
              })}
            </div>}
            <p className="dataset-analytics-note">Coverage counts images with saved vector or raster annotation data. Class counts include vector objects only; each project's annotations remain isolated.</p>
          </section>





          <section className="dataset-contents-section">
          {showAddImages && <section className="dataset-v2-library dataset-library-panel">
            <div className="dataset-v2-library-head"><div><span className="section-kicker">IMAGE LIBRARY</span><p>Choose existing assets to include. Source files are not copied.</p></div><div className="dataset-v2-library-controls"><button className="dataset-secondary-button" type="button" onClick={toggleVisibleLibrarySelection} disabled={!visibleLibraryImages.length || busy}><Check size={13}/>{allVisibleLibraryImagesSelected ? "Clear selection" : "Select all"}</button><label className="search-field"><Search size={14}/><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search library…"/></label></div></div>
            {visibleLibraryImages.length ? <div className="dataset-v2-library-grid">{visibleLibraryImages.map(image => <label key={image.id} className={"dataset-v2-library-image" + (selectedImages.includes(image.id) ? " selected" : "")}><input type="checkbox" checked={selectedImages.includes(image.id)} onChange={() => setSelectedImages(current => current.includes(image.id) ? current.filter(id => id !== image.id) : [...current, image.id])}/><img src={image.thumbnailUrl} alt=""/><span title={image.name}>{image.name}</span>{selectedImages.includes(image.id) && <i className="dataset-library-check"><Check size={11}/></i>}</label>)}</div> : <p className="dataset-v2-empty-note">No unassigned library images match this search.</p>}
            <div className="dataset-v2-library-actions"><span>{selectedImages.length} selected</span><button className="dataset-primary-button" disabled={!selectedImages.length || busy} onClick={() => void addSelectedImages()}><Plus size={14}/> Add selected images</button></div>
          </section>}
            <div className="dataset-contents-heading"><div><span className="section-kicker">DATASET CONTENTS</span><p>Manage split assignments and open images in the annotation studio.</p></div><div className="dataset-contents-tools"><span className="dataset-contents-count">{datasetImages.length} {datasetImages.length === 1 ? "image" : "images"}</span></div></div>
            {datasetImages.length ? <><div ref={datasetPreviewRef} className="dataset-v2-image-list dataset-studio-image-list">{previewImages.map(image => {
              const split = image.splitByDataset?.[activeDataset.id] ?? "unassigned";
              const linkedProjectId = linkedProjects[0]?.id;
              const scopedImage = linkedProjectId ? { ...image, projectId: linkedProjectId, datasetId: activeDataset.id } : image;
              return <article className="dataset-v2-image-row dataset-studio-image-row" key={image.id}><div className="dataset-studio-image-preview"><img src={image.thumbnailUrl} alt={image.name}/><span className={"dataset-split-tag " + split}>{splitLabels[split]}</span></div><div className="dataset-v2-image-meta"><strong title={image.name}>{image.name}</strong><small>{image.width} × {image.height} <i>·</i> {formatBytes(image.size)}</small></div><div className="dataset-studio-image-actions"><CustomDropdown className="dataset-image-split-picker" ariaLabel={"Split for " + image.name} value={split} onChange={value => void setSplit(image.id, value as DatasetSplit)} options={Object.entries(splitLabels).map(([value,label]) => ({ value, label }))}/>{linkedProjectId ? <button className="dataset-row-action" aria-label={"Annotate " + image.name} title="Open in annotation studio" onClick={() => onOpenImage(scopedImage, linkedProjectId)}><ArrowUpRight size={15}/></button> : <span className="dataset-v2-link-required">Link a project to annotate</span>}<button className="dataset-row-action dataset-v2-remove-image" type="button" title="Remove from this dataset" aria-label={"Remove " + image.name + " from this dataset"} disabled={busy} onClick={() => void removeImage(image.id)}><X size={14}/></button></div></article>;
            })}</div>{datasetImages.length > previewImages.length && <div className="dataset-contents-view-more"><span>Showing {previewImages.length.toLocaleString()} of {datasetImages.length.toLocaleString()} images · two-row preview</span><button className="dataset-secondary-button" type="button" onClick={() => setShowAllImages(true)}>View all images <ArrowUpRight size={13}/></button></div>}</> : <div className="dataset-contents-empty"><div><ImagePlus size={22}/></div><h3>No images in this collection yet</h3><p>Add existing assets from the Image Library to start assigning training splits.</p><button className="dataset-secondary-button" onClick={() => setShowAddImages(true)}><FolderPlus size={14}/> Browse Image Library</button></div>}
          </section>
          <DatasetHealthPanel images={datasetImages} datasetId={activeDataset.id} onUpdateSplit={async (imageId, split) => { await updateDatasetImageSplit(activeDataset.id, imageId, split); await onRefresh(); }} />
          <DatasetReadinessPanel datasetId={activeDataset.id} images={datasetImages} projects={linkedProjects} />
          <DatasetExportPanel dataset={activeDataset} images={datasetImages} projects={linkedProjects} onNotice={onNotice} />
          <DatasetFrameworkExportPanel dataset={activeDataset} images={datasetImages} projects={linkedProjects} onNotice={onNotice} />

        </div> : null}
      </div>
      <div className="dataset-page-sidebar" role="complementary" aria-label="Dataset collections and project access">
      <section className="dataset-create-card dataset-create-sidebar">
        <div className="dataset-create-intro"><span className="section-kicker">START A COLLECTION</span><h2>Build a reusable collection</h2><p>Bring your image assets together for a project.</p></div>
        <button className="dataset-primary-button" type="button" onClick={() => setShowCreateModal(true)}><Plus size={15}/> Create dataset</button>
      </section>
      <section className="dataset-collection-browser" aria-label="Your dataset collections">
        <div className="dataset-collection-browser-head">
          <div><span className="section-kicker">DATASET LIBRARY</span><h2>Your collections</h2><p>Select a collection to manage its images, splits and project access.</p></div>
          <span className="dataset-collection-total">{datasets.length} {datasets.length === 1 ? "collection" : "collections"}</span>
        </div>
        {datasets.length ? <div className="dataset-collection-grid">
          {datasets.map(dataset => {
            const count = images.filter(image => (image.datasetIds ?? [image.datasetId]).includes(dataset.id)).length;
            const projectCount = links.filter(link => link.datasetId === dataset.id).length;
            const active = dataset.id === activeDataset?.id;
            return <button key={dataset.id} className={"dataset-collection-card" + (active ? " active" : "")} aria-current={active ? "true" : undefined} onClick={() => { setActiveId(dataset.id); setSelectedImages([]); setShowAddImages(false); setLinkProjectId(""); setShowAllImages(false); setGalleryQuery(""); setGallerySplit("all"); }}>
              <span className="dataset-collection-card-main"><strong>{dataset.name}</strong><small>{dataset.description || "Reusable image collection"}</small></span>
              <span className="dataset-collection-card-stats"><span><b>{count.toLocaleString()}</b><small>{count === 1 ? "image" : "images"}</small></span><span><b>{projectCount.toLocaleString()}</b><small>{projectCount === 1 ? "project" : "projects"}</small></span></span>
              <span className="dataset-collection-card-state">{active ? "Selected" : "Open collection"}</span>
              <ArrowUpRight size={15} className="dataset-collection-card-arrow"/>
            </button>;
          })}
        </div> : <p className="dataset-collection-empty">No collections yet. Create your first dataset above.</p>}
        <p className="dataset-collection-browser-note"><ImagePlus size={13}/> Images are referenced from your global library — never duplicated.</p>
      </section>
        {activeDataset ?           <section className="dataset-project-access">
            <div className="dataset-section-heading"><div><span className="section-kicker">PROJECT ACCESS</span><p>Choose which projects can use this dataset. Annotations stay project-specific.</p></div></div>
            <div className="dataset-project-access-content">
              <div className="dataset-access-list">{linkedProjects.length ? linkedProjects.map(project => <article className="dataset-access-project" key={project.id}><span className="dataset-access-project-mark">{project.name.slice(0, 2).toUpperCase()}</span><span className="dataset-access-project-copy"><strong>{project.name}</strong></span><button className="dataset-access-unlink" type="button" title={"Unlink " + project.name} aria-label={"Unlink dataset from " + project.name} disabled={busy} onClick={() => void detachProject(project.id)}><Unlink size={13}/><span>Unlink</span></button></article>) : <div className="dataset-access-empty"><span className="dataset-access-empty-icon"><FolderPlus size={17}/></span><div><strong>No project access yet</strong><p>Link a project to make this dataset available for annotation. The collection itself stays reusable.</p></div></div>}</div>
              <div className="dataset-access-add"><CustomDropdown className="dataset-project-picker" ariaLabel="Choose project to link" value={linkProjectId} onChange={setLinkProjectId} placeholder="Select a project…" disabled={busy || !projects.some(project => !activeLinks.some(link => link.projectId === project.id))} options={projects.filter(project => !activeLinks.some(link => link.projectId === project.id)).map(project => ({ value: project.id, label: project.name }))}/><button className="dataset-secondary-button" disabled={!linkProjectId || busy} onClick={() => void attachProject()}><Link2 size={14}/> Link project</button></div>
            </div>
          </section> : <section className="dataset-project-access"><div className="dataset-section-heading"><div><span className="section-kicker">PROJECT ACCESS</span><p>Select a collection to manage its connected projects.</p></div></div><div className="dataset-access-empty"><span className="dataset-access-empty-icon"><FolderPlus size={17}/></span><div><strong>No collection selected</strong><p>Create or select a dataset to manage project access.</p></div></div></section>}
      </div>
    </div>

    {showRenameModal && activeDataset && <div className="dataset-create-modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setShowRenameModal(false); }}>
      <form className="dataset-create-modal" role="dialog" aria-modal="true" aria-labelledby="dataset-rename-title" onSubmit={event => { event.preventDefault(); void renameActiveDataset(); }}>
        <div className="dataset-create-modal-heading"><div><span className="section-kicker">COLLECTION SETTINGS</span><h2 id="dataset-rename-title">Rename collection</h2><p>Update the collection name or its description. Images, splits and project access stay unchanged.</p></div><button className="dataset-row-action" type="button" aria-label="Close rename dialog" onClick={() => setShowRenameModal(false)}><X size={16}/></button></div>
        <label className="dataset-create-modal-field"><span>COLLECTION NAME</span><input autoFocus required maxLength={80} value={renameName} onChange={event => setRenameName(event.target.value)} placeholder="Dataset name"/></label>
        <label className="dataset-create-modal-field"><span>DESCRIPTION</span><textarea rows={3} maxLength={300} value={renameDescription} onChange={event => setRenameDescription(event.target.value)} placeholder="Optional description"/></label>
        <div className="dataset-create-modal-actions"><button className="dataset-secondary-button" type="button" disabled={busy} onClick={() => setShowRenameModal(false)}>Cancel</button><button className="dataset-primary-button" type="submit" disabled={busy || !renameName.trim()}>Save changes</button></div>
      </form>
    </div>}
    {showDeleteModal && activeDataset && <div className="dataset-create-modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setShowDeleteModal(false); }}>
      <section className="dataset-create-modal" role="dialog" aria-modal="true" aria-labelledby="dataset-delete-title">
        <div className="dataset-create-modal-heading"><div><span className="section-kicker">PERMANENT ACTION</span><h2 id="dataset-delete-title">Delete collection?</h2><p>Delete <strong>{activeDataset.name}</strong> and its project links, split assignments and saved snapshot history.</p></div><button className="dataset-row-action" type="button" aria-label="Close delete dialog" onClick={() => setShowDeleteModal(false)}><X size={16}/></button></div>
        <p className="dataset-delete-preserve-note">Your original images remain in the global Image Library. If an image belongs to another collection, that membership and its split assignment are kept.</p>
        <div className="dataset-create-modal-actions"><button className="dataset-secondary-button" type="button" disabled={busy} onClick={() => setShowDeleteModal(false)}>Keep collection</button><button className="dataset-danger-button" type="button" disabled={busy} onClick={() => void deleteActiveDataset()}>{busy ? "Deleting…" : "Delete collection"}</button></div>
      </section>
    </div>}
    {showDatasetHelp && <div className="dataset-create-modal-backdrop dataset-help-modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setShowDatasetHelp(false); }}>
      <section className="dataset-create-modal dataset-help-modal" role="dialog" aria-modal="true" aria-labelledby="dataset-help-title">
        <div className="dataset-create-modal-heading">
          <div><span className="section-kicker">QUICK START GUIDE</span><h2 id="dataset-help-title">Prepare and export a dataset</h2><p>Follow these steps to turn your image collection into a reliable training dataset.</p></div>
          <button className="dataset-row-action" type="button" aria-label="Close dataset guide" onClick={() => setShowDatasetHelp(false)}><X size={16}/></button>
        </div>
        <div className="dataset-help-content">
          <section className="dataset-help-step"><span className="dataset-help-step-number"><small>STEP</small><strong>01</strong></span><div><h3>Create or select a collection</h3><p>Use <strong>Create dataset</strong> in the sidebar to make a reusable collection, or select an existing collection from Dataset Library. A dataset is a collection of image assets; it can be linked to more than one project.</p></div></section>
          <section className="dataset-help-step"><span className="dataset-help-step-number"><small>STEP</small><strong>02</strong></span><div><h3>Add your source images</h3><p>Choose <strong>Add images</strong> and select assets from the global Image Library. maskforge references the original files rather than making duplicate copies. Use View all images to search the collection, filter by split, change assignments, open images in Annotation Studio, or remove them from this dataset.</p></div></section>
          <section className="dataset-help-step"><span className="dataset-help-step-number"><small>STEP</small><strong>03</strong></span><div><h3>Link the project you will annotate</h3><p>In Project Access, select a project and choose <strong>Link project</strong>. This connects the collection to that project's annotation workflow. If several projects use the same images, their annotations remain separate.</p></div></section>
          <section className="dataset-help-step"><span className="dataset-help-step-number"><small>STEP</small><strong>04</strong></span><div><h3>Assign Train, Validation and Test splits</h3><p>Assign each image with its split dropdown, or use <strong>Auto split</strong> in the image gallery. Set ratios that total 100%, and keep the random seed if you need to reproduce the same shuffled assignment. Review the split counts and make sure the Train split is not empty.</p></div></section>
          <section className="dataset-help-step"><span className="dataset-help-step-number"><small>STEP</small><strong>05</strong></span><div><h3>Run Dataset Health Check</h3><p>Start with <strong>Dataset Health</strong>. It checks that original files and thumbnails are available and readable, and looks for exact duplicates and visually similar images. Review any cross-split duplicate warnings carefully: similar images across Train, Validation and Test can cause data leakage and make evaluation look better than it really is. Correct the split assignments where needed, then rerun the check.</p></div></section>
          <section className="dataset-help-step"><span className="dataset-help-step-number"><small>STEP</small><strong>06</strong></span><div><h3>Check Annotation Readiness</h3><p>Run <strong>Annotation Readiness</strong> for the linked project. It checks saved labels against the project's task type, including missing labels, invalid class references, geometry problems and task-specific requirements. Open Annotation Studio to fix issues, save the annotations, and rerun readiness. Classification export is not available until image-level classification labels are supported.</p></div></section>
          <section className="dataset-help-step"><span className="dataset-help-step-number"><small>STEP</small><strong>07</strong></span><div><h3>Choose an export format</h3><p><strong>Reproducible Snapshot</strong> creates a maskforge JSON snapshot containing the dataset manifest, source images and available project annotations. Assign every image to a split before exporting.</p><p><strong>Training Dataset Exports</strong> creates framework-ready YOLO or COCO packages for supported detection and instance-segmentation tasks. Semantic-segmentation projects can export source images with matching pixel masks. The export validator checks files, dimensions, classes, splits and annotation geometry before it builds the package.</p></div></section>
          <section className="dataset-help-step dataset-help-final-step"><span className="dataset-help-step-number"><small>STEP</small><strong>08</strong></span><div><h3>Review warnings before using the export</h3><p>Fix blocking errors before exporting. Read warnings too: for example, images without annotations may be valid negative examples for detection, but you should confirm that this is intentional. After export, keep the snapshot or training package as the version you used for an experiment.</p></div></section>
        </div>
        <div className="dataset-create-modal-actions"><button className="dataset-primary-button" type="button" onClick={() => setShowDatasetHelp(false)}>Got it</button></div>
      </section>
    </div>}
    {showAllImages && activeDataset && <div className="dataset-create-modal-backdrop dataset-gallery-modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setShowAllImages(false); }}>
      <section className="dataset-create-modal dataset-gallery-modal" role="dialog" aria-modal="true" aria-labelledby="dataset-gallery-title">
        <div className="dataset-create-modal-heading">
          <div><span className="section-kicker">DATASET CONTENTS</span><h2 id="dataset-gallery-title">{activeDataset.name}</h2><p>{datasetImages.length.toLocaleString()} images · {assignedCount.toLocaleString()} assigned to splits</p></div>
          <button className="dataset-row-action" type="button" aria-label="Close image gallery" onClick={() => setShowAllImages(false)}><X size={16}/></button>
        </div>
        <div className="dataset-gallery-summary">
          <span className="all"><b>{datasetImages.length}</b> All</span>
          <span className="train"><b>{splitCounts.train}</b> Train</span>
          <span className="validation"><b>{splitCounts.validation}</b> Validation</span>
          <span className="test"><b>{splitCounts.test}</b> Test</span>
          <span className="unassigned"><b>{splitCounts.unassigned}</b> Unassigned</span>
        </div>
        <div className="dataset-gallery-toolbar">
          <label className="search-field"><Search size={14}/><input value={galleryQuery} onChange={event => setGalleryQuery(event.target.value)} placeholder="Search dataset images…"/></label>
          <button className="dataset-secondary-button dataset-auto-split-trigger" type="button" disabled={!datasetImages.length || busy} onClick={() => { setSplitSeed(Math.floor(Math.random() * 2_147_483_647)); setShowAutoSplitModal(true); }}><Check size={14}/> Auto split</button>
          <div className="dataset-gallery-filters" aria-label="Filter images by split">
            {(["all", "train", "validation", "test", "unassigned"] as const).map(split => <button key={split} type="button" className={gallerySplit === split ? "active" : ""} onClick={() => setGallerySplit(split)}>{split === "all" ? "All" : splitLabels[split]}</button>)}
          </div>
        </div>
        <div className="dataset-gallery-grid">
          {galleryImages.map(image => {
            const split = image.splitByDataset?.[activeDataset.id] ?? "unassigned";
            const linkedProjectId = linkedProjects[0]?.id;
            const scopedImage = linkedProjectId ? { ...image, projectId: linkedProjectId, datasetId: activeDataset.id } : image;
            return <article className="dataset-v2-image-row dataset-studio-image-row" key={image.id}>
              <div className="dataset-studio-image-preview"><img src={image.thumbnailUrl} alt={image.name} loading="lazy"/><span className={"dataset-split-tag " + split}>{splitLabels[split]}</span></div>
              <div className="dataset-v2-image-meta"><strong title={image.name}>{image.name}</strong><small>{image.width} × {image.height} <i>·</i> {formatBytes(image.size)}</small></div>
              <div className="dataset-studio-image-actions">
                <CustomDropdown className="dataset-image-split-picker" ariaLabel={"Split for " + image.name} value={split} onChange={value => void setSplit(image.id, value as DatasetSplit)} options={Object.entries(splitLabels).map(([value,label]) => ({ value, label }))}/>
                {linkedProjectId ? <button className="dataset-row-action" aria-label={"Annotate " + image.name} title="Open in annotation studio" onClick={() => onOpenImage(scopedImage, linkedProjectId)}><ArrowUpRight size={15}/></button> : <span className="dataset-v2-link-required">Link a project to annotate</span>}
                <button className="dataset-row-action dataset-v2-remove-image" type="button" title="Remove from this dataset" aria-label={"Remove " + image.name + " from this dataset"} disabled={busy} onClick={() => void removeImage(image.id)}><X size={14}/></button>
              </div>
            </article>;
          })}
          {!galleryImages.length && <div className="dataset-gallery-empty">No images match this search and split filter.</div>}
        </div>
        <div className="dataset-gallery-footer"><span>{galleryImages.length.toLocaleString()} of {datasetImages.length.toLocaleString()} images</span><button className="dataset-secondary-button" type="button" onClick={() => setShowAllImages(false)}>Close</button></div>
      </section>
    </div>}
    {showAutoSplitModal && activeDataset && <div className="dataset-create-modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !busy) setShowAutoSplitModal(false); }}>
      <form className="dataset-create-modal dataset-auto-split-modal" role="dialog" aria-modal="true" aria-labelledby="dataset-auto-split-title" onSubmit={event => { event.preventDefault(); void autoAssignSplits(); }}>
        <div className="dataset-create-modal-heading">
          <div><span className="section-kicker">DATASET PREPARATION</span><h2 id="dataset-auto-split-title">Automatically split images</h2><p>Distribute all {datasetImages.length.toLocaleString()} images in “{activeDataset.name}” across the three splits.</p></div>
          <button className="dataset-row-action" type="button" aria-label="Close auto split dialog" disabled={busy} onClick={() => setShowAutoSplitModal(false)}><X size={16}/></button>
        </div>
        <div className="dataset-auto-split-ratios">
          {(["train", "validation", "test"] as const).map(split => <label key={split} className="dataset-create-modal-field"><span>{splitLabels[split]} (%)</span><input type="number" min="0" max="100" step="1" value={splitRatios[split]} onChange={event => setSplitRatios(current => ({ ...current, [split]: event.target.value === "" ? 0 : Number(event.target.value) }))}/></label>)}
        </div>
        <div className={"dataset-auto-split-total" + (splitRatiosValid ? " valid" : " invalid")}><span>Total ratio</span><strong>{splitRatioTotal}% {splitRatiosValid ? "· Valid" : "· Must equal 100%"}</strong></div>
        <div className="dataset-auto-split-preview">
          <div className="dataset-auto-split-preview-head"><strong>Allocation preview</strong><span>{datasetImages.length.toLocaleString()} images</span></div>
          <div className="dataset-auto-split-preview-bar"><i className="train" style={{ width: (splitRatiosValid ? splitRatios.train : 0) + "%" }}/><i className="validation" style={{ width: (splitRatiosValid ? splitRatios.validation : 0) + "%" }}/><i className="test" style={{ width: (splitRatiosValid ? splitRatios.test : 0) + "%" }}/></div>
          <div className="dataset-auto-split-preview-counts"><span>Train <b>{splitPreviewCounts?.train ?? "—"}</b></span><span>Validation <b>{splitPreviewCounts?.validation ?? "—"}</b></span><span>Test <b>{splitPreviewCounts?.test ?? "—"}</b></span></div>
        </div>
        <div className="dataset-auto-split-options">
          <label className="dataset-auto-split-shuffle"><input type="checkbox" checked={shuffleBeforeSplit} onChange={event => setShuffleBeforeSplit(event.target.checked)}/><span><strong>Shuffle before splitting</strong><small>Randomize image order using a reproducible seed.</small></span></label>
          {shuffleBeforeSplit && <label className="dataset-create-modal-field dataset-auto-split-seed">Random seed<input type="number" min="0" max="2147483647" step="1" value={splitSeed} onChange={event => setSplitSeed(Math.max(0, Math.min(2147483647, Number(event.target.value) || 0)))}/></label>}
        </div>
        <p className="dataset-auto-split-warning">Applying this will replace the current split assignment for every image in this dataset. Other datasets using the same images are not affected.</p>
        <div className="dataset-create-modal-actions">
          <button className="dataset-secondary-button" type="button" disabled={busy} onClick={() => setShowAutoSplitModal(false)}>Cancel</button>
          <button className="dataset-primary-button" type="submit" disabled={busy || !datasetImages.length || !splitRatiosValid}>{busy ? "Assigning…" : "Apply split"}</button>
        </div>
      </form>
    </div>}
    {showCreateModal && <div className="dataset-create-modal-backdrop">
      <form className="dataset-create-modal" role="dialog" aria-modal="true" aria-labelledby="dataset-create-modal-title" onSubmit={event => { event.preventDefault(); void createDataset(); }}>
        <div className="dataset-create-modal-heading">
          <div><span className="section-kicker">START A COLLECTION</span><h2 id="dataset-create-modal-title">Create a dataset</h2><p>Give this collection a name and an optional description.</p></div>
          <button className="dataset-row-action" type="button" aria-label="Close create dataset dialog" onClick={() => setShowCreateModal(false)}><X size={16}/></button>
        </div>
        <label className="dataset-create-modal-field">Dataset name<input autoFocus value={name} onChange={event => setName(event.target.value)} placeholder="e.g. Road damage detection" required maxLength={100}/></label>
        <label className="dataset-create-modal-field">Description <span>Optional</span><textarea value={description} onChange={event => setDescription(event.target.value)} placeholder="What images will this collection contain?" rows={3} maxLength={500}/></label>
        <div className="dataset-create-modal-actions">
          <button className="dataset-secondary-button" type="button" onClick={() => { setShowCreateModal(false); setName(""); setDescription(""); }}>Cancel</button>
          <button className="dataset-primary-button" type="submit" disabled={!name.trim() || busy}>{busy ? "Creating…" : "Create dataset"}</button>
        </div>
      </form>
    </div>}
  </section>;
}
