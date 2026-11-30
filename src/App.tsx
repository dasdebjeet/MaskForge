import { useRef, useState } from "react";
import {
  Activity, ArrowDownRight, ArrowRight, ArrowUpRight, Bell, Check,
  ChevronDown, CircleHelp, Clock3, Command, Database, FileImage,
  FolderKanban, Grid2X2, Layers3, Plus, Search, Settings2, Sparkles,
  Upload, WandSparkles, X,
} from "lucide-react";

type Project = {
  name: string;
  description: string;
  images: string;
  progress: number;
  updated: string;
  tone: "orange" | "blue" | "stone";
  initials: string;
};

const projects: Project[] = [
  { name: "Urban surfaces", description: "Street-level scene parsing", images: "2,480 images", progress: 68, updated: "12 min ago", tone: "orange", initials: "US" },
  { name: "Botanical forms", description: "Leaf and plant instance masks", images: "864 images", progress: 42, updated: "Yesterday", tone: "blue", initials: "BF" },
  { name: "Material library", description: "Texture and material segmentation", images: "1,206 images", progress: 91, updated: "2 days ago", tone: "stone", initials: "ML" },
];

const navItems = [
  { label: "Overview", icon: Grid2X2 },
  { label: "Projects", icon: FolderKanban },
  { label: "Datasets", icon: Database },
  { label: "Experiments", icon: Activity },
];

function BrandMark() {
  return (
    <div className="brand-lockup">
      <div className="brand-mark" aria-hidden="true">
        <span /><span /><span /><span />
      </div>
      <span className="brand-name">mask<span>forge</span></span>
    </div>
  );
}

