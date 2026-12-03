import { Calendar, ChevronLeft, ChevronRight, X } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { isCompleteDatePtBr, isoDateToPtBr, normalizeDatePtBr, ptBrToIsoDate } from "../lib/dateFormat";
import { listMotoristasComServicoOuRotinaNoDia } from "../lib/detalheServicoDayMarkers";
import { mergeViaturasCatalog, isValueInCatalog, useCatalogItems } from "../context/catalog-items-context";
import { useDetalheServico } from "../context/detalhe-servico-context";
import {
  appendVistoriaInspection,
  CHECKLIST_ITEMS,
  checklistComOkPorDefeito,
  applySituacaoVtrPendingPrefillForViatura,
  autoResolveAdministrativeRedundanciesOnCommonSave,
  autoResolveOlderPendingRowsOnSave,
  autoResolveCommonRedundanciesOnAdministrativeSave,
  emptyChecklist,
  emptyChecklistNotes,
  formatIsoDatePtBr,
  isViaturaLocalizacao,
  isoDateFromDate,
  primeiroLabelAnotacoesSemObservacao,
  findLatestInspectionForFormPrefill,
  segmentarObservacaoAdmin,
  VIATURA_LOCALIZACAO_OPCOES,
  type ViaturaLocalizacao,
  normalizeDriverKey,
  parseIsoDate,
  resolveViaturasParaMotoristaEscalaNoDia,
  type ChecklistKey,
  type VistoriaChecklist,
  type VistoriaChecklistNotes,
  type VistoriaInspection,
} from "../lib/vistoriaInspectionShared";
import { Button } from "../components/ui/button";
import { cn } from "../lib/utils";
import { saveVistoriaRubricaByInspectionId } from "../lib/firebase/vistoriaRubricaFirestore";
import { buildVistoriaRubricaRef } from "../lib/rubricaDrawing";
import { useSaidasMobileFilterDate } from "./saidas-mobile-filter-date-context";
import { MOBILE_MODAL_OVERLAY_CLASS } from "./mobileModalOverlayClass";
import { RubricaSignaturePad, type RubricaSignaturePadHandle } from "./rubrica-signature-pad";
import { useMobileLoadingOverlay } from "./mobile-loading-context";
import type { MobileProgressReporter } from "./mobile-loading-context";
import {
  ensureVistoriaCloudStateSyncStarted,
  getVistoriaCloudState,
  isVistoriaCloudStateHydrated,
  subscribeVistoriaCloudStateChange,
} from "../lib/vistoriaCloudState";
import { DEMO_FINISH_ALERT, MOBILE_DEMO_MARKER } from "../lib/mobileDemoExamples";
import { loadActiveMobileMotorista } from "../lib/mobileMotoristaCredentials";

function addDaysToIso(iso: string, delta: number): string {
  const d = parseIsoDate(iso);
  if (!d) return iso;
  d.setDate(d.getDate() + delta);
  return isoDateFromDate(d);
}

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Fluxo avulso: após senha no layout, escolhe-se viatura e abre-se o formulário para este motorista (sem exigir «S» na escala). */
  administrativeVistoriadorMotorista?: string | null;
  /** Modo exemplo: lista 2 motoristas com placas vermelhas; formulário demo sem gravação. */
  demoMode?: boolean;
  demoMotorista?: string | null;
};

type RubricaSyncStage = "idle" | "preparing" | "uploadingRubrica" | "confirmingInspection";

function isLikelyDocumentSizeError(error: unknown): boolean {
  const code = error && typeof error === "object" && "code" in error ? String((error as { code?: string }).code) : "";
  const msg =
    error && typeof error === "object" && "message" in error ? String((error as { message?: string }).message) : "";
  const haystack = `${code} ${msg}`.toLowerCase();
  return (
    haystack.includes("invalid-argument") ||
    haystack.includes("document too large") ||
    haystack.includes("payload") ||
    haystack.includes("size")
  );
}

async function optimizeRubricaDataUrl(dataUrl: string | undefined): Promise<string | undefined> {
  const src = dataUrl?.trim();
  if (!src || !src.startsWith("data:image/")) return src || undefined;
  // Evita processamento quando já está num tamanho baixo para Firestore.
  if (src.length <= 120_000) return src;
  if (typeof document === "undefined") return src;

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("Falha ao carregar rubrica para otimização."));
    el.src = src;
  });

  const maxW = 900;
  const maxH = 420;
  const scale = Math.min(1, maxW / Math.max(1, img.width), maxH / Math.max(1, img.height));
  const outW = Math.max(1, Math.round(img.width * scale));
  const outH = Math.max(1, Math.round(img.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext("2d");
  if (!ctx) return src;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, outW, outH);
  ctx.drawImage(img, 0, 0, outW, outH);

  const candidates = [
    canvas.toDataURL("image/png"),
    canvas.toDataURL("image/jpeg", 0.8),
    canvas.toDataURL("image/jpeg", 0.65),
    canvas.toDataURL("image/jpeg", 0.5),
  ].filter(Boolean);

  let smallest = src;
  for (const c of candidates) {
    if (c.length < smallest.length) smallest = c;
  }
  return smallest;
}

