import { useMemo, useRef, useState } from "react";
import {
  ArrowLeft, ArrowRight, Check, ChevronRight, Database, FileImage,
  FolderPlus, Layers3, PenLine, PenTool, Upload, X,
} from "lucide-react";
import { addImagesToDataset, saveDataset, saveProject } from "../../storage/database";
import { importImageFiles } from "../datasets/imageIngestion";
import type { DatasetRecord, ImportedImage, ProjectDatasetLink, ProjectRecord, ProjectTaskType } from "../datasets/types";

const LIBRARY_PROJECT_ID = "maskforge-global-library";
const LIBRARY_DATASET_ID = "maskforge-library-inbox";

type Props = {
  project: ProjectRecord;
  images: ImportedImage[];
  datasets: DatasetRecord[];
  links: ProjectDatasetLink[];
  step: number;
  onStepChange: (step: number) => void;
  onClose: () => void;
  onRefresh: () => Promise<void>;
  onNavigate: (page: "Images" | "Datasets") => void;
  onOpenImage: (image: ImportedImage) => void;
  onNotice: (message: string) => void;
};

const taskOptions: { value: ProjectTaskType; label: string; detail: string }[] = [
  { value: "object-detection", label: "Object detection", detail: "Locate objects with bounding boxes" },
  { value: "instance-segmentation", label: "Instance segmentation", detail: "Outline individual object instances" },
  { value: "semantic-segmentation", label: "Semantic segmentation", detail: "Label regions by semantic class" },
  { value: "classification", label: "Image classification", detail: "Assign image-level categories" },
];

const steps = [
  { label: "Project", title: "Define your task", description: "Choose the computer-vision task so the annotation workspace starts with the right context." },
  { label: "Images", title: "Bring in your images", description: "Add original image assets to the global Image Library. Your files stay stored once and can be reused." },
  { label: "Dataset", title: "Prepare a dataset", description: "Choose the images for this project and place them in a reusable dataset collection." },
  { label: "Annotate", title: "Create your annotations", description: "Open an image in Annotation Studio. Your project task and dataset context will follow you." },
  { label: "Export", title: "Validate and export", description: "Review dataset health, annotation readiness and split integrity before exporting." },
];

