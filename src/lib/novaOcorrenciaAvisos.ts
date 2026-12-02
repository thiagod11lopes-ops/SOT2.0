import {
  CHECKLIST_ITEMS,
  type ChecklistKey,
  type VistoriaInspection,
} from "./vistoriaInspectionShared";
import type { IssueControl } from "./vistoriaCloudState";

export const NOVA_OCORRENCIA_AVISOS_IDB_KEY = "sot-nova-ocorrencia-avisos-v1";

export type NovaOcorrenciaAvisoSource =
  | "passagem_com_ocorrencia"
  | "passagem_observacao_recebimento"
  | "ocorrencia_vtr"
  | "ocorrencia_desvinculada";

export type NovaOcorrenciaAviso = {
  id: string;
  description: string;
  /** Placa quando a ocorrência está ligada a uma VTR. */
  placa: string;
  source: NovaOcorrenciaAvisoSource;
  /** Id da ocorrência / passagem de origem (uo-… ou id da saída). */
  sourceId: string;
  createdAt: number;
  /** Aceite / cancelado na aba Ocorrências (ícone Aceitar). */
  dismissed: boolean;
  /** Nome de guerra de quem aceitou (mesma marca das edições de saída). */
  aceitouPorLogin: string;
  aceitouEm: number;
};

export type NovaOcorrenciaAvisosDoc = {
  items: NovaOcorrenciaAviso[];
};

