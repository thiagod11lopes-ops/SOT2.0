/** Tipos, checklist e persistência em localStorage partilhados entre desktop (Vistoria) e vista mobile. */

import { isoDateToPtBr } from "./dateFormat";
import {
  ensureVistoriaCloudStateSyncStarted,
  getVistoriaCloudState,
  isVistoriaCloudStateHydrated,
  updateVistoriaCloudState,
} from "./vistoriaCloudState";

export type VistoriaAssignment = {
  id: string;
  motorista: string;
  viatura: string;
  createdAt: number;
};

export const VIATURA_LOCALIZACAO_OPCOES = ["A Bordo", "Na Oficina", "Destacada"] as const;
export type ViaturaLocalizacao = (typeof VIATURA_LOCALIZACAO_OPCOES)[number];

/** Migra registos antigos (`viaturaNaOficina`: Sim/Não). */
export function migrateLocalizacaoViaturaFromStorage(item: {
  localizacaoViatura?: unknown;
  viaturaNaOficina?: unknown;
}): ViaturaLocalizacao {
  const v = item.localizacaoViatura ?? item.viaturaNaOficina;
  if (v === "A Bordo" || v === "Na Oficina" || v === "Destacada") return v;
  if (v === "Sim") return "Na Oficina";
  if (v === "Não") return "A Bordo";
  return "A Bordo";
}

export function isViaturaLocalizacao(v: unknown): v is ViaturaLocalizacao {
  return v === "A Bordo" || v === "Na Oficina" || v === "Destacada";
}

export type ChecklistAnswer = "OK" | "Alterações";
export type ChecklistKey =
  | "nivelOleo"
  | "agua"
  | "fluidosFreioDirecao"
  | "calibragemEstadoPneus"
  | "eletricaLuzes"
  | "sireneLuzesSom"
  | "documentacao"
  | "trianguloMacacoChaveRoda"
  | "limpezaInternaExterna"
  | "lanternagemGeral"
  | "outros";

export type VistoriaChecklist = Record<ChecklistKey, ChecklistAnswer | "">;
export type VistoriaChecklistNotes = Record<ChecklistKey, string>;

export type VistoriaInspection = {
  id: string;
  motorista: string;
  viatura: string;
  inspectionDate: string;
  localizacaoViatura: ViaturaLocalizacao;
  checklist: VistoriaChecklist;
  checklistNotes: VistoriaChecklistNotes;
  createdAt: number;
  /** Rubrica da vistoria comum: PNG data URL ou referência `rubrica_ref:v1:*` para payload externo no Firestore. */
  rubrica?: string;
  /** Vistoria aberta pelo fluxo «Vistoria administrativa» no mobile. */
  vistoriaAdministrativa?: boolean;
  /** Rubrica administrativa: PNG data URL ou referência `rubrica_ref:v1:*` para payload externo no Firestore. */
  rubricaAdministrativa?: string;
  /** Gravada na vista mobile (após rubrica e confirmar). Usado para listar na Situação das VTR. */
  origemMobile?: boolean;
  /**
   * Alteração registada pelo motorista na passagem de serviço ou numa ocorrência de saída.
   * Aparece em Situação das VTR, mas NÃO conta como a vistoria completa do dia.
   */
  origemOcorrencia?: boolean;
  /** Vistoria de origem usada no pré-preenchimento (fluxo administrativo). */
  prefillSourceInspectionId?: string;
  /** Motorista da vistoria comum anterior (exibição na Situação das VTR). */
  prefillMotorista?: string;
  /** Data ISO (yyyy-mm-dd) da vistoria comum anterior. */
  prefillInspectionDate?: string;
  /** Itens em que o administrativo alterou checklist ou observações face ao formulário ao abrir. */
  itensAlteradosAdministracao?: ChecklistKey[];
  /** Por item: texto mantido normal + trecho editado na administrativa (itálico na UI). */
  observacaoSegmentacaoAdmin?: Partial<Record<ChecklistKey, { plain: string; italic: string }>>;
};

/** False para alterações registadas por passagem/ocorrência de saída (não são a vistoria completa do dia). */
export function inspectionContaComoVistoriaDoDia(i: Pick<VistoriaInspection, "origemOcorrencia">): boolean {
  return i.origemOcorrencia !== true;
}

export const ASSIGNMENTS_STORAGE_KEY = "sot_vistoria_assignments_v1";
export const INSPECTIONS_STORAGE_KEY = "sot_vistoria_inspections_v1";

type StoredResolvedIssue = { inspectionId?: unknown; itemKey?: unknown };

