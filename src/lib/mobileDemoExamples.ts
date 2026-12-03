import { addDaysPtBr, getCurrentDatePtBr, ptBrToIsoDate } from "./dateFormat";
import { PASSAGEM_SERVICO_SEM_OCORRENCIA_TEXTO } from "./passagemServico";
import {
  ensureVistoriaCloudStateSyncStarted,
  isVistoriaCloudStateHydrated,
  updateVistoriaCloudState,
} from "./vistoriaCloudState";
import {
  appendVistoriaInspection,
  appendVistoriaInspectionFromOcorrenciaVtr,
  checklistComOkPorDefeito,
  emptyChecklist,
  emptyChecklistNotes,
  newVistoriaInspectionId,
  type ChecklistKey,
} from "./vistoriaInspectionShared";

export type MobileDemoExampleKind =
  | "passagem"
  | "recebimento"
  | "ocorrencia_vtr"
  | "vistoria";

export const MOBILE_DEMO_EXAMPLE_OPTIONS: { value: MobileDemoExampleKind; label: string }[] = [
  { value: "passagem", label: "Passagem de serviço" },
  { value: "recebimento", label: "Recebimento de serviço" },
  { value: "ocorrencia_vtr", label: "Ocorrência com viatura" },
  { value: "vistoria", label: "Vistoria" },
];

/** Marcador nos textos de exemplo (identifica limpeza). */
export const MOBILE_DEMO_MARKER = "«SOT DEMO»";

const DEMO_SESSION_KEY = "sot_mobile_demo_session_v1";
export const MOBILE_DEMO_MODE_EVENT = "sot-mobile-demo-mode";

export type MobileDemoSession = {
  active: boolean;
  kind: MobileDemoExampleKind | null;
  unlinkedIds: string[];
  vistoriaIds: string[];
  recebimentoRemovals: { passagemId: string; motorista: string }[];
};

function emptySession(): MobileDemoSession {
  return {
    active: false,
    kind: null,
    unlinkedIds: [],
    vistoriaIds: [],
    recebimentoRemovals: [],
  };
}

export function loadMobileDemoSession(): MobileDemoSession {
  if (typeof localStorage === "undefined") return emptySession();
  try {
    const raw = localStorage.getItem(DEMO_SESSION_KEY);
    if (!raw) return emptySession();
    const parsed = JSON.parse(raw) as Partial<MobileDemoSession>;
    return {
      active: parsed.active === true,
      kind: (parsed.kind as MobileDemoExampleKind | null) ?? null,
      unlinkedIds: Array.isArray(parsed.unlinkedIds)
        ? parsed.unlinkedIds.map(String).filter(Boolean)
        : [],
      vistoriaIds: Array.isArray(parsed.vistoriaIds)
        ? parsed.vistoriaIds.map(String).filter(Boolean)
        : [],
      recebimentoRemovals: Array.isArray(parsed.recebimentoRemovals)
        ? parsed.recebimentoRemovals
            .map((r) => ({
              passagemId: String((r as { passagemId?: string }).passagemId ?? "").trim(),
              motorista: String((r as { motorista?: string }).motorista ?? "").trim(),
            }))
            .filter((r) => r.passagemId && r.motorista)
        : [],
    };
  } catch {
    return emptySession();
  }
}

export function saveMobileDemoSession(session: MobileDemoSession): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(DEMO_SESSION_KEY, JSON.stringify(session));
    window.dispatchEvent(new CustomEvent(MOBILE_DEMO_MODE_EVENT, { detail: session }));
  } catch {
    /* ignore */
  }
}

export function isMobileDemoModeActive(): boolean {
  return loadMobileDemoSession().active;
}