export function GuidedProjectWizard({
  project, images, datasets, links, step, onStepChange, onClose,
  onRefresh, onNavigate, onOpenImage, onNotice,
}: Props) {
  const [taskType, setTaskType] = useState<ProjectTaskType>(project.taskType ?? "instance-segmentation");
  const [datasetName, setDatasetName] = useState(project.name + " dataset");
  const [selectedImageIds, setSelectedImageIds] = useState<string[]>([]);
  const [datasetId, setDatasetId] = useState("");
  const [busy, setBusy] = useState(false);
  const [rejectedCount, setRejectedCount] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);

  const linkedDataset = useMemo(() => {
    const linkedIds = new Set(links.filter(link => link.projectId === project.id).map(link => link.datasetId));
    return datasets.find(dataset => linkedIds.has(dataset.id));
  }, [datasets, links, project.id]);
  const activeDataset = datasets.find(dataset => dataset.id === datasetId) ?? linkedDataset;
  const datasetImages = useMemo(() => activeDataset
    ? images.filter(image => (image.datasetIds ?? [image.datasetId]).includes(activeDataset.id))
    : [], [images, activeDataset?.id]);
  const taskLabel = taskOptions.find(option => option.value === taskType)?.label ?? "Instance segmentation";
  const allImagesSelected = images.length > 0 && images.every(image => selectedImageIds.includes(image.id));

  async function saveTaskAndContinue() {
    if (busy) return;
    setBusy(true);
    try {
      await saveProject({ ...project, taskType, updatedAt: Date.now() });
      await onRefresh();
      onStepChange(2);
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "Could not save the project task.");
    } finally { setBusy(false); }
  }

  async function uploadImages(fileList: FileList | null) {
    if (!fileList?.length || busy) return;
    setBusy(true);
    setRejectedCount(0);
    try {
      const result = await importImageFiles(LIBRARY_PROJECT_ID, LIBRARY_DATASET_ID, Array.from(fileList));
      setRejectedCount(result.rejected.length);
      await onRefresh();
      if (result.imported.length) onNotice("Added " + result.imported.length + " image" + (result.imported.length === 1 ? "" : "s") + " to the global Image Library.");
      else onNotice("No images were imported. Check the selected files.");
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "Image import failed.");
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function prepareDataset() {
    if (busy) return;
    setBusy(true);
    try {
      let target = linkedDataset;
      if (!target) {
        const name = datasetName.trim();
        if (!name) throw new Error("Enter a name for your dataset.");
        target = {
          id: crypto.randomUUID(),
          projectIds: [project.id],
          name,
          description: "Dataset for " + project.name,
          imageCount: 0,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        };
        await saveDataset(target);
      }
      if (selectedImageIds.length) await addImagesToDataset(selectedImageIds, target.id);
      setDatasetId(target.id);
      await onRefresh();
      onStepChange(4);
      onNotice("Dataset is linked to " + project.name + " and ready for annotation.");
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "Could not prepare the dataset.");
    } finally { setBusy(false); }
  }

  function startAnnotating(image: ImportedImage) {
    if (!activeDataset) return;
    onOpenImage({ ...image, projectId: project.id, datasetId: activeDataset.id });
  }

  function goToPage(page: "Images" | "Datasets") {
    onNavigate(page);
    onClose();
  }

  return (
    <div className="guided-wizard-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !busy) onClose(); }}>
      <section className="guided-wizard" role="dialog" aria-modal="true" aria-labelledby="guided-wizard-title">
        <header className="guided-wizard-header">
          <div className="guided-wizard-brand"><span className="guided-wizard-mark"><Layers3 size={15}/></span><span>PROJECT SETUP</span></div>
          <button className="icon-button small" type="button" onClick={onClose} aria-label="Close guided setup"><X size={16}/></button>
        </header>
        <div className="guided-wizard-progress" aria-label={"Step " + step + " of 5"}>
          {steps.map((item, index) => <span key={item.label} className={index + 1 <= step ? "complete" : ""}/>)}
        </div>
        <div className="guided-wizard-step-meta"><span>STEP {String(step).padStart(2, "0")} / 05</span><span>{steps[step - 1].label.toUpperCase()}</span></div>
        <div className="guided-wizard-content" key={step}>
          <div className="guided-wizard-copy">
            <div className="guided-wizard-icon">{step === 1 ? <FolderPlus/> : step === 2 ? <Upload/> : step === 3 ? <Database/> : step === 4 ? <Layers3/> : <Check/>}</div>
            <h2 id="guided-wizard-title">{steps[step - 1].title}<span>.</span></h2>
            <p>{steps[step - 1].description}</p>
          </div>

          {step === 1 && <div className="guided-wizard-panel">
            <div className="guided-wizard-project"><span>PROJECT</span><strong>{project.name}</strong><small>{project.description || "No description added"}</small></div>
            <div className="guided-task-heading">
              <span className="guided-field-label">COMPUTER VISION TASK</span>
              <span className="guided-required-note">Choose one</span>
            </div>
            <div className="guided-task-options" role="group" aria-label="Computer vision task">
              {taskOptions.map((option, index) => (
                <button
                  key={option.value}
                  className={taskType === option.value ? "guided-task-option selected" : "guided-task-option"}
                  type="button"
                  aria-pressed={taskType === option.value}
                  onClick={() => setTaskType(option.value)}
                >
                  <span className="guided-task-option-top"><span className="guided-task-index">0{index + 1}</span><span className="guided-task-radio" /></span>
                  <strong>{option.label}</strong>
                  <small>{option.detail}</small>
                </button>
              ))}
            </div>
            <p className="guided-field-hint">You can change this task configuration later in project settings.</p>
          </div>}

          {step === 2 && <div className="guided-wizard-panel">
            <div className="guided-stat-row"><div><strong>{images.length}</strong><span>IMAGES IN LIBRARY</span></div><div><strong>{images.reduce((sum, image) => sum + image.size, 0) > 0 ? (images.reduce((sum, image) => sum + image.size, 0) / (1024 * 1024)).toFixed(1) + " MB" : "0 MB"}</strong><span>ASSET STORAGE</span></div></div>
            <button className="guided-upload-zone" type="button" onClick={() => fileRef.current?.click()} disabled={busy}>
              <span className="guided-upload-icon"><Upload size={19}/></span>
              <strong>{busy ? "Importing images…" : "Choose images to upload"}</strong>
              <small>JPG, PNG, WebP, GIF, BMP or AVIF · 25 MB per image</small>
            </button>
            <input ref={fileRef} className="visually-hidden" type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/bmp,image/avif" multiple onChange={event => void uploadImages(event.target.files)}/>
            {rejectedCount > 0 && <p className="guided-warning">{rejectedCount} file{rejectedCount === 1 ? "" : "s"} could not be imported.</p>}
            <button className="guided-inline-link" type="button" onClick={() => goToPage("Images")}>Open full Image Library <ChevronRight size={14}/></button>
          </div>}

          {step === 3 && <div className="guided-wizard-panel">
            {linkedDataset ? <div className="guided-existing-dataset"><Database size={17}/><div><strong>{linkedDataset.name}</strong><small>Already linked to this project · {linkedDataset.imageCount} images</small></div><span>EXISTING</span></div> : <><label className="guided-field-label" htmlFor="guided-dataset-name">DATASET NAME</label><input id="guided-dataset-name" value={datasetName} onChange={event => setDatasetName(event.target.value)} maxLength={80}/></>}
            <div className="guided-library-heading"><span>SELECT IMAGE ASSETS</span><div className="guided-library-selection"><small>{selectedImageIds.length} selected · {images.length} available</small><button type="button" onClick={() => setSelectedImageIds(allImagesSelected ? [] : images.map(image => image.id))} disabled={!images.length}>{allImagesSelected ? "Clear selection" : "Select all"}</button></div></div>
            {images.length ? <div className="guided-image-picker">{images.map(image => <label key={image.id} className={selectedImageIds.includes(image.id) ? "guided-image-option selected" : "guided-image-option"}><input type="checkbox" checked={selectedImageIds.includes(image.id)} onChange={() => setSelectedImageIds(current => current.includes(image.id) ? current.filter(id => id !== image.id) : [...current, image.id])}/><img src={image.thumbnailUrl} alt=""/><span title={image.name}>{image.name}</span><i><Check size={11}/></i></label>)}</div> : <div className="guided-no-images"><FileImage size={20}/><span>Upload images in the previous step before preparing your dataset.</span></div>}
            {linkedDataset && <p className="guided-field-hint">New selections will be added to the existing linked collection. Existing memberships are preserved.</p>}
          </div>}

          {step === 4 && <div className="guided-wizard-panel guided-annotation-panel">
            <div className="guided-annotation-summary">
              <div><span className="guided-summary-label">PROJECT TASK</span><strong>{taskLabel}</strong></div>
              <div><span className="guided-summary-label">DATASET IMAGES</span><strong>{datasetImages.length}</strong></div>
            </div>
            <div className="guided-studio-card">
              <div className="guided-studio-card-copy">
                <span className="guided-studio-eyebrow">ANNOTATION WORKSPACE</span>
                <strong>Ready to label your images?</strong>
                <small>Open the project workspace and start annotating this dataset.</small>
              </div>
              <button className="guided-studio-action" type="button" onClick={() => startAnnotating(datasetImages[0])} disabled={!datasetImages.length}>
                Open Studio <span aria-hidden="true">→</span>
              </button>
            </div>
            {datasetImages.length ? <div className="guided-image-section">
              <div className="guided-image-section-heading">
                <div><strong>Images in this dataset</strong><small>Choose an image to start annotating</small></div>
                <span>{datasetImages.length} total</span>
              </div>
              <div className="guided-annotation-list">{datasetImages.slice(0, 8).map(image => <button key={image.id} type="button" onClick={() => startAnnotating(image)} aria-label={"Annotate " + image.name}>
                <img src={image.thumbnailUrl} alt=""/>
                <span className="guided-image-name" title={image.name}>{image.name}</span>
                <span className="guided-annotate-action"><PenLine size={12}/> Annotate</span>
              </button>)}</div>
              {datasetImages.length > 8 && <p className="guided-image-list-note">Showing 8 of {datasetImages.length} images. Open the Image Library to manage the full collection.</p>}
            </div> : <div className="guided-no-images"><FileImage size={20}/><span>Add images to your linked dataset to begin annotating.</span></div>}
            <button className="guided-inline-link" type="button" onClick={() => goToPage("Images")}>Manage Image Library</button>
          </div>}

          {step === 5 && <div className="guided-wizard-panel">
            <div className="guided-finish-list">
              <div><Check size={15}/><span>Project created</span><strong>{project.name}</strong></div>
              <div><Check size={15}/><span>Task configured</span><strong>{taskLabel}</strong></div>
              <div><Check size={15}/><span>Dataset linked</span><strong>{activeDataset?.name ?? "Dataset ready"}</strong></div>
              <div><Database size={15}/><span>Images in dataset</span><strong>{datasetImages.length}</strong></div>
            </div>
            <p className="guided-field-hint">The Dataset workspace contains validation, integrity checks, annotation readiness and export tools.</p>
          </div>}
        </div>
        <footer className="guided-wizard-footer">
          <button className="guided-back-button" type="button" onClick={() => step === 1 ? onClose() : onStepChange(step - 1)}><ArrowLeft size={14}/>{step === 1 ? "Close" : "Back"}</button>
          <div className="guided-wizard-footer-right">
            <button className="guided-skip-button" type="button" onClick={onClose}>Save & close</button>
            {step === 1 && <button className="create-button" type="button" onClick={() => void saveTaskAndContinue()} disabled={busy}>{busy ? "Saving…" : "Next"} <ArrowRight size={14}/></button>}
            {step === 2 && <button className="create-button" type="button" onClick={() => onStepChange(3)} disabled={busy || images.length === 0}>Next <ArrowRight size={14}/></button>}
            {step === 3 && <button className="create-button" type="button" onClick={() => void prepareDataset()} disabled={busy || (!linkedDataset && !datasetName.trim()) || (!selectedImageIds.length && !linkedDataset)}>{busy ? "Preparing…" : linkedDataset ? "Continue" : "Create dataset"} <ArrowRight size={14}/></button>}
            {step === 4 && <button className="create-button" type="button" onClick={() => onStepChange(5)} disabled={!datasetImages.length}>Review dataset</button>}
            {step === 5 && <button className="create-button" type="button" onClick={() => goToPage("Datasets")}>Open validation & export <ArrowRight size={14}/></button>}
          </div>
        </footer>
      </section>
    </div>
  );
}