function readResolvedIssueKeySet(): Set<string> {
  ensureVistoriaCloudStateSyncStarted();
  const parsed = getVistoriaCloudState().resolvedIssues as StoredResolvedIssue[];
  if (!Array.isArray(parsed)) return new Set();
  const set = new Set<string>();
  for (const r of parsed) {
    const inspectionId = typeof r?.inspectionId === "string" ? r.inspectionId : "";
    const itemKey = isChecklistKey(r?.itemKey) ? r.itemKey : "";
    if (inspectionId && itemKey) set.add(`${inspectionId}:${itemKey}`);
  }
  return set;
}

function notifyResolvedIssuesChanged(): void {
  try {
    window.dispatchEvent(new Event("sot-vistoria-resolved-issues-changed"));
  } catch {
    /* ignore */
  }
}

export function appendResolvedIssue(inspectionId: string, itemKey: ChecklistKey): void {
  const id = String(inspectionId ?? "").trim();
  if (!id) return;
  if (!isChecklistKey(itemKey)) return;
  ensureVistoriaCloudStateSyncStarted();
  const key = `${id}:${itemKey}`;
  const prevSet = readResolvedIssueKeySet();
  if (prevSet.has(key)) return;
  void updateVistoriaCloudState((prev) => ({
    ...prev,
    resolvedIssues: [
      ...prev.resolvedIssues,
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        inspectionId: id,
        itemKey,
        resolvedAt: Date.now(),
      },
    ],
  }));
  notifyResolvedIssuesChanged();
}

const CHECKLIST_KEY_SET = new Set<ChecklistKey>(
  [
    "nivelOleo",
    "agua",
    "fluidosFreioDirecao",
    "calibragemEstadoPneus",
    "eletricaLuzes",
    "sireneLuzesSom",
    "documentacao",
    "trianguloMacacoChaveRoda",
    "limpezaInternaExterna",
    "lanternagemGeral",
    "outros",
  ] as ChecklistKey[],
);

export function isChecklistKey(k: unknown): k is ChecklistKey {
  return typeof k === "string" && CHECKLIST_KEY_SET.has(k as ChecklistKey);
}

/** Texto anterior normal + parte editada na administrativa (itálico na UI). */
export function segmentarObservacaoAdmin(snapshotNote: string, finalNote: string): { plain: string; italic: string } {
  const s = String(snapshotNote ?? "");
  const f = String(finalNote ?? "");
  if (f.startsWith(s)) return { plain: s, italic: f.slice(s.length) };
  return { plain: s, italic: f };
}

export const CHECKLIST_ITEMS: { key: ChecklistKey; label: string }[] = [
  { key: "nivelOleo", label: "Nível do Óleo" },
  { key: "agua", label: "Água" },
  { key: "fluidosFreioDirecao", label: "Fluídos de Freio e Direção" },
  { key: "calibragemEstadoPneus", label: "Calibragem e estado dos Pneus" },
  { key: "eletricaLuzes", label: "Elétrica e Luzes" },
  { key: "sireneLuzesSom", label: "Sirene (Luzes e Som)" },
  { key: "documentacao", label: "Documentação" },
  { key: "trianguloMacacoChaveRoda", label: "Triângulo, Macaco e Chave de Roda" },
  { key: "limpezaInternaExterna", label: "Limpeza Interna e Externa" },
  { key: "lanternagemGeral", label: "Lanternagem Geral" },
  { key: "outros", label: "Outros" },
];

export function emptyChecklist(): VistoriaChecklist {
  return {
    nivelOleo: "",
    agua: "",
    fluidosFreioDirecao: "",
    calibragemEstadoPneus: "",
    eletricaLuzes: "",
    sireneLuzesSom: "",
    documentacao: "",
    trianguloMacacoChaveRoda: "",
    limpezaInternaExterna: "",
    lanternagemGeral: "",
    outros: "",
  };
}

export function emptyChecklistNotes(): VistoriaChecklistNotes {
  return {
    nivelOleo: "",
    agua: "",
    fluidosFreioDirecao: "",
    calibragemEstadoPneus: "",
    eletricaLuzes: "",
    sireneLuzesSom: "",
    documentacao: "",
    trianguloMacacoChaveRoda: "",
    limpezaInternaExterna: "",
    lanternagemGeral: "",
    outros: "",
  };
}

