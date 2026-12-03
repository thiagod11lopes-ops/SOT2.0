import { addDaysPtBr, getCurrentDatePtBr, ptBrToIsoDate } from "./dateFormat";
import { PASSAGEM_SERVICO_SEM_OCORRENCIA_TEXTO } from "./passagemServico";
import {
  ensureVistoriaCloudStateSyncStarted,
  isVistoriaCloudStateHydrated,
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

function createPassagemDemo(deps: MobileDemoSeedDeps): { id: string; de: string; para: string } {
  const motorista = deps.motorista.trim() || "2°SG Thiago Lopes";
  const { de, para } = resolveDates(deps.dataParaPtBr);
  const rubrica = makeDemoRubricaDataUrl(1);
  const texto =
    `[Passagem de serviço — Sem ocorrência — ${de} → ${para}]\n` +
    `${PASSAGEM_SERVICO_SEM_OCORRENCIA_TEXTO}\n\n` +
    `(Exemplo demo — dados fictícios para demonstração.)`;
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

async function seedPassagem(deps: MobileDemoSeedDeps): Promise<string> {
  const { de, para } = createPassagemDemo(deps);
  return `Passagem de serviço de exemplo criada (${de} → ${para}).`;
}

async function seedRecebimento(deps: MobileDemoSeedDeps): Promise<string> {
  const motoristaRecebe = "MN Prado";
  const { de, para } = resolveDates(deps.dataParaPtBr);
  const existentes = deps.findPassagensDoDia(de);
  const passagemIds =
    existentes.length > 0 ? existentes.map((p) => p.id) : [createPassagemDemo(deps).id];
  const rubrica = makeDemoRubricaDataUrl(2);
  const observacao =
    "Exemplo: ao receber o serviço, o telemóvel estava com 80% de carga e as VTRs sem anormalidades aparentes.";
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
  return `Recebimento de exemplo confirmado por ${motoristaRecebe} (passagem ${de} → ${para}).`;
}

async function seedOcorrenciaVtr(deps: MobileDemoSeedDeps): Promise<string> {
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
  const observacao =
    "Exemplo: amolgadela ligeira no para-choques dianteiro esquerdo após manobra no estacionamento.";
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
  return `Ocorrência com VTR de exemplo criada (${placa}).`;
}

async function seedVistoria(deps: MobileDemoSeedDeps): Promise<string> {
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
  checklistNotes.eletricaLuzes =
    "Exemplo: farol baixo direito intermitente — verificar ligação e lâmpada.";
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

  return `Vistoria de exemplo criada para ${placa} (${para}).`;
}

/** Gera um conjunto de dados de exemplo no mobile (apenas superutilizador). */
export async function runMobileDemoExample(
  kind: MobileDemoExampleKind,
  deps: MobileDemoSeedDeps,
): Promise<string> {
  switch (kind) {
    case "passagem":
      return seedPassagem(deps);
    case "recebimento":
      return seedRecebimento(deps);
    case "ocorrencia_vtr":
      return seedOcorrenciaVtr(deps);
    case "vistoria":
      return seedVistoria(deps);
    default:
      throw new Error("Tipo de exemplo desconhecido.");
  }
}
