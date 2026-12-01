import { useMemo, useState } from "react";
import { ArrowUpRight, Database, FolderPlus, ImagePlus, Link2, Plus, Search, Unlink, X } from "lucide-react";
import { addImagesToDataset, linkDatasetToProject, removeImagesFromDataset, saveDataset, unlinkDatasetFromProject, updateDatasetImageSplit } from "../../storage/database";
import type { DatasetRecord, DatasetSplit, ImportedImage, ProjectDatasetLink, ProjectRecord } from "./types";
import { DatasetHealthPanel } from "./DatasetHealthPanel";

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

export function DatasetWorkspace({ datasets, projects, images, links, onRefresh, onOpenImage, onNotice }: Props) {
  const [activeId, setActiveId] = useState("");
  const [query, setQuery] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [linkProjectId, setLinkProjectId] = useState("");
  const [selectedImages, setSelectedImages] = useState<string[]>([]);
  const [showAddImages, setShowAddImages] = useState(false);
  const [busy, setBusy] = useState(false);

  const activeDataset = datasets.find(dataset => dataset.id === activeId) ?? datasets[0];
  const activeLinks = links.filter(link => link.datasetId === activeDataset?.id);
  const linkedProjects = projects.filter(project => activeLinks.some(link => link.projectId === project.id));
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

  async function createDataset() {
    const cleanName = name.trim();
    if (!cleanName || busy) return;
    setBusy(true);
    const now = Date.now();
    const dataset: DatasetRecord = { id: crypto.randomUUID(), name: cleanName, description: description.trim(), imageCount: 0, createdAt: now, updatedAt: now };
    try {
      await saveDataset(dataset);
      setName(""); setDescription(""); setActiveId(dataset.id);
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

  return <section className="dataset-workspace dataset-v2">
    <div className="date-line"><span className="date-rule" /> DATASET PREPARATION <span className="date-dot">•</span> REUSABLE COLLECTIONS</div>
    <div className="dataset-heading">
      <div><h1>Prepare your<br /><em>training data.</em></h1><p className="welcome-copy">Curate image collections, reuse them across projects, assign data splits and monitor annotation readiness. Original images stay in one global library.</p></div>
      <span className="dataset-v2-count">{datasets.length.toString().padStart(2, "0")} DATASETS</span>
    </div>

    <div className="dataset-v2-create">
      <div className="dataset-v2-create-copy"><span className="section-kicker">NEW COLLECTION</span><strong>Build a dataset from library assets</strong><small>A dataset is a reusable collection, not another copy of your images.</small></div>
      <div className="dataset-v2-create-fields">
        <input aria-label="Dataset name" value={name} onChange={event => setName(event.target.value)} placeholder="Dataset name" />
        <input aria-label="Dataset description" value={description} onChange={event => setDescription(event.target.value)} placeholder="Optional description" />
        <button className="create-button" disabled={!name.trim() || busy} onClick={() => void createDataset()}><Plus size={14} /> Create dataset</button>
      </div>
    </div>

    {!datasets.length ? <div className="dataset-empty"><Database size={28}/><h2>No datasets yet.</h2><p>Create your first reusable collection, then add images from the global Image Library.</p></div> : <>
      <div className="dataset-v2-layout">
        <aside className="dataset-v2-list">
          <div className="section-kicker">YOUR DATASETS <span>—</span> {datasets.length.toString().padStart(2, "0")}</div>
          {datasets.map(dataset => {
            const count = images.filter(image => (image.datasetIds ?? [image.datasetId]).includes(dataset.id)).length;
            const projectCount = links.filter(link => link.datasetId === dataset.id).length;
            return <button key={dataset.id} className={"dataset-v2-item" + (dataset.id === activeDataset?.id ? " active" : "")} onClick={() => { setActiveId(dataset.id); setSelectedImages([]); }}>
              <Database size={16}/><span><strong>{dataset.name}</strong><small>{count} images · {projectCount} projects</small></span><ArrowUpRight size={14}/>
            </button>;
          })}
        </aside>

        {activeDataset && <div className="dataset-v2-detail">
          <div className="dataset-v2-detail-head">
            <div><span className="section-kicker">DATASET / {activeDataset.id.slice(0, 8).toUpperCase()}</span><h2>{activeDataset.name}</h2><p>{activeDataset.description || "A reusable image collection for computer-vision workflows."}</p></div>
            <button className="create-button" onClick={() => setShowAddImages(value => !value)}><ImagePlus size={14}/>{showAddImages ? "Close library" : "Add library images"}</button>
          </div>
          <div className="dataset-v2-metrics">
            <div><strong>{datasetImages.length}</strong><span>IMAGES</span></div>
            <div><strong>{splitCounts.train}</strong><span>TRAIN</span></div>
            <div><strong>{splitCounts.validation}</strong><span>VALIDATION</span></div>
            <div><strong>{splitCounts.test}</strong><span>TEST</span></div>
            <div><strong>{splitCounts.unassigned}</strong><span>UNASSIGNED</span></div>
          </div>
          <div className="dataset-v2-projects">
            <div><span className="section-kicker">PROJECT ACCESS</span><div className="dataset-v2-linked-projects">{linkedProjects.length ? linkedProjects.map(project => <span className="dataset-v2-project-chip" key={project.id}>{project.name}<button type="button" title={"Unlink " + project.name} aria-label={"Unlink dataset from " + project.name} disabled={busy} onClick={() => void detachProject(project.id)}><Unlink size={12}/></button></span>) : <p>Not linked to any project yet.</p>}</div></div>
            <div className="dataset-v2-link-controls">
              <select aria-label="Choose project to link" value={linkProjectId} onChange={event => setLinkProjectId(event.target.value)}>
                <option value="">Link to a project…</option>
                {projects.filter(project => !activeLinks.some(link => link.projectId === project.id)).map(project => <option key={project.id} value={project.id}>{project.name}</option>)}
              </select>
              <button className="secondary-button" disabled={!linkProjectId || busy} onClick={() => void attachProject()}><Link2 size={13}/> Link project</button>
            </div>
          </div>

          {showAddImages && <div className="dataset-v2-library">
            <div className="dataset-v2-library-head"><div><span className="section-kicker">GLOBAL IMAGE LIBRARY</span><p>Select existing assets. Files are referenced, never duplicated.</p></div><label className="search-field"><Search size={14}/><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Find an image…"/></label></div>
            {visibleLibraryImages.length ? <div className="dataset-v2-library-grid">{visibleLibraryImages.map(image => <label key={image.id} className={"dataset-v2-library-image" + (selectedImages.includes(image.id) ? " selected" : "")}><input type="checkbox" checked={selectedImages.includes(image.id)} onChange={() => setSelectedImages(current => current.includes(image.id) ? current.filter(id => id !== image.id) : [...current, image.id])}/><img src={image.thumbnailUrl} alt=""/><span title={image.name}>{image.name}</span></label>)}</div> : <p className="dataset-v2-empty-note">No unassigned library images match this search.</p>}
            <div className="dataset-v2-library-actions"><span>{selectedImages.length} selected</span><button className="create-button" disabled={!selectedImages.length || busy} onClick={() => void addSelectedImages()}><Plus size={14}/> Add to dataset</button></div>
          </div>}

          <div className="dataset-v2-images-head"><div><span className="section-kicker">DATASET CONTENTS</span><p>Assign each image to a training split. Split membership is specific to this dataset.</p></div><span>{datasetImages.length} images</span></div>
          {datasetImages.length ? <div className="dataset-v2-image-list">{datasetImages.map(image => {
            const split = image.splitByDataset?.[activeDataset.id] ?? "unassigned";
            const linkedProjectId = linkedProjects[0]?.id;
            const scopedImage = linkedProjectId ? { ...image, projectId: linkedProjectId, datasetId: activeDataset.id } : image;
            return <div className="dataset-v2-image-row" key={image.id}><img src={image.thumbnailUrl} alt=""/><div className="dataset-v2-image-meta"><strong title={image.name}>{image.name}</strong><small>{image.width} × {image.height} · {(image.size / (1024 * 1024)).toFixed(1)} MB</small></div><select aria-label={"Split for " + image.name} value={split} onChange={event => void setSplit(image.id, event.target.value as DatasetSplit)}>{Object.entries(splitLabels).map(([value,label]) => <option key={value} value={value}>{label}</option>)}</select>{linkedProjectId ? <button className="icon-button small" aria-label={"Annotate " + image.name} onClick={() => onOpenImage(scopedImage, linkedProjectId)}><ArrowUpRight size={15}/></button> : <span className="dataset-v2-link-required">Link a project to annotate</span>}<button className="icon-button small dataset-v2-remove-image" type="button" title="Remove from this dataset" aria-label={"Remove " + image.name + " from this dataset"} disabled={busy} onClick={() => void removeImage(image.id)}><X size={14}/></button></div>;
          })}</div> : <div className="dataset-empty"><ImagePlus size={24}/><h2>This dataset is empty.</h2><p>Add existing images from the Image Library to begin preparing the collection.</p><button className="secondary-button" onClick={() => setShowAddImages(true)}><FolderPlus size={14}/> Browse Image Library</button></div>}
          <DatasetHealthPanel images={datasetImages} />
        </div>}
      </div>
    </>}
  </section>;
}
