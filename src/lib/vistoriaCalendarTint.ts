import { listMotoristasComServicoOuRotinaNoDia } from "./detalheServicoDayMarkers";
import type { DetalheServicoBundle } from "./detalheServicoBundle";
import {
  inspectionContaComoVistoriaDoDia,
  normalizeDriverKey,
  resolveViaturasParaMotoristaEscalaNoDia,
  type VistoriaAssignment,
  type VistoriaInspection,
} from "./vistoriaInspectionShared";

function substituicoesDoDia(
  bundle: DetalheServicoBundle | null | undefined,
  iso: string,
): readonly { fromMotorista: string; toMotorista: string }[] {
  return bundle?.servicoSubstituicoesByDay?.[iso] ?? [];
}

/** Mesma lógica da aba Vistoriar (modal «Motoristas com S…»): cor do dia pela vistoria na data + viatura. */
export type VistoriaCalendarDayTint = "neutral" | "green" | "orange" | "red";

export function buildViaturasPorMotoristaMap(
  assignments: readonly VistoriaAssignment[],
): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const a of assignments) {
    const key = normalizeDriverKey(a.motorista);
    if (!key) continue;
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(a.viatura);
  }
  for (const [key, viaturasMotorista] of map.entries()) {
    map.set(
      key,
      [...new Set(viaturasMotorista.map((v) => v.trim()).filter(Boolean))].sort((a, b) =>
        a.localeCompare(b, "pt-BR"),
      ),
    );
  }
  return map;
}

export function getVistoriaCalendarDayTintForIso(
  iso: string,
  bundle: DetalheServicoBundle | null,
  viaturasPorMotorista: ReadonlyMap<string, string[]>,
  inspections: readonly VistoriaInspection[],
): VistoriaCalendarDayTint {
  if (!bundle) return "neutral";
  const marcados = listMotoristasComServicoOuRotinaNoDia(bundle, iso);
  const motoristasComSMap = new Map<string, string>();
  for (const row of marcados) {
    if (!row.servico) continue;
    const name = row.motorista.trim();
    if (!name) continue;
    const nk = normalizeDriverKey(name);
    if (!nk) continue;
    if (!motoristasComSMap.has(nk)) motoristasComSMap.set(nk, name);
  }
  const subs = substituicoesDoDia(bundle, iso);
  const relevant = [...motoristasComSMap.values()].filter(
    (name) => resolveViaturasParaMotoristaEscalaNoDia(name, viaturasPorMotorista, subs).length > 0,
  );
  if (relevant.length === 0) return "neutral";

  let totalPlacas = 0;
  let placasVistoriadas = 0;
  for (const motorista of relevant) {
    const vtrs = resolveViaturasParaMotoristaEscalaNoDia(motorista, viaturasPorMotorista, subs);
    for (const v of vtrs) {
      totalPlacas++;
      const ok = inspections.some(
        (i) => inspectionContaComoVistoriaDoDia(i) && i.inspectionDate === iso && i.viatura.trim() === v.trim(),
      );
      if (ok) placasVistoriadas++;
    }
  }

  if (totalPlacas === 0) return "neutral";
  if (placasVistoriadas === 0) return "red";
  if (placasVistoriadas === totalPlacas) return "green";
  return "orange";
}

/** Motorista (escala S) com placa(s) ainda em vermelho nesse `iso` — detalhe por viatura. */
export type PendenciaVistoriaEscalaSItem = {
  motorista: string;
  /** Placas sem vistoria registada nesse dia (vermelho no modal «Motoristas com S…»). */
  viaturasNaoVistoriadas: string[];
};

/** Motorista de serviço na home: viaturas sob responsabilidade + se já foram vistoriadas no dia. */
export type MotoristaServicoViaturaStatus = {
  motorista: string;
  viaturas: Array<{ placa: string; vistoriada: boolean }>;
};

/**
 * Lista motoristas com S no dia e as viaturas a vistoriar (verde = feita, vermelho = pendente).
 * Mesmo critério do modal «Motoristas com S…» / calendário de vistoria.
 */
