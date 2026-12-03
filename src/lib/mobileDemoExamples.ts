import { addDaysPtBr, getCurrentDatePtBr } from "./dateFormat";
import { PASSAGEM_SERVICO_SEM_OCORRENCIA_TEXTO } from "./passagemServico";
import type { UnlinkedDepartureOccurrence } from "../types/unlinkedOccurrence";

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

export const MOBILE_DEMO_MARKER = "«SOT DEMO»";

const DEMO_SESSION_KEY = "sot_mobile_demo_session_v1";
export const MOBILE_DEMO_MODE_EVENT = "sot-mobile-demo-mode";

export type MobileDemoSession = {
  active: boolean;
  kind: MobileDemoExampleKind | null;
};

function emptySession(): MobileDemoSession {
  return { active: false, kind: null };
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

export function getMobileDemoKind(): MobileDemoExampleKind | null {
  const s = loadMobileDemoSession();
  return s.active ? s.kind : null;
}

/** Activa o modo exemplo para o tipo escolhido (não grava dados). */
export function activateMobileDemoMode(kind: MobileDemoExampleKind): void {
  saveMobileDemoSession({ active: true, kind });
}

/** Desactiva o modo exemplo. */
export function deactivateMobileDemoMode(): void {
  saveMobileDemoSession(emptySession());
}

export function resolveDemoDates(dataParaPtBr?: string): { de: string; para: string } {
  const para = (dataParaPtBr ?? "").trim() || getCurrentDatePtBr();
  const de = addDaysPtBr(para, -1);
  return { de, para };
}

export function buildDemoPassagemTexto(motorista: string, dataDe: string, dataPara: string): string {
  const nome = motorista.trim() || "Motorista";
  return (
    `${PASSAGEM_SERVICO_SEM_OCORRENCIA_TEXTO}\n\n` +
    `${MOBILE_DEMO_MARKER} Demonstração de passagem de serviço por ${nome} (${dataDe} → ${dataPara}). ` +
    `Ao confirmar a rubrica, nenhum dado será gravado.`
  );
}

export function buildDemoOcorrenciaTexto(motorista: string): string {
  const nome = motorista.trim() || "Motorista";
  return (
    `${MOBILE_DEMO_MARKER} Amolgadela ligeira no para-choques dianteiro esquerdo ` +
    `(demonstração por ${nome}). Ao confirmar, nenhum dado será gravado.`
  );
}

export function buildDemoRecebimentoObservacao(motorista: string): string {
  const nome = motorista.trim() || "Motorista";
  return (
    `${MOBILE_DEMO_MARKER} Serviço recebido em demonstração por ${nome}: ` +
    `telemóvel com carga adequada e VTRs sem anormalidades aparentes. ` +
    `Ao confirmar, nenhum dado será gravado.`
  );
}

/** Passagem fictícia só para o ecrã de recebimento em modo exemplo. */
export function buildDemoPassagemVirtual(args: {
  motoristaQuePassa: string;
  dataDe: string;
  dataPara: string;
}): UnlinkedDepartureOccurrence {
  const passa = args.motoristaQuePassa.trim() || "Colega de plantão (demo)";
  const texto =
    `[Passagem de serviço — Sem ocorrência — ${args.dataDe} → ${args.dataPara}]\n` +
    `${PASSAGEM_SERVICO_SEM_OCORRENCIA_TEXTO}\n\n` +
    `${MOBILE_DEMO_MARKER} Passagem fictícia para demonstração de recebimento.`;
  return {
    id: "demo-passagem-virtual",
    dataSaida: args.dataDe,
    tipo: "Ambulância",
    texto,
    rubrica: "",
    createdAt: Date.now(),
    motorista: passa,
  };
}

export const DEMO_FINISH_ALERT =
  "Demonstração concluída. Nenhum dado de passagem, ocorrência ou vistoria foi gravado.";
