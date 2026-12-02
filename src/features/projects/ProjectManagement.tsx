import { useMemo, useState, type FormEvent } from "react";
import { Archive, ArrowRight, Database, FileImage, FolderKanban, Pencil, Plus, RotateCcw, Search, Trash2, X } from "lucide-react";
import { CustomDropdown } from "../../components/CustomDropdown";
import { deleteProjectData, saveProject } from "../../storage/database";
import { ProjectActions } from "./ProjectActions";
import type { DatasetRecord, ImportedImage, ProjectRecord, ProjectTaskType } from "../datasets/types";

type Props = {
  projects: ProjectRecord[];
  datasets: DatasetRecord[];
  images: ImportedImage[];
  onRefresh: () => Promise<void>;
  onOpenDatasets: (projectId: string) => void;
  onOpenImages: (projectId: string) => void;
  onNotice: (message: string) => void;
  onStartGuidedSetup: (projectId: string) => void;
};

const taskOptions: { value: ProjectTaskType; label: string }[] = [
  { value: "object-detection", label: "Object detection" },
  { value: "instance-segmentation", label: "Instance segmentation" },
  { value: "semantic-segmentation", label: "Semantic segmentation" },
  { value: "classification", label: "Image classification" },
];

function taskLabel(taskType?: ProjectTaskType) {
  return taskOptions.find((option) => option.value === taskType)?.label ?? "Instance segmentation";
}