function newInspectionId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `vistoria-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

/**
 * Vista mobile (Android/iOS): fluxo alinhado à aba Vistoriar — dia, viaturas com S + responsabilidade.
 * «Na Oficina» / «Destacada»: modal de rubrica ao escolher a opção; «Confirmar e guardar» grava e fecha o painel.
 * «A Bordo»: «Salvar vistoria» abre o modal; «Confirmar e guardar» grava e fecha o painel.
 */
export function MobileVistoriaFullscreen({
  open,
  onOpenChange,
  administrativeVistoriadorMotorista = null,
  demoMode = false,
  demoMotorista = null,
}: Props) {
  const { runWithTrackedProgress } = useMobileLoadingOverlay();
  const { filterDatePtBr } = useSaidasMobileFilterDate();
  const { items: catalogItems } = useCatalogItems();
  const viaturasCatalogo = useMemo(() => {
    const v = mergeViaturasCatalog(catalogItems);
    return [...v].sort((a, b) => a.localeCompare(b, "pt-BR"));
  }, [catalogItems]);
  const motoristasCatalogo = useMemo(
    () =>
      [...new Set(catalogItems.motoristas.map((m) => m.trim()).filter(Boolean))].sort((a, b) =>
        a.localeCompare(b, "pt-BR"),
      ),
    [catalogItems.motoristas],
  );
  const [view, setView] = useState<"list" | "adminViatura" | "form">("list");
  const [adminViaturaDraft, setAdminViaturaDraft] = useState("");
  const [selectedDate, setSelectedDate] = useState(() => isoDateFromDate(new Date()));
  const [vistoriaDatePtBr, setVistoriaDatePtBr] = useState(() =>
    isoDateToPtBr(isoDateFromDate(new Date())),
  );
  const [rubricaPadKey, setRubricaPadKey] = useState(0);
  const { bundle, awaitingFirstCloudSnapshot } = useDetalheServico();
  const bundleLoading = awaitingFirstCloudSnapshot;

  const [formMotorista, setFormMotorista] = useState("");
  const [formViatura, setFormViatura] = useState("");
  const [localizacaoViatura, setLocalizacaoViatura] = useState<ViaturaLocalizacao>("A Bordo");
  const [inspectionChecklist, setInspectionChecklist] = useState<VistoriaChecklist>(() => emptyChecklist());
  const [inspectionChecklistNotes, setInspectionChecklistNotes] = useState<VistoriaChecklistNotes>(() =>
    emptyChecklistNotes(),
  );
  const inspectionFormDirtyRef = useRef(false);

  const [rubricaOpen, setRubricaOpen] = useState(false);
  const [rubricaSubmitPressed, setRubricaSubmitPressed] = useState(false);
  const [rubricaSubmitLoading, setRubricaSubmitLoading] = useState(false);
  const [rubricaSyncStage, setRubricaSyncStage] = useState<RubricaSyncStage>("idle");
  const [avisoObservacaoItemLabel, setAvisoObservacaoItemLabel] = useState<string | null>(null);
  const [saveSuccessOpen, setSaveSuccessOpen] = useState(false);
  const successCloseTimerRef = useRef<number | null>(null);
  const rubricaModalIntentRef = useRef<"captureNaoAbordo" | "finalizeAbordo" | null>(null);
  const rubricaPadRef = useRef<RubricaSignaturePadHandle>(null);
  const rubricaTitleId = useId();
  const avisoObservacaoTitleId = useId();
  const confirmOkClearsNoteTitleId = useId();
  const [confirmOkClearsNote, setConfirmOkClearsNote] = useState<{ key: ChecklistKey; label: string } | null>(null);
  const [driverConfirmOpen, setDriverConfirmOpen] = useState(false);
  const [driverConfirmExpectedMotorista, setDriverConfirmExpectedMotorista] = useState("");
  const [driverConfirmViatura, setDriverConfirmViatura] = useState("");
  const [driverConfirmUseDifferent, setDriverConfirmUseDifferent] = useState(false);
  const [driverConfirmSelectedMotorista, setDriverConfirmSelectedMotorista] = useState("");
  const adminFormSnapshotRef = useRef<{
    checklist: VistoriaChecklist;
    notes: VistoriaChecklistNotes;
    source: VistoriaInspection | null;
  } | null>(null);

  const [assignments, setAssignments] = useState(() => getVistoriaCloudState().assignments);
  const [inspections, setInspections] = useState(() => getVistoriaCloudState().inspections);
  const cloudHydrated = isVistoriaCloudStateHydrated();
  const calendarReady = cloudHydrated && !bundleLoading;

  useEffect(() => {
    if (!open) return;
    window.dispatchEvent(new CustomEvent<number>("sot-mobile-vistoria-progress", { detail: 15 }));
  }, [open]);

  useEffect(() => {
    if (!open || !demoMode) return;
    setView("list");
    inspectionFormDirtyRef.current = false;
  }, [open, demoMode]);

  useEffect(() => {
    if (!open || !cloudHydrated) return;
    window.dispatchEvent(new CustomEvent<number>("sot-mobile-vistoria-progress", { detail: 55 }));
  }, [open, cloudHydrated]);

  useEffect(() => {
    if (!open || bundleLoading) return;
    window.dispatchEvent(new CustomEvent<number>("sot-mobile-vistoria-progress", { detail: 82 }));
  }, [open, bundleLoading]);

  useEffect(() => {
    if (!open || !calendarReady) return;
    window.dispatchEvent(new CustomEvent<number>("sot-mobile-vistoria-progress", { detail: 100 }));
    window.dispatchEvent(new Event("sot-mobile-vistoria-ready"));
  }, [open, calendarReady]);

  const viaturasPorMotorista = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const a of assignments) {
      const key = normalizeDriverKey(a.motorista);
      if (!key) continue;
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(a.viatura);
    }
    for (const [key, list] of map.entries()) {
      map.set(
        key,
        [...new Set(list.map((v) => v.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, "pt-BR")),
      );
    }
    return map;
  }, [assignments]);

  const isAdminSession = Boolean(administrativeVistoriadorMotorista?.trim());

  const substituicoesSelectedDate = bundle?.servicoSubstituicoesByDay?.[selectedDate];

  const viaturasSugeridasAdmin = useMemo(() => {
    const m = administrativeVistoriadorMotorista?.trim();
    if (!m) return [];
    return resolveViaturasParaMotoristaEscalaNoDia(m, viaturasPorMotorista, substituicoesSelectedDate);
  }, [administrativeVistoriadorMotorista, viaturasPorMotorista, substituicoesSelectedDate]);

  const motoristasComSRelevantes = useMemo(() => {
    if (!bundle) return [];
    const marcados = listMotoristasComServicoOuRotinaNoDia(bundle, selectedDate);
    const byNorm = new Map<string, string>();
    for (const row of marcados) {
      if (!row.servico) continue;
      const name = row.motorista.trim();
      if (!name) continue;
      const nk = normalizeDriverKey(name);
      if (!nk) continue;
      if (!byNorm.has(nk)) byNorm.set(nk, name);
    }
    return [...byNorm.values()]
      .filter(
        (name) =>
          resolveViaturasParaMotoristaEscalaNoDia(name, viaturasPorMotorista, substituicoesSelectedDate)
            .length > 0,
      )
      .sort((a, b) => a.localeCompare(b, "pt-BR"));
  }, [bundle, selectedDate, viaturasPorMotorista, substituicoesSelectedDate]);

  /** Lista fictícia (2 motoristas + placas reais) só no modo exemplo — placas sempre vermelhas. */
  const demoListaMotoristas = useMemo(() => {
    if (!demoMode) return [] as { motorista: string; viaturas: string[] }[];
    const nomes = motoristasCatalogo.length > 0 ? motoristasCatalogo : catalogItems.motoristas;
    const placas =
      viaturasCatalogo.length > 0
        ? viaturasCatalogo
        : [...(catalogItems.ambulancias ?? []), ...(catalogItems.viaturasAdministrativas ?? [])]
            .map((p) => p.trim())
            .filter(Boolean);

    const thiagoKey = "thiago lopes";
    const thiagoFromCatalog = nomes.find((n) => normalizeDriverKey(n).includes(thiagoKey));
    const thiagoFromSession = (demoMotorista ?? "").trim() || loadActiveMobileMotorista()?.trim() || "";
    const thiagoNome =
      thiagoFromCatalog ||
      (thiagoFromSession && normalizeDriverKey(thiagoFromSession).includes(thiagoKey)
        ? thiagoFromSession
        : "") ||
      "2°SG Thiago Lopes";

    const outroNome =
      nomes.find((n) => {
        const nk = normalizeDriverKey(n);
        return nk && nk !== normalizeDriverKey(thiagoNome) && !nk.includes(thiagoKey);
      }) || "2°SG Gerson Rocha";

    const placasThiagoResp = resolveViaturasParaMotoristaEscalaNoDia(
      thiagoNome,
      viaturasPorMotorista,
      substituicoesSelectedDate,
    );
    const placasOutroResp = resolveViaturasParaMotoristaEscalaNoDia(
      outroNome,
      viaturasPorMotorista,
      substituicoesSelectedDate,
    );

    const placaThiago =
      placasThiagoResp[0] ||
      placas.find((p) => /LSB-8C53/i.test(p)) ||
      placas[0] ||
      "LSB-8C53";
    const placaOutro =
      placasOutroResp.find((p) => p.trim().toLowerCase() !== placaThiago.trim().toLowerCase()) ||
      placas.find((p) => p.trim().toLowerCase() !== placaThiago.trim().toLowerCase()) ||
      placas[1] ||
      placaThiago;

    return [
      { motorista: thiagoNome, viaturas: [placaThiago] },
      { motorista: outroNome, viaturas: [placaOutro] },
    ];
  }, [
    demoMode,
    demoMotorista,
    motoristasCatalogo,
    viaturasCatalogo,
    catalogItems.motoristas,
    catalogItems.ambulancias,
    catalogItems.viaturasAdministrativas,
    viaturasPorMotorista,
    substituicoesSelectedDate,
  ]);

  /** Data da vistoria = data do filtro das saídas (dd/mm/aaaa) sempre que abrir o painel ou mudar o filtro. */
  useEffect(() => {
    if (!open) return;
    if (isCompleteDatePtBr(filterDatePtBr)) {
      const iso = ptBrToIsoDate(filterDatePtBr);
      if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) setSelectedDate(iso);
    }
  }, [open, filterDatePtBr]);

  useEffect(() => {
    setVistoriaDatePtBr(isoDateToPtBr(selectedDate));
  }, [selectedDate]);

  useEffect(() => {
    if (!open) {
      if (successCloseTimerRef.current) {
        window.clearTimeout(successCloseTimerRef.current);
        successCloseTimerRef.current = null;
      }
      setSaveSuccessOpen(false);
      setView("list");
      setRubricaOpen(false);
      setAvisoObservacaoItemLabel(null);
      setDriverConfirmOpen(false);
      setDriverConfirmExpectedMotorista("");
      setDriverConfirmViatura("");
      setDriverConfirmUseDifferent(false);
      setDriverConfirmSelectedMotorista("");
      setAdminViaturaDraft("");
      return;
    }
    ensureVistoriaCloudStateSyncStarted();
    if (isVistoriaCloudStateHydrated()) {
      const cloud = getVistoriaCloudState();
      setAssignments(cloud.assignments);
      setInspections(cloud.inspections);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const syncFromCloud = () => {
      if (!isVistoriaCloudStateHydrated()) return;
      const cloud = getVistoriaCloudState();
      setAssignments(cloud.assignments);
      setInspections(cloud.inspections);
    };
    syncFromCloud();
    const unsub = subscribeVistoriaCloudStateChange(syncFromCloud);
    return () => unsub();
  }, [open]);

  useEffect(() => {
    if (!open || !administrativeVistoriadorMotorista?.trim()) return;
    if (view === "form") return;
    const m = administrativeVistoriadorMotorista.trim();
    setView("adminViatura");
    const vtrs = resolveViaturasParaMotoristaEscalaNoDia(m, viaturasPorMotorista, substituicoesSelectedDate);
    setAdminViaturaDraft((prev) => (prev.trim() ? prev : vtrs.length === 1 ? vtrs[0] : ""));
  }, [open, administrativeVistoriadorMotorista, viaturasPorMotorista, view, substituicoesSelectedDate]);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [open]);

  /** Nem OK nem Anotações: assume OK (estado vazio ou dados antigos). */
  useEffect(() => {
    if (view !== "form" || !open) return;
    setInspectionChecklist((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const { key } of CHECKLIST_ITEMS) {
        if (next[key] === "") {
          next[key] = "OK";
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [view, open]);

  useEffect(() => {
    if (!open || view !== "form") return;
    if (inspectionFormDirtyRef.current) return;
    const motoristaRef = formMotorista.trim();
    const viaturaRef = formViatura.trim();
    if (!motoristaRef || !viaturaRef) return;
    const existing = findLatestInspectionForFormPrefill(inspections, motoristaRef, viaturaRef);
    const baseChecklist = checklistComOkPorDefeito({ ...emptyChecklist(), ...(existing?.checklist ?? {}) });
    const baseNotes = { ...emptyChecklistNotes(), ...(existing?.checklistNotes ?? {}) };
    const { checklist: nextChecklist, notes: nextNotes } = applySituacaoVtrPendingPrefillForViatura({
      inspections,
      viatura: viaturaRef,
      baseChecklist,
      baseNotes,
    });
    setLocalizacaoViatura(
      isViaturaLocalizacao(existing?.localizacaoViatura) ? existing.localizacaoViatura : "A Bordo",
    );
    setInspectionChecklist(nextChecklist);
    setInspectionChecklistNotes(nextNotes);
  }, [inspections, open, view, formMotorista, formViatura]);

  function inspectionFeitaPara(motorista: string, viatura: string): boolean {
    void motorista;
    if (demoMode) return false;
    return inspections.some(
      (i) =>
        i.inspectionDate === selectedDate &&
        i.viatura.trim() === viatura.trim(),
    );
  }

  function openDemoForm(motorista: string, viatura: string) {
    inspectionFormDirtyRef.current = false;
    const checklist = checklistComOkPorDefeito(emptyChecklist());
    checklist.eletricaLuzes = "Alterações";
    const notes = emptyChecklistNotes();
    notes.eletricaLuzes = `${MOBILE_DEMO_MARKER} Farol baixo direito intermitente (demonstração). Ao confirmar, nada será gravado.`;
    setFormMotorista(motorista.trim());
    setFormViatura(viatura.trim());
    setLocalizacaoViatura("A Bordo");
    setInspectionChecklist(checklist);
    setInspectionChecklistNotes(notes);
    adminFormSnapshotRef.current = null;
    setView("form");
  }

  function abrirFormularioAdministrativo() {
    const motorista = administrativeVistoriadorMotorista?.trim() ?? "";
    const viatura = adminViaturaDraft.trim();
    if (!motorista) {
      window.alert("Motorista em falta.");
      return;
    }
    if (!viatura) {
      window.alert("Selecione a viatura.");
      return;
    }
    if (!isValueInCatalog(viatura, viaturasCatalogo)) {
      window.alert("A viatura deve constar do catálogo (definições no sistema principal).");
      return;
    }
    openForm(motorista, viatura);
  }

  function openForm(motorista: string, viatura: string) {
    inspectionFormDirtyRef.current = false;
    const motoristaRef = motorista.trim();
    const viaturaRef = viatura.trim();
    setFormMotorista(motoristaRef);
    setFormViatura(viaturaRef);
    const existing = findLatestInspectionForFormPrefill(inspections, motoristaRef, viaturaRef);
    const baseChecklist = checklistComOkPorDefeito({ ...emptyChecklist(), ...(existing?.checklist ?? {}) });
    const baseNotes = { ...emptyChecklistNotes(), ...(existing?.checklistNotes ?? {}) };
    const { checklist: nextChecklist, notes: nextNotes } = applySituacaoVtrPendingPrefillForViatura({
      inspections,
      viatura: viaturaRef,
      baseChecklist,
      baseNotes,
    });
    if (isAdminSession) {
      adminFormSnapshotRef.current = {
        checklist: { ...nextChecklist },
        notes: { ...nextNotes },
        source: existing ?? null,
      };
    } else {
      adminFormSnapshotRef.current = null;
    }
    setLocalizacaoViatura(
      isViaturaLocalizacao(existing?.localizacaoViatura) ? existing.localizacaoViatura : "A Bordo",
    );
    setInspectionChecklist(nextChecklist);
    setInspectionChecklistNotes(nextNotes);
    setView("form");
  }

  function beginDriverConfirmForPlate(motorista: string, viatura: string) {
    if (demoMode) {
      openDemoForm(motorista, viatura);
      return;
    }
    setDriverConfirmExpectedMotorista(motorista.trim());
    setDriverConfirmViatura(viatura.trim());
    setDriverConfirmUseDifferent(false);
    setDriverConfirmSelectedMotorista("");
    setDriverConfirmOpen(true);
  }

  function closeDriverConfirmModal() {
    setDriverConfirmOpen(false);
    setDriverConfirmUseDifferent(false);
    setDriverConfirmSelectedMotorista("");
  }

  function confirmDriverAndOpenForm() {
    const motoristaPadrao = driverConfirmExpectedMotorista.trim();
    const viatura = driverConfirmViatura.trim();
    if (!motoristaPadrao || !viatura) {
      closeDriverConfirmModal();
      return;
    }
    const motoristaFinal = driverConfirmUseDifferent
      ? driverConfirmSelectedMotorista.trim()
      : motoristaPadrao;
    if (!motoristaFinal) {
      window.alert("Selecione o motorista que realizou a vistoria.");
      return;
    }
    closeDriverConfirmModal();
    openForm(motoristaFinal, viatura);
  }

  function handleSelectChecklistOk(itemKey: ChecklistKey, itemLabel: string) {
    const note = String(inspectionChecklistNotes[itemKey] ?? "").trim();
    if (note !== "") {
      setConfirmOkClearsNote({ key: itemKey, label: itemLabel });
      return;
    }
    setInspectionChecklist((prev) => ({ ...prev, [itemKey]: "OK" }));
    setInspectionChecklistNotes((prev) => ({ ...prev, [itemKey]: "" }));
    inspectionFormDirtyRef.current = true;
  }

  function confirmProceedOkClearsNote() {
    if (!confirmOkClearsNote) return;
    const k = confirmOkClearsNote.key;
    setInspectionChecklist((prev) => ({ ...prev, [k]: "OK" }));
    setInspectionChecklistNotes((prev) => ({ ...prev, [k]: "" }));
    inspectionFormDirtyRef.current = true;
    setConfirmOkClearsNote(null);
  }

  function handleLocalizacaoChange(opt: ViaturaLocalizacao) {
    inspectionFormDirtyRef.current = true;
    setLocalizacaoViatura(opt);
    if (opt === "Na Oficina" || opt === "Destacada") {
      rubricaModalIntentRef.current = "captureNaoAbordo";
      setRubricaPadKey((k) => k + 1);
      setRubricaOpen(true);
    }
  }

  function closeRubricaModalSemConfirmar() {
    if (rubricaSubmitLoading) return;
    rubricaModalIntentRef.current = null;
    setRubricaOpen(false);
    setRubricaSyncStage("idle");
  }

  function handlePedirSalvar() {
    if (!cloudHydrated) {
      window.alert("A sincronização de vistoria ainda está carregando. Aguarde alguns segundos e tente novamente.");
      return;
    }
    if (!isViaturaLocalizacao(localizacaoViatura)) {
      window.alert("Marque uma opção em «Localização da Viatura».");
      return;
    }
    const pending = CHECKLIST_ITEMS.find(({ key }) => inspectionChecklist[key] === "");
    if (pending) {
      window.alert(`Marque OK ou Anotações para «${pending.label}».`);
      return;
    }
    const semObs = primeiroLabelAnotacoesSemObservacao(inspectionChecklist, inspectionChecklistNotes);
    if (semObs) {
      setAvisoObservacaoItemLabel(semObs);
      return;
    }

    if (localizacaoViatura === "A Bordo") {
      rubricaModalIntentRef.current = "finalizeAbordo";
      setRubricaPadKey((k) => k + 1);
      setRubricaOpen(true);
      return;
    }

    rubricaModalIntentRef.current = "captureNaoAbordo";
    setRubricaPadKey((k) => k + 1);
    setRubricaOpen(true);
  }

  async function finalizeVistoria(
    rubricaDataUrl: string | undefined,
    progress?: MobileProgressReporter,
  ): Promise<void> {
    setRubricaSubmitLoading(true);
    setRubricaSyncStage("preparing");
    try {
      progress?.setProgress(10);
      if (demoMode) {
        window.alert(DEMO_FINISH_ALERT);
        rubricaModalIntentRef.current = null;
        setRubricaOpen(false);
        setRubricaSubmitPressed(false);
        setRubricaSyncStage("idle");
        rubricaPadRef.current?.clearPad();
        onOpenChange(false);
        return;
      }
      if (!isViaturaLocalizacao(localizacaoViatura)) return;
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        window.alert("Sem conexao com a internet. A vistoria mobile salva apenas no Firebase quando online.");
        return;
      }
      if (!isVistoriaCloudStateHydrated()) {
        window.alert("A sincronização de vistoria ainda está carregando. Aguarde alguns segundos e tente novamente.");
        return;
      }
      const motoristaRef = formMotorista.trim();
      const viaturaRef = formViatura.trim();
      if (!motoristaRef || !viaturaRef) return;
      let rubricaTrim = rubricaDataUrl?.trim() ? rubricaDataUrl : undefined;
      try {
        rubricaTrim = await optimizeRubricaDataUrl(rubricaTrim);
      } catch (optErr) {
        console.warn("[SOT] Falha ao otimizar rubrica antes do save:", optErr);
      }
      progress?.setProgress(30);
      const createdAt = Date.now();
      const base: Omit<
      VistoriaInspection,
      | "rubrica"
      | "vistoriaAdministrativa"
      | "rubricaAdministrativa"
      | "prefillSourceInspectionId"
      | "prefillMotorista"
      | "prefillInspectionDate"
      | "itensAlteradosAdministracao"
      | "observacaoSegmentacaoAdmin"
      > = {
        id: newInspectionId(),
        motorista: motoristaRef,
        viatura: viaturaRef,
        inspectionDate: selectedDate,
        localizacaoViatura,
        checklist: inspectionChecklist,
        checklistNotes: inspectionChecklistNotes,
        createdAt,
        origemMobile: true,
      };
      const isAdmin = isAdminSession;
      let rubricaStoredValue = rubricaTrim;
      if (rubricaTrim) {
        setRubricaSyncStage("uploadingRubrica");
        progress?.setProgress(50);
        try {
          await saveVistoriaRubricaByInspectionId({
            inspectionId: base.id,
            kind: isAdmin ? "administrativa" : "comum",
            dataUrl: rubricaTrim,
          });
          rubricaStoredValue = buildVistoriaRubricaRef(base.id, isAdmin ? "administrativa" : "comum");
          progress?.setProgress(78);
        } catch (rubricaError) {
          console.error("[SOT] Falha ao salvar rubrica da vistoria no Firebase:", rubricaError);
          window.alert("Falha ao salvar a rubrica no Firebase. Verifique a conexao e tente novamente.");
          return;
        }
      } else {
        progress?.setProgress(78);
      }

      let novo: VistoriaInspection;
      if (isAdminSession) {
      const snap = adminFormSnapshotRef.current;
      const itensAlterados: ChecklistKey[] = [];
      const observacaoSegmentacaoAdmin: Partial<Record<ChecklistKey, { plain: string; italic: string }>> = {};
      if (snap) {
        for (const { key } of CHECKLIST_ITEMS) {
          const clChanged = snap.checklist[key] !== inspectionChecklist[key];
          const ntChanged = (snap.notes[key] ?? "").trim() !== (inspectionChecklistNotes[key] ?? "").trim();
          if (clChanged || ntChanged) {
            itensAlterados.push(key);
            if (ntChanged) {
              observacaoSegmentacaoAdmin[key] = segmentarObservacaoAdmin(
                snap.notes[key] ?? "",
                inspectionChecklistNotes[key] ?? "",
              );
            }
          }
        }
      }
      const src = snap?.source ?? null;
      novo = {
        ...base,
        vistoriaAdministrativa: true,
        rubricaAdministrativa: rubricaStoredValue,
        prefillSourceInspectionId: src?.id,
        prefillMotorista: src?.motorista,
        prefillInspectionDate: src?.inspectionDate,
        itensAlteradosAdministracao: itensAlterados.length ? itensAlterados : undefined,
        observacaoSegmentacaoAdmin:
          Object.keys(observacaoSegmentacaoAdmin).length > 0 ? observacaoSegmentacaoAdmin : undefined,
      };
      } else {
        novo = { ...base, rubrica: rubricaStoredValue };
      }
      adminFormSnapshotRef.current = null;
      if (isAdminSession) {
        autoResolveCommonRedundanciesOnAdministrativeSave({
          inspections,
          viatura: viaturaRef,
          checklist: inspectionChecklist,
          notes: inspectionChecklistNotes,
        });
      } else {
        autoResolveAdministrativeRedundanciesOnCommonSave({
          inspections,
          viatura: viaturaRef,
          checklist: inspectionChecklist,
          notes: inspectionChecklistNotes,
        });
      }
      autoResolveOlderPendingRowsOnSave({
        inspections,
        viatura: viaturaRef,
        checklist: inspectionChecklist,
        origemMobile: true,
        localizacaoViatura,
      });
      try {
        setRubricaSyncStage("confirmingInspection");
        progress?.setProgress(88);
        await appendVistoriaInspection(novo);
        progress?.setProgress(100);
      } catch (error) {
        console.error("[SOT] Falha ao salvar vistoria mobile no Firebase:", error);
        if (isLikelyDocumentSizeError(error)) {
          window.alert(
            "Falha ao salvar no Firebase: o registo da vistoria excedeu o tamanho permitido. A rubrica foi guardada separadamente, mas a vistoria nao entrou na lista principal. Tente novamente.",
          );
        } else {
          window.alert("Falha ao salvar no Firebase. Verifique a conexao e tente novamente.");
        }
        return;
      }

      rubricaModalIntentRef.current = null;
      setRubricaOpen(false);
      setRubricaSubmitPressed(false);
      setRubricaSyncStage("idle");
      rubricaPadRef.current?.clearPad();
      setSaveSuccessOpen(true);
      if (successCloseTimerRef.current) window.clearTimeout(successCloseTimerRef.current);
      successCloseTimerRef.current = window.setTimeout(() => {
        successCloseTimerRef.current = null;
        setSaveSuccessOpen(false);
        onOpenChange(false);
      }, 2000);
    } finally {
      setRubricaSubmitLoading(false);
      if (rubricaOpen) setRubricaSyncStage("idle");
    }
  }

  function commitRubricaESalvar() {
    if (rubricaSubmitLoading) return;
    setRubricaSubmitPressed(true);
    window.setTimeout(() => setRubricaSubmitPressed(false), 180);
    const intent = rubricaModalIntentRef.current;
    const drawn = rubricaPadRef.current?.getDataUrl() ?? "";

    if (!isViaturaLocalizacao(localizacaoViatura)) {
      rubricaModalIntentRef.current = null;
      return;
    }

    const pend = CHECKLIST_ITEMS.find(({ key }) => inspectionChecklist[key] === "");
    if (pend) {
      if (intent === "finalizeAbordo" || localizacaoViatura === "A Bordo") {
        window.alert(`Marque OK ou Anotações para «${pend.label}».`);
      } else {
        window.alert(
          `Preencha o checklist no formulário e marque OK ou Anotações em «${pend.label}» antes de confirmar.`,
        );
      }
      return;
    }
    const semObs = primeiroLabelAnotacoesSemObservacao(inspectionChecklist, inspectionChecklistNotes);
    if (semObs) {
      setAvisoObservacaoItemLabel(semObs);
      return;
    }

    rubricaModalIntentRef.current = null;
    void runWithTrackedProgress(
      async (progress) => {
        await finalizeVistoria(drawn || undefined, progress);
      },
      { label: "Sincronizando rubrica com o Firebase...", minDurationMs: 250 },
    );
  }

  if (!open) return null;

  const modalStackObscuresMain =
    rubricaOpen ||
    Boolean(avisoObservacaoItemLabel) ||
    Boolean(confirmOkClearsNote) ||
    driverConfirmOpen ||
    saveSuccessOpen;

  return (
    <>
      <div
        className={cn(
          "fixed inset-0 z-[500] flex justify-center bg-black/50 px-3 backdrop-blur-[2px] min-[480px]:px-4",
          modalStackObscuresMain ? "pointer-events-none" : "pointer-events-auto",
        )}
        role="dialog"
        aria-modal="true"
        aria-label={isAdminSession ? "Vistoria administrativa" : "Vistoria"}
        style={{
          paddingTop: "max(0.5rem, env(safe-area-inset-top, 0px))",
          paddingBottom: "max(0.5rem, env(safe-area-inset-bottom, 0px))",
        }}
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) onOpenChange(false);
        }}
      >
        <div
          className="pointer-events-auto flex h-full min-h-0 w-full max-w-lg min-w-0 flex-col overflow-hidden rounded-2xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] text-[hsl(var(--foreground))] shadow-2xl"
          onMouseDown={(e) => e.stopPropagation()}
        >
          <header className="flex shrink-0 items-center justify-between gap-2 border-b border-[hsl(var(--border))] px-3 pb-2 pt-1 min-[480px]:px-4">
          <div className="min-w-0 flex-1">
            <p className="text-[0.65rem] font-semibold uppercase tracking-wider text-[hsl(var(--muted-foreground))]">
              {isAdminSession ? "Vistoria administrativa" : "Vistoria"}
            </p>
            <h2 className="truncate text-lg font-bold">
              {view === "list"
                ? "Calendário e viaturas"
                : view === "adminViatura"
                  ? "Viatura da vistoria"
                  : "Preencher vistoria"}
            </h2>
          </div>
          <button
            type="button"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-[hsl(var(--primary))] bg-[hsl(var(--primary))] text-[hsl(var(--primary-foreground))] shadow-sm active:scale-[0.98]"
            aria-label="Fechar vistoria"
            onClick={() => onOpenChange(false)}
          >
            <X className="h-5 w-5" />
          </button>
          </header>
          {!cloudHydrated ? (
            <div className="mx-3 mt-3 rounded-xl border border-amber-500/70 bg-amber-100/85 px-3 py-2 text-xs font-medium text-amber-900 min-[480px]:mx-4">
              Sincronizando dados de vistoria... aguarde para salvar com seguranca.
            </div>
          ) : null}

          {view === "list" ? (
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-4 pt-3 min-[480px]:px-4">
            {!calendarReady ? (
              <div className="mb-4 rounded-2xl border border-[hsl(var(--primary))]/35 bg-[hsl(var(--primary))]/8 p-3">
                <div className="flex items-center gap-3">
                  <div
                    className="h-5 w-5 animate-spin rounded-full border-2 border-[hsl(var(--primary))]/25 border-t-[hsl(var(--primary))]"
                    aria-hidden
                  />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[hsl(var(--foreground))]">
                      Carregando calendario da vistoria...
                    </p>
                    <p className="text-xs text-[hsl(var(--muted-foreground))]">
                      Aguarde a sincronizacao para iniciar com seguranca.
                    </p>
                  </div>
                </div>
                <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-[hsl(var(--primary))]/15">
                  <div className="h-full w-1/3 animate-pulse rounded-full bg-[hsl(var(--primary))]/55" />
                </div>
              </div>
            ) : null}
            <p className="mb-2 text-sm text-[hsl(var(--muted-foreground))]">Data da vistoria</p>
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <button
                type="button"
                aria-label="Dia anterior"
                disabled={!calendarReady}
                className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-[hsl(var(--primary))] bg-[hsl(var(--primary))] text-[hsl(var(--primary-foreground))] shadow-sm active:scale-[0.97]"
                onClick={() => setSelectedDate((d) => addDaysToIso(d, -1))}
              >
                <ChevronLeft className="h-5 w-5" />
              </button>
              <input
                type="text"
                inputMode="numeric"
                disabled={!calendarReady}
                value={vistoriaDatePtBr}
                onChange={(e) => {
                  const v = normalizeDatePtBr(e.target.value);
                  setVistoriaDatePtBr(v);
                  if (isCompleteDatePtBr(v)) {
                    const iso = ptBrToIsoDate(v);
                    if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) setSelectedDate(iso);
                  }
                }}
                placeholder="dd/mm/aaaa"
                autoComplete="off"
                aria-label="Data da vistoria"
                className="min-h-12 min-w-0 flex-1 rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] px-2 text-center text-base font-semibold tabular-nums outline-none focus:ring-2 focus:ring-[hsl(var(--ring))]/50"
              />
              <button
                type="button"
                aria-label="Dia seguinte"
                disabled={!calendarReady}
                className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-[hsl(var(--primary))] bg-[hsl(var(--primary))] text-[hsl(var(--primary-foreground))] shadow-sm active:scale-[0.97]"
                onClick={() => setSelectedDate((d) => addDaysToIso(d, 1))}
              >
                <ChevronRight className="h-5 w-5" />
              </button>
              <label className="relative flex h-12 w-12 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-[hsl(var(--primary))] bg-[hsl(var(--primary))] text-[hsl(var(--primary-foreground))] shadow-sm">
                <Calendar className="h-5 w-5" aria-hidden />
                <input
                  type="date"
                  disabled={!calendarReady}
                  className="absolute inset-0 cursor-pointer opacity-0"
                  value={selectedDate}
                  onChange={(e) => setSelectedDate(e.target.value || selectedDate)}
                />
              </label>
            </div>

            {demoMode ? (
              <>
                <p className="mb-3 text-sm text-[hsl(var(--muted-foreground))]">
                  Demonstração: dois motoristas com placas vermelhas (pendentes). Toque na placa do{" "}
                  <strong>Thiago Lopes</strong> para treinar a vistoria — nada será gravado.
                </p>
                <ul className="space-y-3" role="list">
                  {demoListaMotoristas.map((row) => (
                    <li
                      key={row.motorista}
                      className="rounded-2xl border border-[hsl(var(--border))] bg-[hsl(var(--card))]/80 p-3 shadow-sm"
                    >
                      <p className="mb-2 text-sm font-semibold text-[hsl(var(--foreground))]">
                        {row.motorista}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {row.viaturas.map((viatura) => (
                          <button
                            key={`${row.motorista}-${viatura}`}
                            type="button"
                            className="min-h-11 rounded-xl border border-red-600/90 bg-red-500 px-3 py-2 text-sm font-semibold text-white active:scale-[0.98]"
                            onClick={() => beginDriverConfirmForPlate(row.motorista, viatura)}
                          >
                            {viatura}
                          </button>
                        ))}
                      </div>
                    </li>
                  ))}
                </ul>
              </>
            ) : bundleLoading ? (
              <p className="text-sm text-[hsl(var(--muted-foreground))]">A carregar escala de serviço…</p>
            ) : !bundle ? (
              <p className="text-sm text-[hsl(var(--muted-foreground))]">
                Não foi possível carregar o Detalhe de Serviço. Abra o sistema principal uma vez para sincronizar.
              </p>
            ) : motoristasComSRelevantes.length === 0 ? (
              <p className="text-sm text-[hsl(var(--muted-foreground))]">
                Nenhum motorista com <strong>S</strong> nesta data e com viatura em Responsabilidade de Vistoria.
              </p>
            ) : (
              <ul className="space-y-3" role="list">
                {motoristasComSRelevantes.map((motorista) => {
                  const vtrs = resolveViaturasParaMotoristaEscalaNoDia(
                    motorista,
                    viaturasPorMotorista,
                    substituicoesSelectedDate,
                  );
                  return (
                    <li
                      key={motorista}
                      className="rounded-2xl border border-[hsl(var(--border))] bg-[hsl(var(--card))]/80 p-3 shadow-sm"
                    >
                      <p className="mb-2 text-sm font-semibold text-[hsl(var(--foreground))]">{motorista}</p>
                      <div className="flex flex-wrap gap-2">
                        {vtrs.map((viatura) => {
                          const ok = inspectionFeitaPara(motorista, viatura);
                          return (
                            <button
                              key={`${motorista}-${viatura}`}
                              type="button"
                              className={
                                ok
                                  ? "min-h-11 rounded-xl border border-emerald-600/90 bg-emerald-500 px-3 py-2 text-sm font-semibold text-white active:scale-[0.98]"
                                  : "min-h-11 rounded-xl border border-red-600/90 bg-red-500 px-3 py-2 text-sm font-semibold text-white active:scale-[0.98]"
                              }
                              onClick={() => beginDriverConfirmForPlate(motorista, viatura)}
                            >
                              {viatura}
                            </button>
                          );
                        })}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}

            {demoMode ? null : (
            <p className="mt-4 text-xs text-[hsl(var(--muted-foreground))]">
              Viaturas em verde já têm vistoria guardada para {formatIsoDatePtBr(selectedDate)}. Toque para abrir o
              formulário.
            </p>
            )}
          </div>
          ) : view === "adminViatura" ? (
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-4 pt-3 min-[480px]:px-4">
            <p className="mb-3 text-sm leading-snug text-[hsl(var(--muted-foreground))]">
              Vistoria avulsa: não exige <strong>S</strong> no Detalhe de Serviço. Escolha a viatura e abra o
              formulário para o vistoriador indicado.
            </p>
            <div className="mb-4 rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--muted))]/12 px-3 py-2.5">
              <p className="text-sm font-semibold text-[hsl(var(--foreground))]">
                Vistoriador: {administrativeVistoriadorMotorista?.trim() ?? "—"}
              </p>
              <p className="mt-1 text-xs text-[hsl(var(--muted-foreground))]">
                Data da vistoria: {formatIsoDatePtBr(selectedDate)} (alinhada ao filtro das Saídas).
              </p>
            </div>
            <label className="mb-1 block text-sm font-medium text-[hsl(var(--foreground))]">Viatura</label>
            <select
              className="mb-3 min-h-12 w-full rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 text-base text-[hsl(var(--foreground))] outline-none focus:ring-2 focus:ring-[hsl(var(--ring))]/40"
              value={adminViaturaDraft}
              onChange={(e) => setAdminViaturaDraft(e.target.value)}
              aria-label="Viatura da vistoria administrativa"
            >
              <option value="">— Selecionar viatura —</option>
              {viaturasCatalogo.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
            {viaturasSugeridasAdmin.length > 0 ? (
              <p className="mb-4 text-xs leading-snug text-[hsl(var(--muted-foreground))]">
                Viaturas associadas em Responsabilidade de Vistoria (computador):{" "}
                <span className="font-medium text-[hsl(var(--foreground))]">{viaturasSugeridasAdmin.join(", ")}</span>
              </p>
            ) : (
              <p className="mb-4 text-xs text-[hsl(var(--muted-foreground))]">
                Nenhuma viatura vinculada a este nome nas atribuições — escolha no catálogo acima.
              </p>
            )}
            <Button
              type="button"
              className="min-h-12 w-full rounded-xl text-base font-semibold"
              onClick={abrirFormularioAdministrativo}
            >
              Abrir formulário
            </Button>
          </div>
          ) : (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-3 pt-2 min-[480px]:px-4">
            <button
              type="button"
              className="mb-3 text-sm font-medium text-[hsl(var(--primary))] underline-offset-2 active:underline"
              onClick={() => setView(isAdminSession ? "adminViatura" : "list")}
            >
              {isAdminSession ? "← Voltar" : "← Voltar à lista"}
            </button>
            <div className="mb-4 rounded-2xl border border-[hsl(var(--border))] bg-[hsl(var(--muted))]/15 p-3 text-sm">
              <p>
                <span className="font-semibold">Data:</span> {formatIsoDatePtBr(selectedDate)}
              </p>
              <p>
                <span className="font-semibold">Motorista:</span> {formMotorista}
              </p>
              <p>
                <span className="font-semibold">Viatura:</span> {formViatura}
              </p>
            </div>

            <div className="mb-4 space-y-2 rounded-2xl border border-[hsl(var(--border))] p-3">
              <p className="text-sm font-medium">Localização da Viatura</p>
              <div className="flex flex-wrap gap-4">
                {VIATURA_LOCALIZACAO_OPCOES.map((opt) => (
                  <label key={opt} className="flex min-h-11 items-center gap-2 text-sm">
                    <input
                      type="radio"
                      name="mobile-vistoria-localizacao"
                      checked={localizacaoViatura === opt}
                      onChange={() => handleLocalizacaoChange(opt)}
                      className="h-5 w-5 accent-[hsl(var(--primary))]"
                    />
                    {opt}
                  </label>
                ))}
              </div>
            </div>

            <p className="mb-2 text-sm font-medium">Checklist</p>
            <div className="space-y-3 pb-2">
              {CHECKLIST_ITEMS.map((item) => (
                <div
                  key={item.key}
                  className="rounded-2xl border border-[hsl(var(--border))] bg-[hsl(var(--card))]/60 p-3"
                >
                  <p className="mb-2 text-sm font-medium">{item.label}</p>
                  <div
                    className="mb-2 flex flex-wrap gap-4"
                    role="radiogroup"
                    aria-label={`${item.label}: OK ou Anotações`}
                  >
                    <label className="flex min-h-10 items-center gap-2 text-sm">
                      <input
                        type="radio"
                        name={`mobile-vistoria-${item.key}`}
                        checked={inspectionChecklist[item.key] === "OK"}
                        onChange={() => handleSelectChecklistOk(item.key, item.label)}
                        className="h-5 w-5 accent-[hsl(var(--primary))]"
                      />
                      OK
                    </label>
                    <label className="flex min-h-10 items-center gap-2 text-sm">
                      <input
                        type="radio"
                        name={`mobile-vistoria-${item.key}`}
                        checked={inspectionChecklist[item.key] === "Alterações"}
                        onChange={() => {
                          inspectionFormDirtyRef.current = true;
                          setInspectionChecklist((prev) => ({
                            ...prev,
                            [item.key]: "Alterações",
                          }));
                        }}
                        className="h-5 w-5 accent-[hsl(var(--primary))]"
                      />
                      Anotações
                    </label>
                  </div>
                  <label className="block text-xs text-[hsl(var(--muted-foreground))]">Observações do item</label>
                  <input
                    type="text"
                    enterKeyHint="next"
                    autoComplete="off"
                    value={inspectionChecklistNotes[item.key]}
                    onChange={(e) => {
                      inspectionFormDirtyRef.current = true;
                      setInspectionChecklistNotes((prev) => ({
                        ...prev,
                        [item.key]: e.target.value,
                      }));
                    }}
                    disabled={inspectionChecklist[item.key] === "OK"}
                    placeholder="Opcional"
                    className="mt-1 min-h-11 w-full rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 text-base text-[hsl(var(--foreground))] outline-none focus:ring-2 focus:ring-[hsl(var(--ring))]/40 disabled:cursor-not-allowed disabled:opacity-60"
                  />
                </div>
              ))}
            </div>
            </div>

            <div
              className="flex shrink-0 gap-2 border-t border-[hsl(var(--border))] bg-[hsl(var(--background))]/95 px-3 py-3 backdrop-blur-md min-[480px]:px-4"
              style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom, 0px))" }}
            >
              <Button
                type="button"
                className={`min-h-12 flex-1 rounded-xl text-base font-semibold ${
                  isAdminSession
                    ? "border border-red-600/90 bg-red-500 text-white"
                    : "border border-[hsl(var(--primary))] bg-[hsl(var(--primary))] text-[hsl(var(--primary-foreground))]"
                }`}
                onClick={() => setView(isAdminSession ? "adminViatura" : "list")}
              >
                Cancelar
              </Button>
              <Button
                type="button"
                className={`min-h-12 flex-1 rounded-xl text-base font-semibold ${
                  isAdminSession
                    ? "border border-emerald-600/90 bg-emerald-500 text-white"
                    : ""
                } ${!cloudHydrated ? "cursor-not-allowed opacity-60" : ""}`}
                onClick={handlePedirSalvar}
                disabled={!cloudHydrated}
              >
                Salvar vistoria
              </Button>
            </div>
          </div>
          )}
        </div>
      </div>

      {rubricaOpen ? (
        <div
          className={`${MOBILE_MODAL_OVERLAY_CLASS} z-[550]`}
          role="dialog"
          aria-modal="true"
          aria-labelledby={rubricaTitleId}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) closeRubricaModalSemConfirmar();
          }}
          onTouchEnd={(e) => {
            if (e.target === e.currentTarget) closeRubricaModalSemConfirmar();
          }}
        >
          <div
            className="max-h-[min(90dvh,720px)] w-full max-w-lg overflow-y-auto rounded-2xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-4 shadow-2xl"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <h2 id={rubricaTitleId} className="mb-2 text-lg font-semibold text-[hsl(var(--foreground))]">
              Rubrica
            </h2>
            <div className="flex h-[min(40vh,280px)] w-full min-h-[200px] touch-none flex-col">
              <RubricaSignaturePad
                ref={rubricaPadRef}
                key={rubricaPadKey}
                motoristaLabel={formMotorista.trim()}
                className="h-full min-h-0 w-full"
              />
            </div>
            <div className="mt-4 flex flex-col items-center gap-2">
              <div className="flex w-full max-w-sm justify-center gap-2">
                <Button
                  type="button"
                  className="min-h-11 w-[48%] rounded-xl border border-[hsl(var(--primary))] bg-[hsl(var(--primary))] font-semibold text-[hsl(var(--primary-foreground))]"
                  onClick={() => rubricaPadRef.current?.clearPad()}
                  disabled={rubricaSubmitLoading}
                >
                  Limpar
                </Button>
                <Button
                  type="button"
                  className="min-h-11 w-[48%] rounded-xl border border-[hsl(var(--primary))] bg-[hsl(var(--primary))] font-semibold text-[hsl(var(--primary-foreground))]"
                  onClick={closeRubricaModalSemConfirmar}
                  disabled={rubricaSubmitLoading}
                >
                  Voltar ao formulário
                </Button>
              </div>
              <Button
                type="button"
                className={`min-h-11 w-full rounded-xl border border-emerald-600/90 bg-emerald-500 font-semibold text-white transition-all ${
                  rubricaSubmitPressed ? "scale-[0.98] brightness-110" : "scale-100"
                } ${rubricaSubmitLoading ? "cursor-wait opacity-90" : ""}`}
                onClick={commitRubricaESalvar}
                disabled={rubricaSubmitLoading}
              >
                {rubricaSubmitLoading ? (
                  <span className="inline-flex items-center gap-2">
                    <span
                      className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white"
                      aria-hidden
                    />
                    {rubricaSyncStage === "preparing"
                      ? "Preparando..."
                      : rubricaSyncStage === "uploadingRubrica"
                        ? "Enviando rubrica..."
                        : "Confirmando vistoria..."}
                  </span>
                ) : (
                  "Confirmar e guardar"
                )}
              </Button>
              {rubricaSubmitLoading ? (
                <div className="w-full rounded-lg border border-emerald-300/70 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800">
                  {rubricaSyncStage === "preparing"
                    ? "Etapa 1/3 - Preparando dados para envio."
                    : rubricaSyncStage === "uploadingRubrica"
                      ? "Etapa 2/3 - Enviando rubrica para o Firebase."
                      : "Etapa 3/3 - Confirmando registro da vistoria no Firebase."}
                </div>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      {avisoObservacaoItemLabel ? (
        <div
          className={`${MOBILE_MODAL_OVERLAY_CLASS} z-[560]`}
          role="dialog"
          aria-modal="true"
          aria-labelledby={avisoObservacaoTitleId}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setAvisoObservacaoItemLabel(null);
          }}
          onTouchEnd={(e) => {
            if (e.target === e.currentTarget) setAvisoObservacaoItemLabel(null);
          }}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-4 shadow-2xl"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <h2 id={avisoObservacaoTitleId} className="mb-2 text-lg font-semibold text-[hsl(var(--foreground))]">
              Observações em falta
            </h2>
            <p className="mb-4 text-sm text-[hsl(var(--muted-foreground))]">
              O item «{avisoObservacaoItemLabel}» está em <strong>Anotações</strong>. Preencha o campo{" "}
              <strong>Observações do item</strong> com o detalhe necessário antes de continuar.
            </p>
            <Button
              type="button"
              className="min-h-11 w-full rounded-xl border border-[hsl(var(--primary))] bg-[hsl(var(--primary))] font-semibold text-[hsl(var(--primary-foreground))]"
              onClick={() => setAvisoObservacaoItemLabel(null)}
            >
              Entendi
            </Button>
          </div>
        </div>
      ) : null}
      {confirmOkClearsNote ? (
        <div
          className={`${MOBILE_MODAL_OVERLAY_CLASS} z-[565]`}
          role="dialog"
          aria-modal="true"
          aria-labelledby={confirmOkClearsNoteTitleId}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setConfirmOkClearsNote(null);
          }}
          onTouchEnd={(e) => {
            if (e.target === e.currentTarget) setConfirmOkClearsNote(null);
          }}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-4 shadow-2xl"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <h2 id={confirmOkClearsNoteTitleId} className="mb-2 text-lg font-semibold text-[hsl(var(--foreground))]">
              Aviso
            </h2>
            <p className="mb-4 text-sm text-[hsl(var(--muted-foreground))]">
              Ao marcar <strong>OK</strong> no item «{confirmOkClearsNote.label}», o conteúdo que introduziu em{" "}
              <strong>Observações do item</strong> será apagado. Deseja continuar?
            </p>
            <div className="flex flex-col gap-2">
              <button
                type="button"
                className="min-h-11 w-full rounded-xl border-2 border-emerald-700 bg-emerald-500 px-4 text-base font-semibold text-white shadow-sm active:bg-emerald-700"
                style={{ WebkitTapHighlightColor: "transparent" }}
                onClick={() => setConfirmOkClearsNote(null)}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="min-h-11 w-full rounded-xl border-2 border-red-700 bg-red-500 px-4 text-base font-semibold text-white shadow-sm active:bg-red-700"
                style={{ WebkitTapHighlightColor: "transparent" }}
                onClick={confirmProceedOkClearsNote}
              >
                Continuar e apagar
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {saveSuccessOpen ? (
        <div
          className={`${MOBILE_MODAL_OVERLAY_CLASS} z-[570]`}
          role="dialog"
          aria-modal="true"
          onMouseDown={(e) => e.stopPropagation()}
          onTouchEnd={(e) => e.stopPropagation()}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-[hsl(var(--primary))] bg-[hsl(var(--card))] p-4 shadow-2xl"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <h2 className="mb-2 text-lg font-semibold text-[hsl(var(--foreground))]">
              Vistoria salva com sucesso
            </h2>
            <p className="text-sm text-[hsl(var(--muted-foreground))]">
              A vistoria foi registrada e já está disponível na tabela <strong>Situação das VTR</strong>.
            </p>
          </div>
        </div>
      ) : null}
      {driverConfirmOpen ? (
        <div
          className={`${MOBILE_MODAL_OVERLAY_CLASS} z-[555]`}
          role="dialog"
          aria-modal="true"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) closeDriverConfirmModal();
          }}
          onTouchEnd={(e) => {
            if (e.target === e.currentTarget) closeDriverConfirmModal();
          }}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-4 shadow-2xl"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <h2 className="mb-2 text-lg font-semibold text-[hsl(var(--foreground))]">Confirmar motorista</h2>
            <p className="mb-3 text-sm text-[hsl(var(--muted-foreground))]">
              A viatura <strong>{driverConfirmViatura}</strong> esta vinculada a{" "}
              <strong>{driverConfirmExpectedMotorista}</strong>. O motorista da vistoria e o mesmo?
            </p>
            <div className="space-y-2 rounded-xl border border-[hsl(var(--border))] p-3">
              <label className="flex min-h-10 items-center gap-2 text-sm">
                <input
                  type="radio"
                  name="mobile-vistoria-driver-confirm"
                  checked={!driverConfirmUseDifferent}
                  onChange={() => setDriverConfirmUseDifferent(false)}
                  className="h-5 w-5 accent-[hsl(var(--primary))]"
                />
                Sim, manter {driverConfirmExpectedMotorista}
              </label>
              <label className="flex min-h-10 items-center gap-2 text-sm">
                <input
                  type="radio"
                  name="mobile-vistoria-driver-confirm"
                  checked={driverConfirmUseDifferent}
                  onChange={() => setDriverConfirmUseDifferent(true)}
                  className="h-5 w-5 accent-[hsl(var(--primary))]"
                />
                Nao, trocar motorista
              </label>
              {driverConfirmUseDifferent ? (
                <select
                  className="mt-2 min-h-11 w-full rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 text-sm text-[hsl(var(--foreground))] outline-none focus:ring-2 focus:ring-[hsl(var(--ring))]/40"
                  value={driverConfirmSelectedMotorista}
                  onChange={(e) => setDriverConfirmSelectedMotorista(e.target.value)}
                  aria-label="Selecionar motorista da vistoria"
                >
                  <option value="">— Selecionar motorista —</option>
                  {motoristasCatalogo.map((nome) => (
                    <option key={nome} value={nome}>
                      {nome}
                    </option>
                  ))}
                </select>
              ) : null}
            </div>
            <div className="mt-4 flex gap-2">
              <Button
                type="button"
                className="min-h-11 flex-1 rounded-xl border border-red-600/90 bg-red-500 font-semibold text-white"
                onClick={closeDriverConfirmModal}
              >
                Cancelar
              </Button>
              <Button
                type="button"
                className="min-h-11 flex-1 rounded-xl border border-emerald-600/90 bg-emerald-500 font-semibold text-white"
                onClick={confirmDriverAndOpenForm}
              >
                Confirmar
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