export function listMotoristasServicoComStatusVistoria(
  iso: string,
  bundle: DetalheServicoBundle | null,
  viaturasPorMotorista: ReadonlyMap<string, string[]>,
  inspections: readonly VistoriaInspection[],
): MotoristaServicoViaturaStatus[] {
  if (!bundle) return [];
  const marcados = listMotoristasComServicoOuRotinaNoDia(bundle, iso);
  const motoristasComSMap = new Map<string, string>();
  for (const row of marcados) {
    if (!row.servico) continue;
    const name = row.motorista.trim();
    if (!name) continue;
    const nk = normalizeDriverKey(name);
    if (!nk) continue;
    if (!motoristasComSMap.has(nk)) motoristasComSMap.set(nk, name);
  }
  const subs = substituicoesDoDia(bundle, iso);
  return [...motoristasComSMap.values()]
    .sort((a, b) => a.localeCompare(b, "pt-BR"))
    .map((motorista) => {
      const vtrs = resolveViaturasParaMotoristaEscalaNoDia(motorista, viaturasPorMotorista, subs);
      return {
        motorista,
        viaturas: vtrs.map((placa) => ({
          placa,
          vistoriada: inspections.some(
            (i) => inspectionContaComoVistoriaDoDia(i) && i.inspectionDate === iso && i.viatura.trim() === placa.trim(),
          ),
        })),
      };
    });
}

/** Pendências de um dia (escala S) para listagem na home. */
export type PendenciaVistoriaPorDia = {
  iso: string;
  pendentes: PendenciaVistoriaEscalaSItem[];
};

/**
 * Pendências de vistoria dos últimos `dias` calendário a partir de `referenceDate` (inclui o próprio dia).
 * Ordem: mais recente primeiro (hoje → ontem → …).
 */
export function listPendenciasVistoriaUltimosDiasAnteriores(
  referenceDate: Date,
  dias: number,
  bundle: DetalheServicoBundle | null,
  viaturasPorMotorista: ReadonlyMap<string, string[]>,
  inspections: readonly VistoriaInspection[],
): PendenciaVistoriaPorDia[] {
  if (!bundle || dias <= 0) return [];
  const out: PendenciaVistoriaPorDia[] = [];
  for (let offset = 0; offset < dias; offset++) {
    const d = new Date(
      referenceDate.getFullYear(),
      referenceDate.getMonth(),
      referenceDate.getDate() - offset,
    );
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    const iso = `${y}-${m}-${day}`;
    const pendentes = listPendenciasVistoriaEscalaSComPlacas(
      iso,
      bundle,
      viaturasPorMotorista,
      inspections,
    );
    if (pendentes.length > 0) {
      out.push({ iso, pendentes });
    }
  }
  return out;
}

/**
 * Pendentes com lista de viaturas por motorista; mesmo critério do modal «Motoristas com S…».
 */
export function listPendenciasVistoriaEscalaSComPlacas(
  iso: string,
  bundle: DetalheServicoBundle | null,
  viaturasPorMotorista: ReadonlyMap<string, string[]>,
  inspections: readonly VistoriaInspection[],
): PendenciaVistoriaEscalaSItem[] {
  if (!bundle) return [];
  const marcados = listMotoristasComServicoOuRotinaNoDia(bundle, iso);
  const motoristasComSMap = new Map<string, string>();
  for (const row of marcados) {
    if (!row.servico) continue;
    const name = row.motorista.trim();
    if (!name) continue;
    const nk = normalizeDriverKey(name);
    if (!nk) continue;
    if (!motoristasComSMap.has(nk)) motoristasComSMap.set(nk, name);
  }
  const subs = substituicoesDoDia(bundle, iso);
  const relevant = [...motoristasComSMap.values()].filter(
    (name) => resolveViaturasParaMotoristaEscalaNoDia(name, viaturasPorMotorista, subs).length > 0,
  );
  const pendentes: PendenciaVistoriaEscalaSItem[] = [];
  for (const name of relevant) {
    const vtrs = resolveViaturasParaMotoristaEscalaNoDia(name, viaturasPorMotorista, subs);
    const nao: string[] = [];
    for (const v of vtrs) {
      const ok = inspections.some(
        (i) => inspectionContaComoVistoriaDoDia(i) && i.inspectionDate === iso && i.viatura.trim() === v.trim(),
      );
      if (!ok) nao.push(v.trim());
    }
    if (nao.length > 0) {
      pendentes.push({
        motorista: name,
        viaturasNaoVistoriadas: [...new Set(nao.filter(Boolean))].sort((a, b) => a.localeCompare(b, "pt-BR")),
      });
    }
  }
  return pendentes.sort((a, b) => a.motorista.localeCompare(b.motorista, "pt-BR"));
}