/** Nem OK nem Anotações (`""`) → assume OK em cada chave. */
export function checklistComOkPorDefeito(checklist: VistoriaChecklist): VistoriaChecklist {
  const out: VistoriaChecklist = { ...checklist };
  for (const { key } of CHECKLIST_ITEMS) {
    if (out[key] === "") out[key] = "OK";
  }
  return out;
}

/** Com «Anotações» (`Alterações`) marcado, exige texto em observações do item. Devolve o rótulo do primeiro item em falta ou `null`. */
export function primeiroLabelAnotacoesSemObservacao(
  checklist: VistoriaChecklist,
  notes: VistoriaChecklistNotes,
): string | null {
  for (const { key, label } of CHECKLIST_ITEMS) {
    if (checklist[key] === "Alterações" && !String(notes[key] ?? "").trim()) {
      return label;
    }
  }
  return null;
}

export function isoDateFromDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function parseIsoDate(iso: string): Date | null {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(d.getTime())) return null;
  return d;
}

/** Exibe data a partir de `yyyy-mm-dd` sempre como dd/mm/aaaa (igual ao resto do SOT). */
export function formatIsoDatePtBr(iso: string): string {
  const pt = isoDateToPtBr(iso);
  return pt || iso;
}

/**
 * Chave estável para comparar nomes de motorista: minúsculas, sem acento, espaços colapsados.
 * Hífen vira espaço (ex.: «FC-HÉLIO» e «FC HÉLIO» produzem a mesma chave «fc helio»).
 */
export function normalizeDriverKey(name: string): string {
  const normalized = name
    .trim()
    .replace(/-/g, " ")
    .replace(/\s+/g, " ")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    // «º» (ordinal) e «°» (grau) tratam-se iguais; «2° SG» → «2°sg»
    .replace(/[º°]/g, "°")
    .replace(/(\d)°\s*sg\b/g, "$1°sg");
  const aliases: Record<string, string> = {
    "sg godinho": "1°sg godinho",
    "1°sg godinho": "1°sg godinho",
    "sg thiago": "2°sg thiago lopes",
    "sg thiago lopes": "2°sg thiago lopes",
    "thiago lopes": "2°sg thiago lopes",
    "2°sg thiago": "2°sg thiago lopes",
    "2°sg thiago lopes": "2°sg thiago lopes",
    "sg gerson": "2°sg gerson rocha",
    "sg gerson rocha": "2°sg gerson rocha",
    "2°sg gerson rocha": "2°sg gerson rocha",
    "sg silva martins": "3°sg silva martins",
    "3°sg silva martins": "3°sg silva martins",
    "sg pacheco": "3°sg pacheco",
    "3°sg pacheco": "3°sg pacheco",
    "sg catroli": "3°sg catroli",
    "3°sg catroli": "3°sg catroli",
    "sg fernando": "3°sg fernando",
    "3°sg fernando": "3°sg fernando",
    "sg rm1 cordeiro": "2°sg rm1 cordeiro",
    "2°sg rm1 cordeiro": "2°sg rm1 cordeiro",
    "sg rm1 daniel gomes": "2°sg rm1 daniel gomes",
    "2°sg rm1 daniel gomes": "2°sg rm1 daniel gomes",
  };
  const aliased = aliases[normalized];
  if (aliased) return aliased;
  return normalized;
}

/** Tokeniza chave já normalizada; reforça hífen como separador se ainda existir. */
function tokensMotoristaComparacao(nk: string): string[] {
  return nk
    .replace(/-/g, " ")
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean);
}

/**
 * Compara duas chaves já normalizadas (minúsculas, sem acento): nome na escala (Detalhe de Serviço)
 * vs nome no vínculo de vistoria (catálogo), ex. "helio" ↔ "rm1 helio", "silva" ↔ "joao silva".
 */
function motoristaKeysMatchForVistoria(na: string, nb: string): boolean {
  if (!na || !nb) return false;
  if (na === nb) return true;
  const A = tokensMotoristaComparacao(na);
  const B = tokensMotoristaComparacao(nb);
  const [shorter, longer] = A.length <= B.length ? [A, B] : [B, A];
  if (!shorter.length || longer.length < shorter.length) return false;
  let pref = true;
  for (let i = 0; i < shorter.length; i++) {
    if (longer[i] !== shorter[i]) {
      pref = false;
      break;
    }
  }
  if (pref) return true;
  let suf = true;
  for (let i = 0; i < shorter.length; i++) {
    if (longer[longer.length - shorter.length + i] !== shorter[i]) {
      suf = false;
      break;
    }
  }
  if (suf) return true;
  if (shorter.length === 1) return longer.includes(shorter[0]!);
  return false;
}