function App() {
  const [activeNav, setActiveNav] = useState("Overview");
  const [query, setQuery] = useState("");
  const [notice, setNotice] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [projectName, setProjectName] = useState("");
  const [localProjects, setLocalProjects] = useState(projects);
  const fileRef = useRef<HTMLInputElement>(null);

  const filteredProjects = localProjects.filter((project) =>
    project.name.toLowerCase().includes(query.toLowerCase()),
  );

  function handleFiles(files: FileList | null) {
    if (!files?.length) return;
    const valid = Array.from(files).filter((file) => file.type.startsWith("image/"));
    if (!valid.length) {
      setNotice("Choose image files to add to a dataset.");
      return;
    }
    setNotice(`${valid.length} image${valid.length === 1 ? "" : "s"} selected — dataset ingestion is coming next.`);
  }

  function createProject() {
    const name = projectName.trim();
    if (!name) return;
    setLocalProjects((current) => [
      { name, description: "New segmentation workspace", images: "0 images", progress: 0, updated: "Just now", tone: "orange", initials: name.slice(0, 2).toUpperCase() },
      ...current,
    ]);
    setProjectName("");
    setShowCreate(false);
    setNotice(`Workspace “${name}” created in this session.`);
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="sidebar-top">
          <BrandMark />
          <div className="workspace-switcher">
            <div className="workspace-avatar">D</div>
            <div className="workspace-copy"><strong>Debjeet's studio</strong><span>Personal workspace</span></div>
            <ChevronDown size={15} />
          </div>
        </div>

        <div className="nav-section">
          <p className="eyebrow nav-label">WORKSPACE</p>
          <nav aria-label="Main navigation">
            {navItems.map(({ label, icon: Icon }) => (
              <button key={label} className={`nav-link ${activeNav === label ? "active" : ""}`} onClick={() => setActiveNav(label)}>
                <Icon size={17} strokeWidth={1.8} /><span>{label}</span>
                {label === "Projects" && <span className="nav-count">{localProjects.length}</span>}
              </button>
            ))}
          </nav>
        </div>

        <div className="sidebar-bottom">
          <div className="storage-card">
            <div className="storage-heading"><span>LOCAL STORAGE</span><span>0.0 / 5 GB</span></div>
            <div className="storage-track"><span /></div>
            <p>Files stay on this device in the MVP.</p>
          </div>
          <button className="nav-link"><Settings2 size={17} /><span>Settings</span></button>
          <button className="nav-link"><CircleHelp size={17} /><span>Help & feedback</span></button>
          <div className="profile-row">
            <div className="profile-avatar">DD</div>
            <div className="workspace-copy"><strong>Debjeet Das</strong><span>Free workspace</span></div>
            <button className="icon-button small" aria-label="Profile options"><ChevronDown size={15} /></button>
          </div>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div className="breadcrumb"><span>Workspace</span><span className="crumb-slash">/</span><strong>{activeNav}</strong></div>
          <div className="topbar-actions">
            <div className="system-status"><span className="status-dot" /> All systems operational</div>
            <button className="icon-button" aria-label="Search" onClick={() => document.getElementById("project-search")?.focus()}><Search size={17} /></button>
            <button className="icon-button notification-button" aria-label="Notifications"><Bell size={17} /><i /></button>
            <div className="topbar-divider" />
            <button className="help-shortcut"><Command size={13} /> <span>K</span></button>
          </div>
        </header>

        <div className="content-wrap">
          <section className="welcome-row">
            <div>
              <div className="date-line"><span className="date-rule" /> THE ANNOTATION FOUNDRY <span className="date-dot">•</span> WORKSPACE 01</div>
              <h1>Make every<br /><em>pixel count.</em></h1>
              <p className="welcome-copy">Your visual data, shaped with intention. Pick up where you left off or start something new.</p>
            </div>
            <div className="welcome-stamp">
              <div className="stamp-ring"><Layers3 size={25} strokeWidth={1.3} /></div>
              <span>HUMAN IN THE LOOP</span>
              <strong>01 <i>/</i> 04</strong>
            </div>
          </section>

          <section className="quick-actions" aria-label="Quick actions">
            <button className="quick-card primary-quick" onClick={() => setShowCreate(true)}>
              <span className="quick-icon"><Plus size={19} /></span>
              <span className="quick-text"><strong>New project</strong><small>Start a segmentation workspace</small></span>
              <ArrowUpRight size={17} className="quick-arrow" />
            </button>
            <button className="quick-card" onClick={() => fileRef.current?.click()}>
              <span className="quick-icon upload-icon"><Upload size={18} /></span>
              <span className="quick-text"><strong>Import images</strong><small>Bring your source images in</small></span>
              <ArrowUpRight size={17} className="quick-arrow" />
            </button>
            <button className="quick-card" onClick={() => setActiveNav("Experiments")}>
              <span className="quick-icon experiment-icon"><WandSparkles size={18} /></span>
              <span className="quick-text"><strong>Explore workflows</strong><small>Human + model collaboration</small></span>
              <ArrowUpRight size={17} className="quick-arrow" />
            </button>
            <input ref={fileRef} className="visually-hidden" type="file" accept="image/*" multiple onChange={(event) => handleFiles(event.target.files)} />
          </section>

          {notice && <div className="notice" role="status"><Check size={15} />{notice}<button onClick={() => setNotice("")} aria-label="Dismiss"><X size={14} /></button></div>}

          <section className="metrics-grid" aria-label="Workspace summary">
            <div className="metric-card"><div className="metric-top"><span>ACTIVE PROJECTS</span><FolderKanban size={16} /></div><div className="metric-value">{localProjects.length.toString().padStart(2, "0")}<span className="metric-change neutral"><ArrowUpRight size={13} /> +1 this week</span></div><div className="metric-foot">Across your workspace</div></div>
            <div className="metric-card"><div className="metric-top"><span>IMAGES IN LIBRARY</span><FileImage size={16} /></div><div className="metric-value">04,550<span className="metric-change positive"><ArrowUpRight size={13} /> 12.8%</span></div><div className="metric-foot">Ready for annotation</div></div>
            <div className="metric-card"><div className="metric-top"><span>ANNOTATIONS</span><Layers3 size={16} /></div><div className="metric-value">02,184<span className="metric-change positive"><ArrowUpRight size={13} /> 8.4%</span></div><div className="metric-foot">Masks created to date</div></div>
            <div className="metric-card"><div className="metric-top"><span>REVIEW QUEUE</span><Clock3 size={16} /></div><div className="metric-value">128<span className="metric-change attention"><ArrowDownRight size={13} /> 6.2%</span></div><div className="metric-foot">Images awaiting review</div></div>
          </section>

          <section className="projects-section">
            <div className="section-heading">
              <div><div className="section-kicker">YOUR WORKBENCH <span>—</span> 01</div><h2>Recent projects <span className="heading-count">{localProjects.length.toString().padStart(2, "0")}</span></h2></div>
              <div className="project-controls">
                <label className="search-field"><Search size={15} /><input id="project-search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Find a project..." /></label>
                <button className="text-button" onClick={() => setActiveNav("Projects")}>View all <ArrowRight size={15} /></button>
              </div>
            </div>
            <div className="project-grid">
              {filteredProjects.map((project, index) => (
                <article className="project-card" key={project.name}>
                  <div className={`project-art art-${project.tone}`}>
                    <div className="art-grid" />
                    <span className="art-index">0{index + 1} / PROJECT</span>
                    <div className="art-geometry"><span /><span /><span /></div>
                    <span className="art-initials">{project.initials}</span>
                    <button className="project-open" aria-label={`Open ${project.name}`} onClick={() => setNotice(`“${project.name}” annotation workspace is planned for the next milestone.`)}><ArrowUpRight size={17} /></button>
                  </div>
                  <div className="project-info">
                    <div className="project-title-row"><h3>{project.name}</h3><span className="project-menu">•••</span></div>
                    <p>{project.description}</p>
                    <div className="project-meta"><span><FileImage size={13} /> {project.images}</span><span>Updated {project.updated}</span></div>
                    <div className="progress-row"><div className="progress-track"><span style={{ width: `${project.progress}%` }} /></div><strong>{project.progress}%</strong></div>
                  </div>
                </article>
              ))}
              {filteredProjects.length === 0 && <div className="empty-search">No projects match “{query}”. Try another search.</div>}
            </div>
          </section>

          <section className="bottom-grid">
            <div className="activity-panel">
              <div className="panel-heading"><div><div className="section-kicker">LATEST MOVEMENT</div><h2>Activity log</h2></div><button className="icon-button small"><ArrowUpRight size={16} /></button></div>
              <div className="activity-list">
                <div className="activity-item"><div className="activity-icon orange"><Layers3 size={15} /></div><div><strong>Mask review completed</strong><p>Urban surfaces <span>·</span> 24 masks approved</p></div><time>12m</time></div>
                <div className="activity-item"><div className="activity-icon blue"><Database size={15} /></div><div><strong>Dataset imported</strong><p>Botanical forms <span>·</span> 186 images added</p></div><time>1d</time></div>
                <div className="activity-item"><div className="activity-icon stone"><Sparkles size={15} /></div><div><strong>Suggestion batch generated</strong><p>Material library <span>·</span> 92 candidates</p></div><time>2d</time></div>
              </div>
            </div>
            <div className="next-panel">
              <div className="next-top"><span className="section-kicker">UP NEXT</span><span className="next-number">02</span></div>
              <div className="next-graphic"><div className="crosshair crosshair-a" /><div className="crosshair crosshair-b" /><div className="scan-line" /><div className="scan-square" /></div>
              <h3>Bring your data<br />into focus.</h3>
              <p>Start with a folder of images. We'll help you turn it into a structured segmentation dataset.</p>
              <button className="next-link" onClick={() => fileRef.current?.click()}>Import a dataset <ArrowRight size={15} /></button>
            </div>
          </section>

          <footer className="footer"><span>MASKFORGE <i>©</i> 2026</span><span>BUILT FOR PIXEL-PERFECT WORK <span className="footer-star">✳</span></span><span>LOCAL-FIRST BY DESIGN</span></footer>
        </div>
      </main>

      {showCreate && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowCreate(false); }}>
        <div className="create-modal" role="dialog" aria-modal="true" aria-labelledby="create-title">
          <div className="modal-top"><span className="section-kicker">NEW WORKSPACE / 01</span><button className="icon-button" onClick={() => setShowCreate(false)} aria-label="Close"><X size={17} /></button></div>
          <div className="modal-symbol"><Plus size={22} /></div>
          <h2 id="create-title">Start with a<br /><em>blank canvas.</em></h2>
          <p>Give this project a name. You can configure classes and annotation settings next.</p>
          <label className="field-label" htmlFor="project-name">PROJECT NAME</label>
          <input id="project-name" autoFocus value={projectName} onChange={(event) => setProjectName(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") createProject(); }} placeholder="e.g. Aerial imagery v1" />
          <div className="modal-actions"><button className="cancel-button" onClick={() => setShowCreate(false)}>Cancel</button><button className="create-button" onClick={createProject} disabled={!projectName.trim()}>Create project <ArrowRight size={15} /></button></div>
        </div>
      </div>}
    </div>
  );
}

export default App;
