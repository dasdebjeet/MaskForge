import { useEffect, useMemo, useState } from "react";
import { ArrowUpRight, Check, Database, FolderPlus, ImagePlus, Link2, Plus, Search, Unlink, X } from "lucide-react";
import { CustomDropdown } from "../../components/CustomDropdown";
import { addImagesToDataset, getDatasetProjectAnnotationAnalytics, linkDatasetToProject, removeImagesFromDataset, saveDataset, unlinkDatasetFromProject, updateDatasetImageSplit } from "../../storage/database";
import type { DatasetRecord, DatasetSplit, ImportedImage, ProjectDatasetLink, ProjectRecord } from "./types";
import { DatasetHealthPanel } from "./DatasetHealthPanel";
import { DatasetReadinessPanel } from "./DatasetReadinessPanel";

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
  const [busy, setBusy] = useState(false);

  const activeDataset = datasets.find(dataset => dataset.id === activeId) ?? datasets[0];
  const activeLinks = links.filter(link => link.datasetId === activeDataset?.id);
  const linkedProjects = projects.filter(project => activeLinks.some(link => link.projectId === project.id));
  const linkedProjectIds = useMemo(() => links.filter(link => link.datasetId === activeDataset?.id).map(link => link.projectId), [links, activeDataset?.id]);
  const datasetImages = useMemo(() => images.filter(image => (image.datasetIds ?? [image.datasetId]).includes(activeDataset?.id ?? "")), [images, activeDataset?.id]);
  const visibleLibraryImages = useMemo(() => {
    const term = query.trim().toLowerCase();
    return images.filter(image => !((image.datasetIds ?? [image.datasetId]).includes(activeDataset?.id ?? "")) && (!term || image.name.toLowerCase().includes(term)));
  }, [images, query, activeDataset?.id]);
  const splitCounts = useMemo(() => datasetImages.reduce((counts, image) => {
    const split = image.splitByDataset?.[activeDataset?.id ?? ""] ?? "unassigned";
    counts[split] += 1;
    return counts;
  }, { unassigned: 0, train: 0, validation: 0, test: 0 }), [datasetImages, activeDataset?.id]);
  const totalBytes = datasetImages.reduce((total, image) => total + image.size, 0);
  const assignedCount = splitCounts.train + splitCounts.validation + splitCounts.test;
  const assignedPercent = datasetImages.length ? Math.round(assignedCount / datasetImages.length * 100) : 0;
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
      setName(""); setDescription(""); setActiveId(dataset.id); setShowCreateModal(false);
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
        <div className="dataset-total-pill"><Database size={14}/><strong>{datasets.length.toString().padStart(2, "0")}</strong><span>COLLECTIONS</span></div>
      </div>
      <div className="dataset-page-summary">
        <div><span>IMAGE ASSETS</span><strong>{images.length.toLocaleString()}</strong><small>Available in your global library</small></div>
        <div><span>DATASETS</span><strong>{datasets.length.toLocaleString()}</strong><small>Reusable collections</small></div>
        <div><span>PROJECT LINKS</span><strong>{links.length.toLocaleString()}</strong><small>Dataset access connections</small></div>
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
            <button className="dataset-primary-button" onClick={() => setShowAddImages(value => !value)}><ImagePlus size={15}/>{showAddImages ? "Close library" : "Add images"}</button>
          </div>

          <div className="dataset-overview-metrics">
            <div className="dataset-overview-main"><span>IMAGES IN COLLECTION</span><strong>{datasetImages.length.toLocaleString()}</strong><small>{formatBytes(totalBytes)} of original image data</small></div>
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
            <div className="dataset-v2-library-head"><div><span className="section-kicker">IMAGE LIBRARY</span><p>Choose existing assets to include. Source files are not copied.</p></div><label className="search-field"><Search size={14}/><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search library…"/></label></div>
            {visibleLibraryImages.length ? <div className="dataset-v2-library-grid">{visibleLibraryImages.map(image => <label key={image.id} className={"dataset-v2-library-image" + (selectedImages.includes(image.id) ? " selected" : "")}><input type="checkbox" checked={selectedImages.includes(image.id)} onChange={() => setSelectedImages(current => current.includes(image.id) ? current.filter(id => id !== image.id) : [...current, image.id])}/><img src={image.thumbnailUrl} alt=""/><span title={image.name}>{image.name}</span>{selectedImages.includes(image.id) && <i className="dataset-library-check"><Check size={11}/></i>}</label>)}</div> : <p className="dataset-v2-empty-note">No unassigned library images match this search.</p>}
            <div className="dataset-v2-library-actions"><span>{selectedImages.length} selected</span><button className="dataset-primary-button" disabled={!selectedImages.length || busy} onClick={() => void addSelectedImages()}><Plus size={14}/> Add selected images</button></div>
          </section>}
            <div className="dataset-contents-heading"><div><span className="section-kicker">DATASET CONTENTS</span><p>Manage split assignments and open images in the annotation studio.</p></div><span className="dataset-contents-count">{datasetImages.length} {datasetImages.length === 1 ? "image" : "images"}</span></div>
            {datasetImages.length ? <div className="dataset-v2-image-list dataset-studio-image-list">{datasetImages.map(image => {
              const split = image.splitByDataset?.[activeDataset.id] ?? "unassigned";
              const linkedProjectId = linkedProjects[0]?.id;
              const scopedImage = linkedProjectId ? { ...image, projectId: linkedProjectId, datasetId: activeDataset.id } : image;
              return <div className="dataset-v2-image-row dataset-studio-image-row" key={image.id}><img src={image.thumbnailUrl} alt=""/><div className="dataset-v2-image-meta"><strong title={image.name}>{image.name}</strong><small>{image.width} × {image.height} <i>·</i> {formatBytes(image.size)}</small></div><span className={"dataset-split-tag " + split}>{splitLabels[split]}</span><CustomDropdown className="dataset-image-split-picker" ariaLabel={"Split for " + image.name} value={split} onChange={value => void setSplit(image.id, value as DatasetSplit)} options={Object.entries(splitLabels).map(([value,label]) => ({ value, label }))}/>{linkedProjectId ? <button className="dataset-row-action" aria-label={"Annotate " + image.name} title="Open in annotation studio" onClick={() => onOpenImage(scopedImage, linkedProjectId)}><ArrowUpRight size={15}/></button> : <span className="dataset-v2-link-required">Link a project to annotate</span>}<button className="dataset-row-action dataset-v2-remove-image" type="button" title="Remove from this dataset" aria-label={"Remove " + image.name + " from this dataset"} disabled={busy} onClick={() => void removeImage(image.id)}><X size={14}/></button></div>;
            })}</div> : <div className="dataset-contents-empty"><div><ImagePlus size={22}/></div><h3>No images in this collection yet</h3><p>Add existing assets from the Image Library to start assigning training splits.</p><button className="dataset-secondary-button" onClick={() => setShowAddImages(true)}><FolderPlus size={14}/> Browse Image Library</button></div>}
          </section>
          <DatasetReadinessPanel datasetId={activeDataset.id} images={datasetImages} projects={linkedProjects} />
          <DatasetHealthPanel images={datasetImages} datasetId={activeDataset.id} />

        </div> : null}
      </div>
      <aside className="dataset-page-sidebar" aria-label="Dataset collections and project access">
      <section className="dataset-create-card dataset-create-sidebar">
        <div className="dataset-create-icon"><Plus size={19}/></div>
        <div className="dataset-create-intro"><span className="section-kicker">START A COLLECTION</span><h2>Create a dataset</h2><p>Start a reusable image collection.</p></div>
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
            return <button key={dataset.id} className={"dataset-collection-card" + (active ? " active" : "")} aria-current={active ? "true" : undefined} onClick={() => { setActiveId(dataset.id); setSelectedImages([]); setShowAddImages(false); setLinkProjectId(""); }}>
              <span className="dataset-collection-card-icon"><Database size={18}/></span>
              <span className="dataset-collection-card-main"><strong>{dataset.name}</strong><small>{dataset.description || "Reusable image collection"}</small></span>
              <span className="dataset-collection-card-stats"><span><b>{count.toLocaleString()}</b><small>{count === 1 ? "image" : "images"}</small></span><i/><span><b>{projectCount.toLocaleString()}</b><small>{projectCount === 1 ? "project" : "projects"}</small></span></span>
              <span className="dataset-collection-card-state">{active ? <><i/> Selected</> : "Open collection"}</span>
              <ArrowUpRight size={15} className="dataset-collection-card-arrow"/>
            </button>;
          })}
        </div> : <p className="dataset-collection-empty">No collections yet. Create your first dataset above.</p>}
        <p className="dataset-collection-browser-note"><ImagePlus size={13}/> Images are referenced from your global library — never duplicated.</p>
      </section>
        {activeDataset ?           <section className="dataset-project-access">
            <div className="dataset-section-heading"><div><span className="section-kicker">PROJECT ACCESS</span><p>Choose which projects can use this dataset. Annotations stay project-specific.</p></div></div>
            <div className="dataset-project-access-content">
              <div className="dataset-access-list">{linkedProjects.length ? linkedProjects.map(project => <article className="dataset-access-project" key={project.id}><span className="dataset-access-project-mark">{project.name.slice(0, 2).toUpperCase()}</span><span className="dataset-access-project-copy"><strong>{project.name}</strong><small>{project.taskType ? project.taskType.replaceAll("-", " ") : "Computer vision project"}</small></span><span className="dataset-access-connected"><i/> Connected</span><button className="dataset-access-unlink" type="button" title={"Unlink " + project.name} aria-label={"Unlink dataset from " + project.name} disabled={busy} onClick={() => void detachProject(project.id)}><Unlink size={13}/><span>Unlink</span></button></article>) : <div className="dataset-access-empty"><span className="dataset-access-empty-icon"><FolderPlus size={17}/></span><div><strong>No project access yet</strong><p>Link a project to make this dataset available for annotation. The collection itself stays reusable.</p></div></div>}</div>
              <div className="dataset-access-add"><CustomDropdown className="dataset-project-picker" ariaLabel="Choose project to link" value={linkProjectId} onChange={setLinkProjectId} placeholder="Select a project…" disabled={busy || !projects.some(project => !activeLinks.some(link => link.projectId === project.id))} options={projects.filter(project => !activeLinks.some(link => link.projectId === project.id)).map(project => ({ value: project.id, label: project.name }))}/><button className="dataset-secondary-button" disabled={!linkProjectId || busy} onClick={() => void attachProject()}><Link2 size={14}/> Link project</button></div>
            </div>
          </section> : <section className="dataset-project-access"><div className="dataset-section-heading"><div><span className="section-kicker">PROJECT ACCESS</span><p>Select a collection to manage its connected projects.</p></div></div><div className="dataset-access-empty"><span className="dataset-access-empty-icon"><FolderPlus size={17}/></span><div><strong>No collection selected</strong><p>Create or select a dataset to manage project access.</p></div></div></section>}
      </aside>
    </div>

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