/** Verifica se dois nomes de motorista (escala, vínculo ou vistoria gravada) referem-se à mesma pessoa. */
export function nomesMotoristaVistoriaEquivalentes(a: string, b: string): boolean {
  return motoristaKeysMatchForVistoria(normalizeDriverKey(a), normalizeDriverKey(b));
}

/**
 * Última vistoria para pré-preencher o formulário — **sempre restrita à mesma viatura**:
 * 1) mesmo motorista e mesma placa; 2) se não houver, a mais recente com a mesma placa (outro motorista).
 * Não reutiliza dados de outra viatura.
 */
export function findLatestInspectionForFormPrefill(
  inspections: VistoriaInspection[],
  motorista: string,
  viatura: string,
): VistoriaInspection | undefined {
  const newest = (list: VistoriaInspection[]): VistoriaInspection | undefined => {
    if (list.length === 0) return undefined;
    return [...list].sort((a, b) => b.createdAt - a.createdAt)[0];
  };

  const vNorm = viatura.trim().toLowerCase();
  if (!vNorm) return undefined;

  const porViatura = inspections.filter((i) => i.viatura.trim().toLowerCase() === vNorm);
  if (porViatura.length === 0) return undefined;

  const sameMotoristaViatura = porViatura.filter((i) =>
    nomesMotoristaVistoriaEquivalentes(i.motorista, motorista),
  );
  const preferida = newest(sameMotoristaViatura);
  if (preferida) return preferida;

  return newest(porViatura);
}

/**
 * Aplica no formulário os itens que aparecem na Situação das VTR (pendências):
 * para a viatura, qualquer motorista, apenas itens com «Alterações» ainda não resolvidos.
 * Isto garante que o formulário abre com todas as observações pendentes visíveis.
 */
export function applySituacaoVtrPendingPrefillForViatura(args: {
  inspections: VistoriaInspection[];
  viatura: string;
  baseChecklist: VistoriaChecklist;
  baseNotes: VistoriaChecklistNotes;
}): { checklist: VistoriaChecklist; notes: VistoriaChecklistNotes } {
  const vNorm = args.viatura.trim().toLowerCase();
  if (!vNorm) return { checklist: args.baseChecklist, notes: args.baseNotes };
  const resolvedSet = readResolvedIssueKeySet();

  const nextChecklist: VistoriaChecklist = { ...args.baseChecklist };
  const nextNotes: VistoriaChecklistNotes = { ...args.baseNotes };

  const porViatura = args.inspections.filter((i) => i.viatura.trim().toLowerCase() === vNorm);
  /** Tira do formulário o eco de itens já marcados «Resolver» na Situação das VTR (o registo na inspeção mantém-se, mas não pré-preenche). */
  for (const ins of porViatura) {
    for (const { key } of CHECKLIST_ITEMS) {
      if (!resolvedSet.has(`${ins.id}:${key}`)) continue;
      nextChecklist[key] = "OK";
      nextNotes[key] = "";
    }
  }

  const relevant = [...porViatura].sort((a, b) => b.createdAt - a.createdAt);

  const filled = new Set<ChecklistKey>();
  for (const ins of relevant) {
    for (const { key } of CHECKLIST_ITEMS) {
      if (filled.has(key)) continue;
      if (ins.checklist[key] !== "Alterações") continue;
      if (resolvedSet.has(`${ins.id}:${key}`)) continue;
      nextChecklist[key] = "Alterações";
      nextNotes[key] = String(ins.checklistNotes[key] ?? "").trim();
      filled.add(key);
    }
  }

  return { checklist: nextChecklist, notes: nextNotes };
}

/**
 * Ao salvar uma vistoria comum, alinha pendências administrativas na Situação das VTR:
 * - se o item deixa de estar em «Alterações» (ex.: OK), resolve todas as pendências administrativas desse item na viatura;
 * - se mantém «Alterações» com o mesmo texto que uma vistoria administrativa pendente, resolve essa(s) linha(s).
 */
