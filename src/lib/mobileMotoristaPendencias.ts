import type { DetalheServicoBundle } from "./detalheServicoBundle";
import { listMotoristasComServicoOuRotinaNoDia } from "./detalheServicoDayMarkers";
import {
  addDaysPtBr,
  getCurrentDatePtBr,
  ptBrToIsoDate,
} from "./dateFormat";
import {
  isPassagemChecklistVigente,
  listPassagensServicoDoMotoristaNoDia,
  motoristaJaConfirmouRecebimentoNoDia,
  resolvePassagemPapelEscala,
} from "./passagemServico";
import {
  inspectionContaComoVistoriaDoDia,
  nomesMotoristaVistoriaEquivalentes,
  normalizeDriverKey,
  resolveViaturasParaMotoristaEscalaNoDia,
} from "./vistoriaInspectionShared";
import type { UnlinkedDepartureOccurrence } from "../types/unlinkedOccurrence";
import type { VistoriaAssignment, VistoriaInspection } from "./vistoriaInspectionShared";

/** Hora a partir da qual a vistoria do dia de serviço conta como atrasada. */
export const VISTORIA_PENDENCIA_HORA = 15;
export const VISTORIA_PENDENCIA_MINUTO = 0;

export type MobilePassagemPendenciaMotivo = "passar" | "receber" | "ambos";

export type MobilePassagemBotaoRotulo = "Passagem de serviço" | "Recebimento de serviço";

export type MobileMotoristaPendencias = {
  passagemPendente: boolean;
  passagemMotivo: MobilePassagemPendenciaMotivo | null;
  passagemMensagem: string;
  /** Texto do chip: passar vs receber. */
  passagemBotaoRotulo: MobilePassagemBotaoRotulo;
  vistoriaPendente: boolean;
  vistoriaPlacas: string[];
  vistoriaMensagem: string;
};

function emptyPendencias(): MobileMotoristaPendencias {
  return {
    passagemPendente: false,
    passagemMotivo: null,
    passagemMensagem: "",
    passagemBotaoRotulo: "Passagem de serviço",
    vistoriaPendente: false,
    vistoriaPlacas: [],
    vistoriaMensagem: "",
  };
}

export function resolvePassagemBotaoRotulo(args: {
  papel: "sair" | "entrar" | "ambos" | "nenhum";
  precisaPassar: boolean;
  precisaReceber: boolean;
}): MobilePassagemBotaoRotulo {
  if (args.papel === "entrar") return "Recebimento de serviço";
  if (args.papel === "sair") return "Passagem de serviço";
  if (args.papel === "ambos") {
    if (args.precisaPassar && !args.precisaReceber) return "Passagem de serviço";
    if (args.precisaReceber && !args.precisaPassar) return "Recebimento de serviço";
    if (args.precisaPassar) return "Passagem de serviço";
    return "Recebimento de serviço";
  }
  return "Passagem de serviço";
}

function motoristaTemServicoMarcacaoS(
  bundle: DetalheServicoBundle | null | undefined,
  motorista: string,
  isoDay: string,
): boolean {
  if (!bundle || !isoDay) return false;
  const nk = normalizeDriverKey(motorista);
  if (!nk) return false;
  return listMotoristasComServicoOuRotinaNoDia(bundle, isoDay).some(
    (m) => m.servico && normalizeDriverKey(m.motorista) === nk,
  );
}

function assignmentsMap(assignments: readonly VistoriaAssignment[]): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const a of assignments) {
    const key = normalizeDriverKey(a.motorista);
    if (!key) continue;
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(a.viatura);
  }
  return map;
}

/** True se já passou da hora limite de vistoria no dia civil actual. */
export function isAfterVistoriaDeadline(now: Date = new Date()): boolean {
  const mins = now.getHours() * 60 + now.getMinutes();
  return mins >= VISTORIA_PENDENCIA_HORA * 60 + VISTORIA_PENDENCIA_MINUTO;
}

/**
 * Pendências do motorista logado no mobile (passagem De=ontem→Para=hoje e vistoria do dia).
 * Não aplica no modo exemplo — o caller deve filtrar.
 */