/**
 * Só nomes — atalho para cálculos que não precisam de placas.
 * @see listPendenciasVistoriaEscalaSComPlacas
 */
export function listMotoristasComPendenciaVistoriaEscalaS(
  iso: string,
  bundle: DetalheServicoBundle | null,
  viaturasPorMotorista: ReadonlyMap<string, string[]>,
  inspections: readonly VistoriaInspection[],
): string[] {
  return listPendenciasVistoriaEscalaSComPlacas(
    iso,
    bundle,
    viaturasPorMotorista,
    inspections,
  ).map((p) => p.motorista);
}

/**
 * Vistorias de um único dia que contam para o calendário (escala «S» + viatura sob responsabilidade).
 */
export function collectInspectionIdsMatchingCalendarForIso(
  inspections: readonly VistoriaInspection[],
  bundle: DetalheServicoBundle,
  viaturasPorMotorista: ReadonlyMap<string, string[]>,
  iso: string,
): string[] {
  const marcados = listMotoristasComServicoOuRotinaNoDia(bundle, iso);
  const motoristasComSMap = new Map<string, string>();
  for (const row of marcados) {
    if (!row.servico) continue;
    const name = row.motorista.trim();
    if (!name) continue;
    const nk = normalizeDriverKey(name);
    if (!nk) continue;
    if (!motoristasComSMap.has(nk)) motoristasComSMap.set(nk, name);
  }
  const subs = substituicoesDoDia(bundle, iso);
  const relevant = [...motoristasComSMap.values()].filter(
    (name) => resolveViaturasParaMotoristaEscalaNoDia(name, viaturasPorMotorista, subs).length > 0,
  );
  const ids: string[] = [];
  for (const ins of inspections) {
    if (ins.inspectionDate !== iso) continue;
    let counted = false;
    for (const motorista of relevant) {
      const vtrs = resolveViaturasParaMotoristaEscalaNoDia(motorista, viaturasPorMotorista, subs);
      if (vtrs.some((v) => v.trim() === ins.viatura.trim())) {
        counted = true;
        break;
      }
    }
    if (counted) ids.push(ins.id);
  }
  return ids;
}

/**
 * União das vistorias do calendário para as datas ISO escolhidas (ex.: vários dias verdes/laranjas/vermelhos).
 */
export function collectInspectionIdsForSelectedCalendarDates(
  inspections: readonly VistoriaInspection[],
  bundle: DetalheServicoBundle | null,
  assignments: readonly VistoriaAssignment[],
  selectedIsos: readonly string[],
): string[] {
  if (!bundle || selectedIsos.length === 0) return [];
  const viaturasPorMotorista = buildViaturasPorMotoristaMap(assignments);
  const idSet = new Set<string>();
  for (const iso of selectedIsos) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) continue;
    for (const id of collectInspectionIdsMatchingCalendarForIso(
      inspections,
      bundle,
      viaturasPorMotorista,
      iso,
    )) {
      idSet.add(id);
    }
  }
  return [...idSet];
}

/**
 * IDs de vistorias a remover para «reabrir» dias atualmente verdes (permite nova vistoria no mesmo dia).
 * Só entram registos que contam para o cálculo do calendário (escala «S» + vínculo viatura).
 */
export function collectInspectionIdsToClearGreenDays(
  inspections: readonly VistoriaInspection[],
  bundle: DetalheServicoBundle | null,
  assignments: readonly VistoriaAssignment[],
): string[] {
  if (!bundle) return [];
  const viaturasPorMotorista = buildViaturasPorMotoristaMap(assignments);
  const dates = new Set(inspections.map((i) => i.inspectionDate));
  const greenIsos = [...dates].filter(
    (iso) => getVistoriaCalendarDayTintForIso(iso, bundle, viaturasPorMotorista, inspections) === "green",
  );
  return collectInspectionIdsForSelectedCalendarDates(inspections, bundle, assignments, greenIsos);
}