export function autoResolveAdministrativeRedundanciesOnCommonSave(args: {
  inspections: VistoriaInspection[];
  viatura: string;
  checklist: VistoriaChecklist;
  notes: VistoriaChecklistNotes;
}): void {
  const vNorm = args.viatura.trim().toLowerCase();
  if (!vNorm) return;
  const resolvedSet = readResolvedIssueKeySet();

  const adminSorted = args.inspections
    .filter((i) => i.vistoriaAdministrativa === true && i.viatura.trim().toLowerCase() === vNorm)
    .sort((a, b) => b.createdAt - a.createdAt);

  for (const { key } of CHECKLIST_ITEMS) {
    if (args.checklist[key] !== "Alterações") {
      /** Item retirado na vistoria comum (ex.: OK): todas as pendências administrativas desse item nesta viatura passam a resolvidas. */
      for (const ins of adminSorted) {
        if (ins.checklist[key] !== "Alterações") continue;
        const k = `${ins.id}:${key}`;
        if (resolvedSet.has(k)) continue;
        appendResolvedIssue(ins.id, key);
        resolvedSet.add(k);
      }
      continue;
    }

    const noteCur = String(args.notes[key] ?? "").trim();
    if (!noteCur) continue;

    for (const ins of adminSorted) {
      if (ins.checklist[key] !== "Alterações") continue;
      const k = `${ins.id}:${key}`;
      if (resolvedSet.has(k)) continue;
      if (String(ins.checklistNotes[key] ?? "").trim() === noteCur) {
        appendResolvedIssue(ins.id, key);
        resolvedSet.add(k);
      }
    }
  }
}

/**
 * Ao salvar uma vistoria administrativa, alinha pendências comuns na Situação das VTR:
 * - se o item deixa de estar em «Alterações» (ex.: OK), resolve todas as pendências comuns desse item na viatura;
 * - se mantém «Alterações» com o mesmo texto que uma vistoria comum pendente, resolve essa(s) linha(s).
 */
export function autoResolveCommonRedundanciesOnAdministrativeSave(args: {
  inspections: VistoriaInspection[];
  viatura: string;
  checklist: VistoriaChecklist;
  notes: VistoriaChecklistNotes;
}): void {
  const vNorm = args.viatura.trim().toLowerCase();
  if (!vNorm) return;
  const resolvedSet = readResolvedIssueKeySet();

  const commonSorted = args.inspections
    .filter((i) => i.vistoriaAdministrativa !== true && i.viatura.trim().toLowerCase() === vNorm)
    .sort((a, b) => b.createdAt - a.createdAt);

  for (const { key } of CHECKLIST_ITEMS) {
    if (args.checklist[key] !== "Alterações") {
      /** Item retirado na vistoria administrativa (ex.: OK): resolve todas as pendências comuns deste item. */
      for (const ins of commonSorted) {
        if (ins.checklist[key] !== "Alterações") continue;
        const k = `${ins.id}:${key}`;
        if (resolvedSet.has(k)) continue;
        appendResolvedIssue(ins.id, key);
        resolvedSet.add(k);
      }
      continue;
    }

    const noteCur = String(args.notes[key] ?? "").trim();
    if (!noteCur) continue;

    for (const ins of commonSorted) {
      if (ins.checklist[key] !== "Alterações") continue;
      const k = `${ins.id}:${key}`;
      if (resolvedSet.has(k)) continue;
      if (String(ins.checklistNotes[key] ?? "").trim() === noteCur) {
        appendResolvedIssue(ins.id, key);
        resolvedSet.add(k);
      }
    }
  }
}

/**
 * Ao salvar uma nova vistoria, mantém apenas a ocorrência mais recente por viatura/item na Situação das VTR:
 * - para cada item em «Alterações» no novo formulário, resolve pendências antigas do mesmo item/viatura;
 * - para localização mobile «Na Oficina»/«Destacada», resolve pendências antigas de localização da mesma viatura.
 */
export function autoResolveOlderPendingRowsOnSave(args: {
  inspections: VistoriaInspection[];
  viatura: string;
  checklist: VistoriaChecklist;
  origemMobile?: boolean;
  localizacaoViatura?: ViaturaLocalizacao;
}): void {
  const vNorm = args.viatura.trim().toLowerCase();
  if (!vNorm) return;
  const resolvedSet = readResolvedIssueKeySet();

  for (const { key } of CHECKLIST_ITEMS) {
    if (args.checklist[key] !== "Alterações") continue;
    for (const ins of args.inspections) {
      if (ins.viatura.trim().toLowerCase() !== vNorm) continue;
      if (ins.checklist[key] !== "Alterações") continue;
      const rk = `${ins.id}:${key}`;
      if (resolvedSet.has(rk)) continue;
      appendResolvedIssue(ins.id, key);
      resolvedSet.add(rk);
    }
  }

  const localizacaoEspecial =
    args.origemMobile === true &&
    (args.localizacaoViatura === "Na Oficina" || args.localizacaoViatura === "Destacada");
  if (!localizacaoEspecial) return;

  for (const ins of args.inspections) {
    if (ins.viatura.trim().toLowerCase() !== vNorm) continue;
    if (ins.origemMobile !== true) continue;
    if (ins.localizacaoViatura !== "Na Oficina" && ins.localizacaoViatura !== "Destacada") continue;
    const rk = `${ins.id}:outros`;
    if (resolvedSet.has(rk)) continue;
    appendResolvedIssue(ins.id, "outros");
    resolvedSet.add(rk);
  }
}