export function newNovaOcorrenciaAvisoId(): string {
  return `noa-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function normalizeNovaOcorrenciaAvisosDoc(raw: unknown): NovaOcorrenciaAvisosDoc {
  if (!raw || typeof raw !== "object") return { items: [] };
  const itemsRaw = (raw as { items?: unknown }).items;
  if (!Array.isArray(itemsRaw)) return { items: [] };
  const items: NovaOcorrenciaAviso[] = [];
  for (const entry of itemsRaw) {
    if (!entry || typeof entry !== "object") continue;
    const o = entry as Record<string, unknown>;
    const description = typeof o.description === "string" ? o.description.trim() : "";
    if (!description) continue;
    const id =
      typeof o.id === "string" && o.id.trim()
        ? o.id.trim()
        : newNovaOcorrenciaAvisoId();
    const sourceId = typeof o.sourceId === "string" ? o.sourceId.trim() : "";
    const source =
      o.source === "passagem_com_ocorrencia" ||
      o.source === "passagem_observacao_recebimento" ||
      o.source === "ocorrencia_vtr" ||
      o.source === "ocorrencia_desvinculada"
        ? o.source
        : "ocorrencia_desvinculada";
    const aceitouPorLogin =
      typeof o.aceitouPorLogin === "string" ? o.aceitouPorLogin.trim() : "";
    const aceitouEm =
      typeof o.aceitouEm === "number" && Number.isFinite(o.aceitouEm) ? o.aceitouEm : 0;
    items.push({
      id,
      description,
      placa: typeof o.placa === "string" ? o.placa.trim() : "",
      source,
      sourceId,
      createdAt:
        typeof o.createdAt === "number" && Number.isFinite(o.createdAt) ? o.createdAt : Date.now(),
      dismissed: o.dismissed === true || Boolean(aceitouPorLogin),
      aceitouPorLogin,
      aceitouEm,
    });
  }
  items.sort((a, b) => b.createdAt - a.createdAt);
  return { items };
}

/** Resolve o aviso ligado a uma linha da aba Ocorrências (por id, sourceId ou descrição). */
export function findAvisoForOccurrence(
  doc: NovaOcorrenciaAvisosDoc,
  args: { id: string; description: string; isAvisoPendente?: boolean },
): NovaOcorrenciaAviso | null {
  const id = args.id.trim();
  if (!id) return null;
  if (args.isAvisoPendente) {
    return doc.items.find((a) => a.id === id) ?? null;
  }
  const bySource = doc.items.find((a) => a.sourceId && a.sourceId === id);
  if (bySource) return bySource;
  const desc = args.description.trim().toLowerCase();
  if (!desc) return null;
  return doc.items.find((a) => a.description.trim().toLowerCase() === desc) ?? null;
}

/** Nome de guerra de quem aceitou (se já houver aceite). */
export function aceitouPorLoginForOccurrence(
  doc: NovaOcorrenciaAvisosDoc,
  args: { id: string; description: string; isAvisoPendente?: boolean },
): string {
  const aviso = findAvisoForOccurrence(doc, args);
  return (aviso?.aceitouPorLogin ?? "").trim();
}

export function listAvisosPendentes(doc: NovaOcorrenciaAvisosDoc): NovaOcorrenciaAviso[] {
  return doc.items.filter((a) => !a.dismissed);
}

export function ultimoAvisoPendente(doc: NovaOcorrenciaAvisosDoc): NovaOcorrenciaAviso | null {
  const pendentes = listAvisosPendentes(doc);
  return pendentes[0] ?? null;
}

export function listAvisosPendentesPorPlaca(
  doc: NovaOcorrenciaAvisosDoc,
  placa: string,
): NovaOcorrenciaAviso[] {
  const alvo = placa.trim().toLowerCase();
  if (!alvo) return [];
  return listAvisosPendentes(doc).filter((a) => a.placa.trim().toLowerCase() === alvo);
}

export type MarcarEstadoViaturaItem = {
  inspectionId: string;
  itemKey: ChecklistKey;
  itemLabel: string;
  viatura: string;
  inspectionDate: string;
  observacao: string;
};

/**
 * Itens de Estado das Viaturas com checklist «Alterações» e MARCAR activo
 * (predefinição: marcado se não existir controlo).
 */
export function listMarcarEstadoViaturaPorPlaca(
  inspections: readonly VistoriaInspection[],
  issueControls: readonly IssueControl[],
  placa: string,
): MarcarEstadoViaturaItem[] {
  const alvo = placa.trim().toLowerCase();
  if (!alvo) return [];
  const controlMap = new Map<string, IssueControl>();
  for (const c of issueControls) {
    controlMap.set(`${c.inspectionId}:${c.itemKey}`, c);
  }
  const createdAtSafe = (ins: VistoriaInspection): number => {
    const n = Number(ins.createdAt);
    if (Number.isFinite(n) && n > 0) return n;
    return 0;
  };
  const sorted = [...inspections].sort((a, b) => createdAtSafe(b) - createdAtSafe(a));
  const latestByItem = new Map<string, MarcarEstadoViaturaItem>();
  for (const ins of sorted) {
    if (ins.viatura.trim().toLowerCase() !== alvo) continue;
    for (const item of CHECKLIST_ITEMS) {
      if (ins.checklist[item.key] !== "Alterações") continue;
      const mapKey = item.key;
      if (latestByItem.has(mapKey)) continue;
      const control = controlMap.get(`${ins.id}:${item.key}`);
      const problemMarked = control?.problemMarked ?? true;
      if (!problemMarked) continue;
      const note = String(ins.checklistNotes[item.key] ?? "").trim();
      const seg = ins.observacaoSegmentacaoAdmin?.[item.key];
      const obs =
        (seg && (String(seg.plain ?? "").trim() || String(seg.italic ?? "").trim())
          ? [seg.plain, seg.italic].filter(Boolean).join(" ")
          : note) || "sem observação";
      latestByItem.set(mapKey, {
        inspectionId: ins.id,
        itemKey: item.key,
        itemLabel: item.label,
        viatura: ins.viatura.trim(),
        inspectionDate: ins.inspectionDate,
        observacao: obs.trim(),
      });
    }
  }
  return [...latestByItem.values()].sort((a, b) => a.itemLabel.localeCompare(b.itemLabel, "pt-BR"));
}