export function resolveMobileMotoristaPendencias(args: {
  motorista: string | null | undefined;
  bundle: DetalheServicoBundle | null | undefined;
  unlinkedItems: readonly UnlinkedDepartureOccurrence[];
  assignments: readonly VistoriaAssignment[];
  inspections: readonly VistoriaInspection[];
  now?: Date;
  dataParaPtBr?: string;
}): MobileMotoristaPendencias {
  const motorista = (args.motorista ?? "").trim();
  if (!motorista) return emptyPendencias();

  const agora = args.now ?? new Date();
  const para = (args.dataParaPtBr ?? "").trim() || getCurrentDatePtBr();
  const de = addDaysPtBr(para, -1);
  const isoPara = ptBrToIsoDate(para);
  const isoDe = ptBrToIsoDate(de);

  let precisaPassar = false;
  let precisaReceber = false;
  let papel: "sair" | "entrar" | "ambos" | "nenhum" = "nenhum";

  if (isoDe && isPassagemChecklistVigente(isoDe)) {
    papel = resolvePassagemPapelEscala(args.bundle, motorista, de, para);
    if (papel === "sair" || papel === "ambos") {
      const minhas = listPassagensServicoDoMotoristaNoDia(args.unlinkedItems, de, motorista);
      precisaPassar = minhas.length === 0;
    }
    if (papel === "entrar" || papel === "ambos") {
      precisaReceber = !motoristaJaConfirmouRecebimentoNoDia(args.unlinkedItems, de, motorista);
    }
  } else if (isoDe) {
    papel = resolvePassagemPapelEscala(args.bundle, motorista, de, para);
  }

  let passagemMotivo: MobilePassagemPendenciaMotivo | null = null;
  if (precisaPassar && precisaReceber) passagemMotivo = "ambos";
  else if (precisaPassar) passagemMotivo = "passar";
  else if (precisaReceber) passagemMotivo = "receber";

  const passagemPendente = passagemMotivo != null;
  const passagemBotaoRotulo = resolvePassagemBotaoRotulo({
    papel,
    precisaPassar,
    precisaReceber,
  });
  let passagemMensagem = "";
  if (passagemMotivo === "passar") {
    passagemMensagem = `${motorista}: falta registar a passagem de serviço (${de} → ${para}).`;
  } else if (passagemMotivo === "receber") {
    passagemMensagem = `${motorista}: falta confirmar o recebimento de serviço (${de} → ${para}).`;
  } else if (passagemMotivo === "ambos") {
    passagemMensagem = `${motorista}: falta passar e/ou receber o serviço (${de} → ${para}).`;
  }

  let vistoriaPendente = false;
  let vistoriaPlacas: string[] = [];
  let vistoriaMensagem = "";

  if (isoPara && motoristaTemServicoMarcacaoS(args.bundle, motorista, isoPara) && isAfterVistoriaDeadline(agora)) {
    const map = assignmentsMap(args.assignments);
    const esperadas = resolveViaturasParaMotoristaEscalaNoDia(
      motorista,
      map,
      args.bundle?.servicoSubstituicoesByDay?.[isoPara],
    );
    if (esperadas.length > 0) {
      vistoriaPlacas = esperadas.filter(
        (v) =>
          !args.inspections.some(
            (i) =>
              inspectionContaComoVistoriaDoDia(i) &&
              i.inspectionDate === isoPara &&
              nomesMotoristaVistoriaEquivalentes(i.motorista, motorista) &&
              i.viatura.trim() === v.trim(),
          ),
      );
      vistoriaPendente = vistoriaPlacas.length > 0;
      if (vistoriaPendente) {
        vistoriaMensagem = `${motorista}: vistoria pendente após as ${String(VISTORIA_PENDENCIA_HORA).padStart(2, "0")}:00 — ${vistoriaPlacas.join(", ")}.`;
      }
    }
  }

  return {
    passagemPendente,
    passagemMotivo,
    passagemMensagem,
    passagemBotaoRotulo,
    vistoriaPendente,
    vistoriaPlacas,
    vistoriaMensagem,
  };
}

const NOTIFY_KEY = "sot_mobile_pendencia_notify_v1";

type NotifyState = Record<string, string>;

function loadNotifyState(): NotifyState {
  if (typeof localStorage === "undefined") return {};
  try {
    const raw = localStorage.getItem(NOTIFY_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as NotifyState;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function saveNotifyState(state: NotifyState): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(NOTIFY_KEY, JSON.stringify(state));
  } catch {
    /* ignore */
  }
}

/** Evita spam: no máximo uma notificação por tipo/dia/motorista. */
export function shouldFirePendenciaNotification(args: {
  tipo: "passagem" | "vistoria";
  motorista: string;
  dayIso: string;
}): boolean {
  const key = `${args.tipo}:${args.dayIso}:${normalizeDriverKey(args.motorista)}`;
  const state = loadNotifyState();
  if (state[key] === "1") return false;
  state[key] = "1";
  saveNotifyState(state);
  return true;
}