/**
 * Viaturas para o nome exibido na escala, mesmo quando difere do texto do vínculo (ex.: posto + nome).
 */
export function resolveViaturasParaMotoristaEscala(
  escalaMotorista: string,
  viaturasPorMotorista: ReadonlyMap<string, string[]>,
): string[] {
  const nk = normalizeDriverKey(escalaMotorista);
  if (!nk) return [];
  const direct = viaturasPorMotorista.get(nk);
  if (direct && direct.length > 0) return direct;

  const matchedKeys: string[] = [];
  for (const assignNk of viaturasPorMotorista.keys()) {
    const placas = viaturasPorMotorista.get(assignNk);
    if (!placas?.length) continue;
    if (motoristaKeysMatchForVistoria(nk, assignNk)) matchedKeys.push(assignNk);
  }
  if (matchedKeys.length === 0) return [];
  const placasList = matchedKeys.flatMap((k) => viaturasPorMotorista.get(k) ?? []);
  return [...new Set(placasList.map((p) => p.trim()).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b, "pt-BR"),
  );
}

/**
 * Viaturas a vistoriar no dia, com troca por X no Detalhe:
 * - sem substituição: só as viaturas próprias do vínculo;
 * - se é o substituto (`toMotorista`): **só** as viaturas de quem ficou com X
 *   (as próprias são ignoradas nesse dia). Vínculos permanentes não mudam.
 */
export function resolveViaturasParaMotoristaEscalaNoDia(
  escalaMotorista: string,
  viaturasPorMotorista: ReadonlyMap<string, string[]>,
  substituicoesDoDia: readonly { fromMotorista: string; toMotorista: string }[] | null | undefined,
): string[] {
  const own = resolveViaturasParaMotoristaEscala(escalaMotorista, viaturasPorMotorista);
  if (!substituicoesDoDia?.length) return own;
  const toKey = normalizeDriverKey(escalaMotorista);
  if (!toKey) return own;

  const fromPlacas: string[] = [];
  let isSubstituto = false;
  for (const sub of substituicoesDoDia) {
    const subToKey = normalizeDriverKey(sub.toMotorista);
    if (!subToKey) continue;
    const mesmo =
      subToKey === toKey || motoristaKeysMatchForVistoria(toKey, subToKey);
    if (!mesmo) continue;
    isSubstituto = true;
    fromPlacas.push(...resolveViaturasParaMotoristaEscala(sub.fromMotorista, viaturasPorMotorista));
  }
  if (!isSubstituto) return own;
  return [...new Set(fromPlacas.map((p) => p.trim()).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b, "pt-BR"),
  );
}

export function readVistoriaAssignments(): VistoriaAssignment[] {
  ensureVistoriaCloudStateSyncStarted();
  const parsed = getVistoriaCloudState().assignments;
  if (!Array.isArray(parsed)) return [];
  return parsed.filter((item) => item && item.motorista && item.viatura);
}

