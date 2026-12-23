import { Check, Copy, Eye, EyeOff, FileUp, Layers, Play, Plus, Save, Settings, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { useActivePane, useAppStore } from "../store/useAppStore";
import type { MountedScriptOverlay } from "../types/market";

const DEFAULT_PINE = `//@version=5\nindicator("Indicateur personnalisé à double moyenne mobile", overlay=true)\nfast = ta.ema(close, 12)\nslow = ta.ema(close, 26)\nplot(fast, title="EMA 12", color=color.orange)\nplot(slow, title="EMA 26", color=color.blue)\n`;

export function PineEditorPanel() {
  const pane = useActivePane();
  const {
    scripts, activeScriptId, mountedScripts, loadScripts, createScript, saveScript, deleteScript,
    setActiveScriptId, setPineImportModalOpen, setEditingInputsScriptId, mountScript, unmountScript,
    toggleMountedScriptVisible, importPineFromFile,
  } = useAppStore(
    useShallow((s) => ({
      scripts: s.scripts, activeScriptId: s.activeScriptId, mountedScripts: s.mountedScripts,
      loadScripts: s.loadScripts, createScript: s.createScript, saveScript: s.saveScript,
      deleteScript: s.deleteScript, setActiveScriptId: s.setActiveScriptId,
      setPineImportModalOpen: s.setPineImportModalOpen, setEditingInputsScriptId: s.setEditingInputsScriptId,
      mountScript: s.mountScript, unmountScript: s.unmountScript,
      toggleMountedScriptVisible: s.toggleMountedScriptVisible, importPineFromFile: s.importPineFromFile,
    }))
  );

  const pineScripts = scripts.filter((s) => s.engine === "pine");
  const selected = pineScripts.find((s) => s.id === activeScriptId) ?? pineScripts[0] ?? null;
  const selectedMounted = selected ? mountedScripts.find((m) => m.id === selected.id || m.scriptId === selected.id) ?? null : null;

  const [name, setName] = useState("");
  const [code, setCode] = useState(DEFAULT_PINE);
  const [running, setRunning] = useState(false);
  const [copied, setCopied] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<MountedScriptOverlay | null>(null);
  const [mobileSection, setMobileSection] = useState<"editor" | "library" | "console">("editor");

  useEffect(() => { if (!scripts.length) void loadScripts(); }, [scripts.length, loadScripts]);
  useEffect(() => { if (selected) { setName(selected.name); setCode(selected.code); } }, [selected?.id, selected?.code, selected?.name]); // eslint-disable-line react-hooks/exhaustive-deps

  const activeResult = selectedMounted ?? lastResult;
  const saveOrCreate = async () => {
    const clean = name.trim() || "Script Pine sans nom";
    if (selected && selected.engine === "pine") { await saveScript(selected.id, { name: clean, code }); return { id: selected.id, clean, created: false }; }
    const created = await createScript(clean, "pine", code);
    setActiveScriptId(created.id);
    return { id: created.id, clean, created: true };
  };

  const handleRunAndMount = async () => {
    setRunning(true); setErrorMsg(null); setStatusMsg(null);
    try {
      const { id, clean } = await saveOrCreate();
      const mounted = await mountScript(id, { code, name: clean, inputs: selected?.inputs ?? {} });
      if (mounted) {
        setLastResult(mounted);
        const vp = mounted.plots.filter((p) => p.display !== "data_window" && p.display !== "none").length;
        setStatusMsg(`Monté « ${mounted.shortTitle || mounted.name}» : ${vp} courbes · ${mounted.fills.length} remplissages · ${mounted.shapes.length + mounted.markers.length} signaux · ${mounted.labels.length} étiquettes · ${mounted.tables.length} tableaux`);
      }
    } catch (e) { setErrorMsg(e instanceof Error ? e.message : "Échec de compilation ou d'exécution du script Pine"); }
    finally { setRunning(false); }
  };

  const handleSave = async () => {
    setErrorMsg(null);
    const { clean, created } = await saveOrCreate();
    setStatusMsg(`${created ? "Créé et enregistré" : "Enregistré"}«${clean}»`);
  };

  const handleNew = async () => {
    const c = await createScript(`Script Pine ${pineScripts.length + 1}`, "pine", DEFAULT_PINE);
    setActiveScriptId(c.id); setName(c.name); setCode(c.code);
  };

  const consolePlots = activeResult?.plots ?? [];

  return (
    <div
      className="relative flex-1 min-h-0 flex flex-col lg:flex-row gap-2 text-xs overflow-hidden"
      onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDragActive(true); } }}
      onDragLeave={() => setDragActive(false)}
      onDrop={(e) => {
        setDragActive(false);
        const f = e.dataTransfer.files?.[0];
        if (f && /\.(pine|txt|pinescript)$/i.test(f.name)) {
          e.preventDefault();
          void importPineFromFile(f).then((c) => { setActiveScriptId(c.id); setStatusMsg(`Importé et monté « ${c.name}»`); });
        }
      }}
    >
      {dragActive && <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center rounded border-2 border-dashed border-[var(--tv-accent)] bg-[#2962ff1a] text-sm font-medium">Relâcher le fichier pour importer le script .pine et le superposer au graphique</div>}

      <div className="flex lg:hidden items-center gap-1 shrink-0 bg-[var(--tv-panel)] p-1 rounded border border-[var(--tv-border)]">
        {([["editor", "Ethereum"], ["library", `Bibliothèque de scripts (${pineScripts.length})`], ["console", `Montés (${mountedScripts.length})`]] as const).map(([id, lbl]) => (
          <button key={id} onClick={() => setMobileSection(id)} className={`flex-1 py-1.5 rounded text-[11px] cursor-pointer transition ${mobileSection === id ? "bg-[var(--tv-accent)] text-white font-medium" : "text-[var(--tv-text-muted)]"}`}>{lbl}</button>
        ))}
      </div>

      <div className={`${mobileSection === "library" ? "flex flex-1" : "hidden"} lg:flex lg:flex-none lg:w-56 shrink-0 border border-[var(--tv-border)] rounded bg-[var(--tv-panel)] flex-col overflow-hidden`}>
        <div className="px-2.5 py-1.5 border-b border-[var(--tv-border)] flex items-center justify-between gap-1">
          <span className="font-semibold text-[11px]">Bibliothèque de scripts Pine</span>
          <div className="flex items-center gap-1">
            <button onClick={() => setPineImportModalOpen(true)} className="flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-[var(--tv-border)] hover:bg-[var(--tv-panel-hover)] text-[10px] cursor-pointer" title="Importer un script .pine depuis un fichier local ou un lien GitHub"><FileUp className="w-3 h-3 text-[#26a69a]" /> Importer</button>
            <button onClick={() => void handleNew()} className="flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[var(--tv-accent)] text-white text-[10px] cursor-pointer"><Plus className="w-3 h-3" /> Nouveau</button>
          </div>
        </div>
        <div className="flex-1 overflow-y-auto p-1 space-y-0.5">
          {pineScripts.map((sc) => {
            const mounted = mountedScripts.some((m) => m.id === sc.id || m.scriptId === sc.id);
            return (
              <div key={sc.id} onClick={() => { setActiveScriptId(sc.id); setName(sc.name); setCode(sc.code); setMobileSection("editor"); }} className={`group flex items-center justify-between gap-1 px-2 py-2 lg:py-1.5 rounded cursor-pointer ${selected?.id === sc.id ? "bg-[#2962ff24] text-[var(--tv-accent)] font-medium" : "hover:bg-[var(--tv-panel-hover)] text-[var(--tv-text)]"}`}>
                <div className="flex items-center gap-1.5 min-w-0 flex-1">
                  {mounted && <span className="w-1.5 h-1.5 rounded-full bg-[#26a69a] shrink-0" title="Monté sur le graphique principal" />}
                  <span className="truncate">{sc.name}</span>
                </div>
                <div className="flex items-center gap-0.5 shrink-0">
                  <button onClick={(e) => { e.stopPropagation(); void (mounted ? unmountScript(sc.id) : mountScript(sc.id)); }} title={mounted ? "Supprimer du graphique" : "Monter sur le graphique"} className={`p-1 lg:p-0.5 rounded cursor-pointer ${mounted ? "text-[#26a69a]" : "opacity-100 lg:opacity-0 lg:group-hover:opacity-100 text-[var(--tv-text-muted)] hover:text-[var(--tv-text)]"}`}><Layers className="w-3 h-3" /></button>
                  <button onClick={(e) => { e.stopPropagation(); void deleteScript(sc.id); }} aria-label={`Supprimer le script ${sc.name}`} className="opacity-100 lg:opacity-0 lg:group-hover:opacity-100 p-1 lg:p-0.5 hover:text-[#ef5350] cursor-pointer" title="Supprimer le script"><Trash2 className="w-3.5 h-3.5 lg:w-3 lg:h-3" /></button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className={`${mobileSection === "editor" ? "flex" : "hidden"} lg:flex flex-1 min-w-0 min-h-0 flex-col border border-[var(--tv-border)] rounded bg-[var(--tv-panel)] overflow-hidden`}>
        <div className="px-2.5 py-1.5 border-b border-[var(--tv-border)] flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nom du script" className="w-36 sm:w-44 px-2 py-1 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] text-base sm:text-xs text-[var(--tv-text)] outline-none focus:border-[var(--tv-accent)]" />
            <span className="hidden xl:inline text-[11px] text-[var(--tv-text-muted)]">LuxAlgo/PineTS (v5/v6) · {pane.symbol} ({pane.bars.length} bougies)</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button onClick={() => setPineImportModalOpen(true)} className="flex items-center gap-1 px-2 py-1 rounded border border-[var(--tv-border)] hover:bg-[var(--tv-panel-hover)] cursor-pointer" title="Importer un .pine local ou un lien GitHub"><FileUp className="w-3.5 h-3.5 text-[#26a69a]" /><span>Importer .pine</span></button>
            {selected && <button onClick={() => setEditingInputsScriptId(selected.id)} className="flex items-center gap-1 px-2 py-1 rounded border border-[var(--tv-border)] hover:bg-[var(--tv-panel-hover)] cursor-pointer" title="Configurer les paramètres input du script"><Settings className="w-3.5 h-3.5" /><span>Paramètres</span></button>}
            <button onClick={() => { navigator.clipboard.writeText(code).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1800); }).catch(() => setErrorMsg("Échec de la copie dans le presse-papiers — sélectionnez et copiez manuellement")); }} className="flex items-center gap-1 px-2 py-1 rounded border border-[var(--tv-border)] hover:bg-[var(--tv-panel-hover)] cursor-pointer" title="Copier le code source dans le presse-papiers">
              {copied ? <Check className="w-3.5 h-3.5 text-[#26a69a]" /> : <Copy className="w-3.5 h-3.5" />}<span className="hidden sm:inline">{copied ? "Copié" : "Copier"}</span>
            </button>
            <button onClick={() => void handleSave()} className="flex items-center gap-1 px-2.5 py-1 rounded border border-[var(--tv-border)] hover:bg-[var(--tv-panel-hover)] cursor-pointer"><Save className="w-3.5 h-3.5" /><span>Enregistrer</span></button>
            <button onClick={() => void handleRunAndMount()} disabled={running} className="flex items-center gap-1 px-3 py-1 rounded bg-[var(--tv-accent)] text-white hover:opacity-90 disabled:opacity-50 cursor-pointer"><Play className="w-3.5 h-3.5" /><span>{running ? "Exécution..." : selectedMounted ? "Mettre à jour la superposition" : "Exécuter et ajouter au graphique"}</span></button>
          </div>
        </div>
        <textarea value={code} onChange={(e) => setCode(e.target.value)} spellCheck={false} className="flex-1 w-full p-2.5 bg-[var(--tv-bg)] text-[var(--tv-text)] font-mono text-xs leading-relaxed outline-none resize-none" />
      </div>

      <div className={`${mobileSection === "console" ? "flex flex-1" : "hidden"} lg:flex lg:flex-none lg:w-64 shrink-0 border border-[var(--tv-border)] rounded bg-[var(--tv-panel)] p-2.5 flex-col gap-2 overflow-y-auto`}>
        <div className="flex items-center justify-between"><span className="font-semibold text-[11px]">Scripts montés sur le graphique ({mountedScripts.length})</span><span className="text-[10px] text-[var(--tv-text-muted)]">Supporte la superposition de plusieurs scripts sur le même graphique</span></div>
        {mountedScripts.length > 0 && (
          <div className="space-y-1">
            {mountedScripts.map((ms) => (
              <div key={ms.id} className="flex items-center justify-between gap-1 px-2 py-1 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)]/70 text-[11px]">
                <span className="truncate flex-1">{ms.shortTitle || ms.name}</span>
                <div className="flex items-center gap-0.5 shrink-0">
                  {ms.inputMetas.length > 0 && <button onClick={() => setEditingInputsScriptId(ms.id)} className="p-0.5 text-[var(--tv-text-muted)] hover:text-[var(--tv-text)] cursor-pointer" title="Paramètres"><Settings className="w-3 h-3" /></button>}
                  <button onClick={() => toggleMountedScriptVisible(ms.id)} className="p-0.5 text-[var(--tv-text-muted)] hover:text-[var(--tv-text)] cursor-pointer" title="Afficher/masquer">{ms.visible ? <Eye className="w-3 h-3 text-[#26a69a]" /> : <EyeOff className="w-3 h-3" />}</button>
                  <button onClick={() => void unmountScript(ms.id)} className="p-0.5 text-[var(--tv-text-muted)] hover:text-[#ef5350] cursor-pointer" title="Retirer"><X className="w-3 h-3" /></button>
                </div>
              </div>
            ))}
          </div>
        )}
        {(errorMsg || activeResult?.error) && <div className="p-2 rounded bg-[#ef5350]/15 text-[#ef5350] text-[11px] whitespace-pre-wrap break-all">{errorMsg || activeResult?.error}</div>}
        {statusMsg && <div className="p-2 rounded bg-[#26a69a]/15 text-[#26a69a] text-[11px]">{statusMsg}</div>}
        <div className="font-semibold text-[11px] pt-1 border-t border-[var(--tv-border)]/60">Séquence de sortie et fenêtre de données</div>
        {!consolePlots.length ? (
          <div className="text-[11px] text-[var(--tv-text-muted)]">Supporte Pine v5/v6 : `input.*`, `request.security`, `plot`, `fill`, `bgcolor`, `barcolor`, `plotshape`, `line`/`label`/`box`/`table`. Supporte le glisser-déposer de fichiers `.pine` pour import direct.</div>
        ) : (
          <div className="space-y-1">
            {consolePlots.map((p) => {
              let lv: number | null = null;
              for (let i = p.data.length - 1; i >= 0; i--) if (p.data[i].value !== null) { lv = p.data[i].value; break; }
              return (
                <div key={`${p.title}-${p.display ?? "all"}`} className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)]/60 text-[11px]">
                  <span className="truncate">{p.title}</span><span className="font-mono text-[var(--tv-accent)] shrink-0">{lv !== null ? lv.toFixed(2) : "--"}</span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