/** Rubrica PNG mínima gerada no browser (demo). */
export function makeDemoRubricaDataUrl(seed = 1): string {
  if (typeof document === "undefined") {
    return "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  }
  const canvas = document.createElement("canvas");
  canvas.width = 320;
  canvas.height = 120;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  }
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, 320, 120);
  ctx.strokeStyle = "#1a1a28";
  ctx.lineWidth = 2.4;
  ctx.lineCap = "round";
  ctx.beginPath();
  const amp = 10 + (seed % 5) * 2;
  const phase = seed * 0.7;
  for (let t = 0; t <= 1; t += 0.01) {
    const x = 30 + t * 250;
    const y = 58 + Math.sin(t * Math.PI * 2.2 + phase) * amp;
    if (t === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(40, 88);
  ctx.quadraticCurveTo(160, 98, 270, 86);
  ctx.stroke();
  return canvas.toDataURL("image/png");
}

function pickPlaca(placas: readonly string[]): string {
  const first = placas.map((p) => p.trim()).find(Boolean);
  return first || "EXM-0D01";
}

export type MobileDemoSeedDeps = {
  motorista: string;
  placas: readonly string[];
  /** dd/mm/aaaa — dia «Para» (hoje / filtro). */
  dataParaPtBr?: string;
  addUnlinkedOccurrence: (args: {
    dataSaida: string;
    tipo: "Ambulância" | "Administrativa";
    texto: string;
    rubrica?: string;
    motorista?: string;
    placa?: string;
    checklistKey?: string;
    vistoriaInspectionId?: string;
  }) => string | undefined;
  addRecebimentoRubricaAPassagem: (args: {
    passagemId: string;
    motorista: string;
    rubrica: string;
    observacao?: string;
  }) => void;
  findPassagensDoDia: (dataDePtBr: string) => { id: string }[];
  removeUnlinkedOccurrencesByIds: (ids: readonly string[]) => void;
  removeRecebimentoRubricaDaPassagem: (args: { passagemId: string; motorista: string }) => void;
  pushAviso?: (args: {
    description: string;
    placa?: string;
    source: "ocorrencia_vtr" | "passagem_com_ocorrencia" | "passagem_observacao_recebimento";
    sourceId?: string;
  }) => void;
};

function resolveDates(dataParaPtBr?: string): { de: string; para: string } {
  const para = (dataParaPtBr ?? "").trim() || getCurrentDatePtBr();
  const de = addDaysPtBr(para, -1);
  return { de, para };
}

type SeedResult = {
  message: string;
  unlinkedIds: string[];
  vistoriaIds: string[];
  recebimentoRemovals: { passagemId: string; motorista: string }[];
  createdPassagemIds: string[];
};

function createPassagemDemo(deps: MobileDemoSeedDeps): { id: string; de: string; para: string } {
  const motorista = deps.motorista.trim() || "2°SG Thiago Lopes";
  const { de, para } = resolveDates(deps.dataParaPtBr);
  const rubrica = makeDemoRubricaDataUrl(1);
  const texto =
    `[Passagem de serviço — Sem ocorrência — ${de} → ${para}]\n` +
    `${PASSAGEM_SERVICO_SEM_OCORRENCIA_TEXTO}\n\n` +
    `${MOBILE_DEMO_MARKER} Dados fictícios para demonstração.`;
  const id = deps.addUnlinkedOccurrence({
    dataSaida: de,
    tipo: "Ambulância",
    texto,
    rubrica,
    motorista,
  });
  if (!id) throw new Error("Não foi possível gravar a passagem de exemplo.");
  return { id, de, para };
}

async function seedPassagem(deps: MobileDemoSeedDeps): Promise<SeedResult> {
  const { id, de, para } = createPassagemDemo(deps);
  return {
    message: `Passagem de serviço de exemplo criada (${de} → ${para}).`,
    unlinkedIds: [id],
    vistoriaIds: [],
    recebimentoRemovals: [],
    createdPassagemIds: [id],
  };
}

async function seedRecebimento(deps: MobileDemoSeedDeps): Promise<SeedResult> {
  const motoristaRecebe = "MN Prado";
  const { de, para } = resolveDates(deps.dataParaPtBr);
  const existentes = deps.findPassagensDoDia(de);
  const createdPassagemIds: string[] = [];
  let passagemIds: string[];
  if (existentes.length > 0) {
    passagemIds = existentes.map((p) => p.id);
  } else {
    const created = createPassagemDemo(deps);
    passagemIds = [created.id];
    createdPassagemIds.push(created.id);
  }
  const rubrica = makeDemoRubricaDataUrl(2);
  const observacao = `${MOBILE_DEMO_MARKER} Ao receber o serviço, o telemóvel estava com 80% de carga e as VTRs sem anormalidades aparentes.`;
  for (const passagemId of passagemIds) {
    deps.addRecebimentoRubricaAPassagem({
      passagemId,
      motorista: motoristaRecebe,
      rubrica,
      observacao,
    });
  }
  deps.pushAviso?.({
    description: observacao,
    source: "passagem_observacao_recebimento",
    sourceId: passagemIds[0],
  });
  return {
    message: `Recebimento de exemplo confirmado por ${motoristaRecebe} (passagem ${de} → ${para}).`,
    unlinkedIds: [...createdPassagemIds],
    vistoriaIds: [],
    recebimentoRemovals: passagemIds.map((passagemId) => ({
      passagemId,
      motorista: motoristaRecebe,
    })),
    createdPassagemIds,
  };
}

async function seedOcorrenciaVtr(deps: MobileDemoSeedDeps): Promise<SeedResult> {
  const motorista = deps.motorista.trim() || "2°SG Thiago Lopes";
  const placa = pickPlaca(deps.placas);
  const { para } = resolveDates(deps.dataParaPtBr);
  const iso = ptBrToIsoDate(para);
  if (!iso) throw new Error("Data inválida para a ocorrência de exemplo.");

  ensureVistoriaCloudStateSyncStarted();
  if (!isVistoriaCloudStateHydrated()) {
    throw new Error("A sincronização de vistoria ainda está a carregar. Aguarde e tente novamente.");
  }

  const checklistKey: ChecklistKey = "lanternagemGeral";
  const observacao = `${MOBILE_DEMO_MARKER} Amolgadela ligeira no para-choques dianteiro esquerdo após manobra no estacionamento.`;
  const rubrica = makeDemoRubricaDataUrl(3);
  const vistoriaInspectionId = await appendVistoriaInspectionFromOcorrenciaVtr({
    motorista,
    viatura: placa,
    inspectionDateIso: iso,
    checklistKey,
    observacao,
    rubricaDataUrl: rubrica,
  });
  const texto = `[Lanternagem Geral] ${observacao}`;
  const sourceId = deps.addUnlinkedOccurrence({
    dataSaida: para,
    tipo: "Ambulância",
    texto,
    rubrica,
    motorista,
    placa,
    checklistKey,
    vistoriaInspectionId,
  });
  deps.pushAviso?.({
    description: texto,
    placa,
    source: "ocorrencia_vtr",
    sourceId,
  });
  return {
    message: `Ocorrência com VTR de exemplo criada (${placa}).`,
    unlinkedIds: sourceId ? [sourceId] : [],
    vistoriaIds: [vistoriaInspectionId],
    recebimentoRemovals: [],
    createdPassagemIds: [],
  };
}

async function seedVistoria(deps: MobileDemoSeedDeps): Promise<SeedResult> {
  const motorista = deps.motorista.trim() || "2°SG Thiago Lopes";
  const placa = pickPlaca(deps.placas);
  const { para } = resolveDates(deps.dataParaPtBr);
  const iso = ptBrToIsoDate(para);
  if (!iso) throw new Error("Data inválida para a vistoria de exemplo.");

  ensureVistoriaCloudStateSyncStarted();
  if (!isVistoriaCloudStateHydrated()) {
    throw new Error("A sincronização de vistoria ainda está a carregar. Aguarde e tente novamente.");
  }

  const checklist = checklistComOkPorDefeito(emptyChecklist());
  checklist.eletricaLuzes = "Alterações";
  const checklistNotes = emptyChecklistNotes();
  checklistNotes.eletricaLuzes = `${MOBILE_DEMO_MARKER} Farol baixo direito intermitente — verificar ligação e lâmpada.`;
  const rubrica = makeDemoRubricaDataUrl(4);
  const id = newVistoriaInspectionId();

  await appendVistoriaInspection({
    id,
    motorista,
    viatura: placa,
    inspectionDate: iso,
    localizacaoViatura: "A Bordo",
    checklist,
    checklistNotes,
    createdAt: Date.now(),
    rubrica,
    origemMobile: true,
  });

  return {
    message: `Vistoria de exemplo criada para ${placa} (${para}).`,
    unlinkedIds: [],
    vistoriaIds: [id],
    recebimentoRemovals: [],
    createdPassagemIds: [],
  };
}

/** Gera um conjunto de dados de exemplo e activa o modo exemplo. */
export async function runMobileDemoExample(
  kind: MobileDemoExampleKind,
  deps: MobileDemoSeedDeps,
): Promise<string> {
  // Se já houver sessão activa, limpa antes de carregar outro tipo.
  if (loadMobileDemoSession().active) {
    await clearMobileDemoExample(deps);
  }

  let result: SeedResult;
  switch (kind) {
    case "passagem":
      result = await seedPassagem(deps);
      break;
    case "recebimento":
      result = await seedRecebimento(deps);
      break;
    case "ocorrencia_vtr":
      result = await seedOcorrenciaVtr(deps);
      break;
    case "vistoria":
      result = await seedVistoria(deps);
      break;
    default:
      throw new Error("Tipo de exemplo desconhecido.");
  }

  saveMobileDemoSession({
    active: true,
    kind,
    unlinkedIds: result.unlinkedIds,
    vistoriaIds: result.vistoriaIds,
    recebimentoRemovals: result.recebimentoRemovals.filter(
      (r) => !result.createdPassagemIds.includes(r.passagemId),
    ),
  });

  return result.message;
}

/** Desactiva o modo exemplo e remove os dados de demonstração criados. */
export async function clearMobileDemoExample(deps: Pick<
  MobileDemoSeedDeps,
  "removeUnlinkedOccurrencesByIds" | "removeRecebimentoRubricaDaPassagem"
>): Promise<void> {
  const session = loadMobileDemoSession();
  if (session.unlinkedIds.length > 0) {
    deps.removeUnlinkedOccurrencesByIds(session.unlinkedIds);
  }
  for (const r of session.recebimentoRemovals) {
    deps.removeRecebimentoRubricaDaPassagem(r);
  }
  if (session.vistoriaIds.length > 0) {
    const idSet = new Set(session.vistoriaIds);
    try {
      ensureVistoriaCloudStateSyncStarted();
      if (isVistoriaCloudStateHydrated()) {
        await updateVistoriaCloudState((prev) => ({
          ...prev,
          inspections: prev.inspections.filter((i) => !idSet.has(i.id)),
        }));
      }
    } catch (e) {
      console.warn("[SOT] Limpeza de vistorias demo:", e);
    }
  }
  saveMobileDemoSession(emptySession());
}