export function ProjectManagement({ projects, datasets, images, onRefresh, onOpenDatasets, onOpenImages, onNotice, onStartGuidedSetup }: Props) {
  const [query, setQuery] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ProjectRecord | null>(null);
  const [projectToDelete, setProjectToDelete] = useState<ProjectRecord | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [taskType, setTaskType] = useState<ProjectTaskType>("instance-segmentation");
  const [saving, setSaving] = useState(false);

  const visibleProjects = useMemo(() => projects
    .filter((project) => Boolean(project.archivedAt) === showArchived)
    .filter((project) => (project.name + " " + project.description).toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => b.updatedAt - a.updatedAt), [projects, query, showArchived]);

  function openCreate() {
    setEditing(null); setName(""); setDescription(""); setTaskType("instance-segmentation"); setModalOpen(true);
  }
  function openEdit(project: ProjectRecord) {
    setEditing(project); setName(project.name); setDescription(project.description);
    setTaskType(project.taskType ?? "instance-segmentation"); setModalOpen(true);
  }
  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cleanName = name.trim();
    if (!cleanName || saving) return;
    setSaving(true);
    const now = Date.now();
    const project: ProjectRecord = editing
      ? { ...editing, name: cleanName, description: description.trim(), taskType, updatedAt: now }
      : { id: crypto.randomUUID(), name: cleanName, description: description.trim(), taskType, createdAt: now, updatedAt: now };
    try {
      await saveProject(project);
      setModalOpen(false); setEditing(null);
      await onRefresh();
      if (!editing) onStartGuidedSetup(project.id);
      onNotice(editing ? "Project “" + cleanName + "” updated." : "Project “" + cleanName + "” created.");
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "Could not save this project.");
    } finally { setSaving(false); }
  }
  async function toggleArchive(project: ProjectRecord) {
    const archived = Boolean(project.archivedAt);
    try {
      const activeProject = { ...project };
      delete activeProject.archivedAt;
      await saveProject({ ...activeProject, ...(archived ? {} : { archivedAt: Date.now() }), updatedAt: Date.now() });
      await onRefresh();
      onNotice(archived ? "Project “" + project.name + "” restored." : "Project “" + project.name + "” archived. Its data remains stored locally.");
    } catch (error) { onNotice(error instanceof Error ? error.message : "Could not update the project."); }
  }
  async function removeProject() {
    if (!projectToDelete || deleting) return;
    setDeleting(true);
    try {
      await deleteProjectData(projectToDelete.id);
      const deletedName = projectToDelete.name;
      setProjectToDelete(null);
      await onRefresh();
      onNotice("Project “" + deletedName + "” and its local data were deleted.");
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "Could not delete this project.");
    } finally { setDeleting(false); }
  }

  return (
    <section className="project-management">
      <div className="date-line"><span className="date-rule" /> WORKSPACE / PROJECTS <span className="date-dot">•</span> LOCAL LIBRARY</div>
      <div className="pm-heading">
        <div><h1>Projects,<br /><em>in good order.</em></h1><p className="welcome-copy">Organise computer-vision work by task. Projects connect to reusable datasets while keeping their classes and annotation work separate.</p></div>
        <button className="create-button" onClick={openCreate}><Plus size={15} /> New project</button>
      </div>
      <div className="pm-toolbar">
        <label className="search-field"><Search size={15} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search projects..." aria-label="Search projects" /></label>
        <div className="pm-filters">
          <button className={showArchived ? "pm-filter" : "pm-filter active"} onClick={() => setShowArchived(false)}>Active <span>{projects.filter((project) => !project.archivedAt).length}</span></button>
          <button className={showArchived ? "pm-filter active" : "pm-filter"} onClick={() => setShowArchived(true)}>Archived <span>{projects.filter((project) => Boolean(project.archivedAt)).length}</span></button>
        </div>
      </div>
      <div className="pm-grid">
        {visibleProjects.map((project, index) => {
          const projectDatasets = datasets.filter((dataset) => (dataset.projectIds ?? (dataset.projectId ? [dataset.projectId] : [])).includes(project.id));
          const projectDatasetIds = new Set(projectDatasets.map(dataset => dataset.id));
          const projectImages = images.filter(image => (image.datasetIds ?? [image.datasetId]).some(datasetId => projectDatasetIds.has(datasetId)));
          const bytes = projectImages.reduce((sum, image) => sum + image.size, 0);
          return (
            <article className="pm-card" key={project.id}>
              <div className={"pm-card-art " + (index % 2 ? "pm-art-cool" : "pm-art-warm")}>
                <span className="pm-card-index">PROJECT / {String(index + 1).padStart(2, "0")}</span>
                <span className="pm-card-monogram">{project.name.slice(0, 2).toUpperCase()}</span>
                <span className="pm-task-pill">{taskLabel(project.taskType)}</span>
              </div>
              <div className="pm-card-body">
                <div className="pm-card-title"><h2>{project.name}</h2></div>
                <p className="pm-description">{project.description || "No project description yet."}</p>
                <div className="pm-stats">
                  <span><Database size={13} /> {projectDatasets.length} datasets</span>
                  <span><FileImage size={13} /> {projectImages.length} images</span>
                </div>
                <div className="pm-card-foot">{bytes ? (bytes / (1024 * 1024)).toFixed(1) + " MB" : "No image data"} · Updated {new Date(project.updatedAt).toLocaleDateString()}</div>
                <div className="pm-actions">
                  <button className="pm-guided-action" type="button" onClick={() => onStartGuidedSetup(project.id)}>
                    <span className="pm-guided-action-icon"><FolderKanban size={16} /></span>
                    <span className="pm-guided-action-copy"><small>PROJECT WORKFLOW</small><strong>Guided setup</strong></span>
                    <span className="pm-guided-action-hint">Continue configuring this project</span>
                    <ArrowRight size={15} />
                  </button>
                  <div className="pm-resource-actions" aria-label={"Project resources for " + project.name}>
                    <button className="pm-resource-action" type="button" onClick={() => onOpenImages(project.id)}>
                      <span className="pm-resource-icon"><FileImage size={15} /></span>
                      <span><strong>Image library</strong><small>Browse image assets</small></span>
                      <ArrowRight size={13} />
                    </button>
                    <button className="pm-resource-action" type="button" onClick={() => onOpenDatasets(project.id)}>
                      <span className="pm-resource-icon"><Database size={15} /></span>
                      <span><strong>Datasets</strong><small>Manage collections</small></span>
                      <ArrowRight size={13} />
                    </button>
                  </div>
                  <div className="pm-utility-row">
                    <span className="pm-utility-label">PROJECT TOOLS</span>
                    <div className="pm-secondary-actions" aria-label={"Management actions for " + project.name}>
                      <button className="icon-button small" title="Edit project" aria-label={"Edit " + project.name} onClick={() => openEdit(project)}><Pencil size={14} /></button>
                      <ProjectActions project={project} datasets={datasets} images={images} onRefresh={onRefresh} onNotice={onNotice} />
                      <button className="icon-button small" title={showArchived ? "Restore project" : "Archive project"} aria-label={(showArchived ? "Restore " : "Archive ") + project.name} onClick={() => void toggleArchive(project)}>{showArchived ? <RotateCcw size={14} /> : <Archive size={14} />}</button>
                      <button className="icon-button small danger" title="Delete project" aria-label={"Delete " + project.name} onClick={() => setProjectToDelete(project)}><Trash2 size={14} /></button>
                    </div>
                  </div>
                </div>
              </div>
            </article>
          );
        })}
        {visibleProjects.length === 0 && <div className="pm-empty"><FolderKanban size={27} /><h2>{query ? "No matching projects." : showArchived ? "No archived projects." : "Your workspace is ready."}</h2><p>{query ? "Try a different project name or description." : showArchived ? "Archived projects will appear here. Their data stays on this device." : "Create your first project to organise datasets and annotation work."}</p>{!showArchived && <button className="create-button" onClick={openCreate}><Plus size={15} /> Create project</button>}</div>}
      </div>
      {modalOpen && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setModalOpen(false); }}>
          <form className="pm-modal" role="dialog" aria-modal="true" aria-labelledby="pm-modal-title" onSubmit={(event) => void handleSave(event)}>
            <div className="modal-top"><span className="section-kicker">{editing ? "PROJECT SETTINGS" : "NEW PROJECT"}</span><button className="icon-button" type="button" onClick={() => setModalOpen(false)} aria-label="Close"><X size={16} /></button></div>
            <h2 id="pm-modal-title">{editing ? "Refine this project." : "Give your project a name."}</h2>
            <label className="field-label" htmlFor="pm-name">PROJECT NAME</label>
            <input id="pm-name" autoFocus required maxLength={80} value={name} onChange={(event) => setName(event.target.value)} placeholder="e.g. Aerial imagery inspection" />
            <label className="field-label" htmlFor="pm-description">DESCRIPTION</label>
            <textarea id="pm-description" rows={3} maxLength={500} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="What are you trying to annotate or detect?" />
            <label className="field-label" htmlFor="pm-task">COMPUTER VISION TASK</label>
            <CustomDropdown className="pm-task-dropdown" ariaLabel="Computer vision task" value={taskType} onChange={value => setTaskType(value as ProjectTaskType)} options={taskOptions}/>
            <div className="modal-actions"><button className="cancel-button" type="button" onClick={() => setModalOpen(false)}>Cancel</button><button className="create-button" type="submit" disabled={!name.trim() || saving}>{saving ? "Saving…" : editing ? "Save changes" : "Create project"} <ArrowRight size={14} /></button></div>
          </form>
        </div>
      )}
      {projectToDelete && (
        <div className="pm-dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !deleting) setProjectToDelete(null); }}>
          <section className="pm-dialog pm-danger-dialog" role="alertdialog" aria-modal="true" aria-labelledby="pm-delete-title" aria-describedby="pm-delete-description">
            <div className="pm-dialog-icon"><Trash2 size={17} /></div>
            <span className="section-kicker">PERMANENT DELETION</span>
            <h2 id="pm-delete-title">Delete this project?</h2>
            <p id="pm-delete-description">“{projectToDelete.name}” and its project-specific annotations and dataset links will be removed. Shared datasets and global image files will remain available to other projects and in the Image Library.</p>
            <p className="pm-dialog-note">If you may need this work later, cancel and export a project backup first.</p>
            <div className="pm-dialog-actions">
              <button className="cancel-button" type="button" onClick={() => setProjectToDelete(null)} disabled={deleting}>Keep project</button>
              <button className="pm-dialog-danger-button" type="button" onClick={() => void removeProject()} disabled={deleting}>{deleting ? "Deleting…" : "Delete project"}</button>
            </div>
          </section>
        </div>
      )}
    </section>
  );
}