function mapStoredInspectionItem(item: VistoriaInspection): VistoriaInspection {
  const localizacaoViatura = migrateLocalizacaoViaturaFromStorage(
    item as { localizacaoViatura?: unknown; viaturaNaOficina?: unknown },
  );
  const createdAtMs = Number((item as { createdAt?: unknown }).createdAt);
  const createdAtSafe = Number.isFinite(createdAtMs) ? createdAtMs : Date.now();
  const meta = item as {
    vistoriaAdministrativa?: unknown;
    rubricaAdministrativa?: unknown;
    rubrica?: unknown;
    origemMobile?: unknown;
    origemOcorrencia?: unknown;
    prefillSourceInspectionId?: unknown;
    prefillMotorista?: unknown;
    prefillInspectionDate?: unknown;
    itensAlteradosAdministracao?: unknown;
    observacaoSegmentacaoAdmin?: unknown;
  };
  const observacaoSegmentacaoAdmin = (() => {
    const o = meta.observacaoSegmentacaoAdmin;
    if (!o || typeof o !== "object") return undefined;
    const out: Partial<Record<ChecklistKey, { plain: string; italic: string }>> = {};
    for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
      if (!isChecklistKey(k)) continue;
      const seg = v as { plain?: unknown; italic?: unknown };
      out[k] = {
        plain: typeof seg.plain === "string" ? seg.plain : "",
        italic: typeof seg.italic === "string" ? seg.italic : "",
      };
    }
    return Object.keys(out).length ? out : undefined;
  })();
  const itensAlteradosAdministracao = (() => {
    const arr = meta.itensAlteradosAdministracao;
    if (!Array.isArray(arr)) return undefined;
    const keys = arr.filter(isChecklistKey);
    return keys.length ? keys : undefined;
  })();
  return {
    id: String((item as { id?: unknown }).id ?? ""),
    motorista: String((item as { motorista?: unknown }).motorista ?? ""),
    viatura: String((item as { viatura?: unknown }).viatura ?? ""),
    inspectionDate:
      typeof item.inspectionDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(item.inspectionDate)
        ? item.inspectionDate
        : isoDateFromDate(new Date(createdAtSafe)),
    localizacaoViatura,
    checklist: { ...emptyChecklist(), ...(item.checklist ?? {}) },
    checklistNotes: { ...emptyChecklistNotes(), ...(item.checklistNotes ?? {}) },
    createdAt: createdAtSafe,
    rubrica: typeof meta.rubrica === "string" ? meta.rubrica : undefined,
    vistoriaAdministrativa: meta.vistoriaAdministrativa === true ? true : undefined,
    rubricaAdministrativa:
      typeof meta.rubricaAdministrativa === "string" ? meta.rubricaAdministrativa : undefined,
    origemMobile: meta.origemMobile === true ? true : undefined,
    origemOcorrencia: meta.origemOcorrencia === true ? true : undefined,
    prefillSourceInspectionId:
      typeof meta.prefillSourceInspectionId === "string" ? meta.prefillSourceInspectionId : undefined,
    prefillMotorista: typeof meta.prefillMotorista === "string" ? meta.prefillMotorista : undefined,
    prefillInspectionDate:
      typeof meta.prefillInspectionDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(meta.prefillInspectionDate)
        ? meta.prefillInspectionDate
        : undefined,
    itensAlteradosAdministracao,
    observacaoSegmentacaoAdmin,
  };
}

/** Extrai `inspections` de backup completo, doc `vistoria` ou JSON mínimo `{ inspections }`. */
export function extractInspectionsArrayFromUnknownBackupRoot(root: unknown): unknown[] {
  if (!root || typeof root !== "object") return [];
  const o = root as Record<string, unknown>;
  if (Array.isArray(o.inspections)) return o.inspections;
  const vistoriaDirect = o.vistoria;
  if (vistoriaDirect && typeof vistoriaDirect === "object") {
    const a = (vistoriaDirect as Record<string, unknown>).inspections;
    if (Array.isArray(a)) return a;
  }
  const sot = o.sotState;
  if (sot && typeof sot === "object") {
    const vis = (sot as Record<string, unknown>).vistoria;
    if (vis && typeof vis === "object") {
      const a = (vis as Record<string, unknown>).inspections;
      if (Array.isArray(a)) return a;
    }
  }
  return [];
}

/** Valida campos mínimos para gravar uma vistoria importada. */
export function sanitizeVistoriaInspectionImport(item: unknown): VistoriaInspection | null {
  if (!item || typeof item !== "object") return null;
  const row = item as VistoriaInspection;
  if (typeof row.motorista !== "string" || typeof row.viatura !== "string") return null;
  const mapped = mapStoredInspectionItem(row);
  if (!mapped.id.trim() || !mapped.motorista.trim() || !mapped.viatura.trim()) return null;
  return mapped;
}

export function normalizeImportedVistoriaInspectionsList(rawList: unknown[]): VistoriaInspection[] {
  const out: VistoriaInspection[] = [];
  for (const row of rawList) {
    const one = sanitizeVistoriaInspectionImport(row);
    if (one) out.push(one);
  }
  return out;
}

export function parseVistoriaInspectionsFromBackupJsonText(jsonText: string): VistoriaInspection[] {
  const parsed: unknown = JSON.parse(jsonText);
  const raw = extractInspectionsArrayFromUnknownBackupRoot(parsed);
  return normalizeImportedVistoriaInspectionsList(raw);
}

export function mergeVistoriaInspectionsById(
  prev: readonly VistoriaInspection[],
  imported: readonly VistoriaInspection[],
): VistoriaInspection[] {
  const byId = new Map<string, VistoriaInspection>();
  for (const i of prev) byId.set(i.id, i);
  for (const i of imported) byId.set(i.id, i);
  return [...byId.values()].sort((a, b) => a.createdAt - b.createdAt);
}

export function readVistoriaInspections(): VistoriaInspection[] {
  ensureVistoriaCloudStateSyncStarted();
  try {
    const parsed = getVistoriaCloudState().inspections as VistoriaInspection[];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => item && typeof item.motorista === "string" && typeof item.viatura === "string")
      .map((item) => mapStoredInspectionItem(item as VistoriaInspection));
  } catch {
    return [];
  }
}

function notifyVistoriaInspectionsChanged(): void {
  try {
    window.dispatchEvent(new Event("sot-vistoria-inspections-changed"));
  } catch {
    /* ignore */
  }
}

/** Acrescenta uma vistoria (ex.: vista mobile) mantendo o mesmo formato que o desktop grava em massa. */
export async function appendVistoriaInspection(inspection: VistoriaInspection): Promise<void> {
  ensureVistoriaCloudStateSyncStarted();
  if (!isVistoriaCloudStateHydrated()) {
    throw new Error("Vistoria cloud state not hydrated yet.");
  }
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    throw new Error("Vistoria save requires online Firebase connection.");
  }
  await updateVistoriaCloudState((state) => ({ ...state, inspections: [...state.inspections, inspection] }));
  notifyVistoriaInspectionsChanged();
}

export function newVistoriaInspectionId(): string {
  return `vi-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

/**
 * Cria uma vistoria a partir de ocorrência com VTR: só o item de sinistro em «Alterações»,
 * com observação, rubrica e nome de quem preencheu; restantes itens em OK.
 */
export async function appendVistoriaInspectionFromOcorrenciaVtr(args: {
  motorista: string;
  viatura: string;
  /** yyyy-mm-dd */
  inspectionDateIso: string;
  checklistKey: ChecklistKey;
  observacao: string;
  rubricaDataUrl: string;
  /**
   * Quando true, a vistoria gravada é só a alteração (passagem/ocorrência de saída) e não
   * conta como a vistoria completa do dia do motorista. Padrão: false (comportamento antigo).
   */
  apenasAlteracao?: boolean;
}): Promise<string> {
  const motorista = args.motorista.trim();
  const viatura = args.viatura.trim();
  const inspectionDate = args.inspectionDateIso.trim();
  const observacao = args.observacao.trim();
  const rubricaDataUrl = args.rubricaDataUrl.trim();
  if (!motorista || !viatura || !inspectionDate || !observacao) {
    throw new Error("Dados incompletos para gravar vistoria a partir da ocorrência.");
  }
  if (!isChecklistKey(args.checklistKey)) {
    throw new Error("Tipo de sinistro inválido.");
  }

  ensureVistoriaCloudStateSyncStarted();
  if (!isVistoriaCloudStateHydrated()) {
    throw new Error("A sincronização de vistoria ainda está a carregar. Aguarde e tente novamente.");
  }
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    throw new Error("Sem conexão: a vistoria grava apenas com internet.");
  }

  const id = newVistoriaInspectionId();
  const checklist = checklistComOkPorDefeito(emptyChecklist());
  checklist[args.checklistKey] = "Alterações";
  const checklistNotes = emptyChecklistNotes();
  checklistNotes[args.checklistKey] = observacao;

  let rubricaStored = rubricaDataUrl || undefined;
  if (rubricaDataUrl) {
    try {
      const { saveVistoriaRubricaByInspectionId } = await import("./firebase/vistoriaRubricaFirestore");
      const { buildVistoriaRubricaRef } = await import("./rubricaDrawing");
      await saveVistoriaRubricaByInspectionId({
        inspectionId: id,
        kind: "comum",
        dataUrl: rubricaDataUrl,
      });
      rubricaStored = buildVistoriaRubricaRef(id, "comum");
    } catch (e) {
      console.warn("[SOT] Rubrica da ocorrência VTR: fallback inline após falha no storage:", e);
      rubricaStored = rubricaDataUrl;
    }
  }

  const inspection: VistoriaInspection = {
    id,
    motorista,
    viatura,
    inspectionDate,
    localizacaoViatura: "A Bordo",
    checklist,
    checklistNotes,
    createdAt: Date.now(),
    rubrica: rubricaStored,
    origemMobile: true,
    ...(args.apenasAlteracao ? { origemOcorrencia: true } : {}),
  };

  await appendVistoriaInspection(inspection);
  return id;
}
