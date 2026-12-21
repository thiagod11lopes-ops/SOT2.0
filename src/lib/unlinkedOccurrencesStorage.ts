import { idbGetJson, idbSetJson } from "./indexedDb";
import {
  isPassagemRubricaRef,
  isRubricaImageDataUrl,
} from "./rubricaDrawing";
import {
  passagemRubricaStorageIdForPassagem,
  passagemRubricaStorageIdForRecebimento,
  savePassagemRubricaByStorageId,
} from "./firebase/passagemRubricaFirestore";
import { normalizeDriverKey } from "./vistoriaInspectionShared";
import type {
  PassagemRecebimentoRubrica,
  UnlinkedDepartureOccurrence,
  UnlinkedOccurrencesDoc,
} from "../types/unlinkedOccurrence";

const IDB_KEY = "sot-unlinked-occurrences-v1";

function normalizeRubricasRecebimento(raw: unknown): PassagemRecebimentoRubrica[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const out: PassagemRecebimentoRubrica[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const o = entry as Partial<PassagemRecebimentoRubrica>;
    const motorista = typeof o.motorista === "string" ? o.motorista.trim() : "";
    const rubrica = typeof o.rubrica === "string" ? o.rubrica.trim() : "";
    if (!motorista || !rubrica) continue;
    const observacao =
      typeof o.observacao === "string" && o.observacao.trim() ? o.observacao.trim() : undefined;
    out.push({
      motorista,
      rubrica,
      createdAt: typeof o.createdAt === "number" && Number.isFinite(o.createdAt) ? o.createdAt : Date.now(),
      ...(observacao ? { observacao } : {}),
      ...(o.semPassagem === true ? { semPassagem: true } : {}),
    });
  }
  return out.length > 0 ? out : undefined;
}

export function normalizeUnlinkedOccurrencesDoc(raw: unknown): UnlinkedOccurrencesDoc {
  if (!raw || typeof raw !== "object") return { items: [] };
  const itemsRaw = (raw as UnlinkedOccurrencesDoc).items;
  if (!Array.isArray(itemsRaw)) return { items: [] };
  const items: UnlinkedDepartureOccurrence[] = [];
  for (const entry of itemsRaw) {
    if (!entry || typeof entry !== "object") continue;
    const o = entry as Partial<UnlinkedDepartureOccurrence>;
    const texto = typeof o.texto === "string" ? o.texto.trim() : "";
    const rubrica = typeof o.rubrica === "string" ? o.rubrica.trim() : "";
    const motorista = typeof o.motorista === "string" ? o.motorista.trim() : "";
    const placa = typeof o.placa === "string" ? o.placa.trim() : "";
    const checklistKey = typeof o.checklistKey === "string" ? o.checklistKey.trim() : "";
    const vistoriaInspectionId =
      typeof o.vistoriaInspectionId === "string" ? o.vistoriaInspectionId.trim() : "";
    const dataSaidaFixed = typeof o.dataSaida === "string" ? o.dataSaida.trim() : "";
    if (!texto || !dataSaidaFixed) continue;
    if (o.tipo !== "Administrativa" && o.tipo !== "Ambulância") continue;
    const rubricasRecebimento = normalizeRubricasRecebimento(o.rubricasRecebimento);
    items.push({
      id: typeof o.id === "string" && o.id.trim() ? o.id : `uo-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      dataSaida: dataSaidaFixed,
      tipo: o.tipo,
      texto,
      rubrica,
      motorista: motorista || undefined,
      placa: placa || undefined,
      checklistKey: checklistKey || undefined,
      vistoriaInspectionId: vistoriaInspectionId || undefined,
      createdAt: typeof o.createdAt === "number" && Number.isFinite(o.createdAt) ? o.createdAt : Date.now(),
      ...(rubricasRecebimento ? { rubricasRecebimento } : {}),
    });
  }
  return { items };
}

export async function loadUnlinkedOccurrencesFromIdb(): Promise<UnlinkedOccurrencesDoc> {
  const raw = await idbGetJson<unknown>(IDB_KEY);
  return normalizeUnlinkedOccurrencesDoc(raw);
}

export async function saveUnlinkedOccurrencesToIdb(doc: UnlinkedOccurrencesDoc): Promise<void> {
  await idbSetJson(IDB_KEY, doc);
}

export function newUnlinkedOccurrenceId(): string {
  return `uo-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function mergeRecebimentoRubricas(
  a: readonly PassagemRecebimentoRubrica[] | undefined,
  b: readonly PassagemRecebimentoRubrica[] | undefined,
): PassagemRecebimentoRubrica[] | undefined {
  const byKey = new Map<string, PassagemRecebimentoRubrica>();
  for (const list of [a ?? [], b ?? []]) {
    for (const r of list) {
      const key = normalizeDriverKey(r.motorista) || r.motorista.trim().toLowerCase();
      if (!key) continue;
      const prev = byKey.get(key);
      if (!prev || (r.createdAt || 0) >= (prev.createdAt || 0)) {
        byKey.set(key, r);
      }
    }
  }
  const out = [...byKey.values()];
  return out.length > 0 ? out : undefined;
}

function mergeUnlinkedOccurrenceItem(
  a: UnlinkedDepartureOccurrence,
  b: UnlinkedDepartureOccurrence,
): UnlinkedDepartureOccurrence {
  const newer = (b.createdAt || 0) >= (a.createdAt || 0) ? b : a;
  const older = newer === b ? a : b;
  const rubricasRecebimento = mergeRecebimentoRubricas(a.rubricasRecebimento, b.rubricasRecebimento);
  const rubrica =
    (isRubricaImageDataUrl(newer.rubrica) || isPassagemRubricaRef(newer.rubrica)
      ? newer.rubrica
      : older.rubrica) || newer.rubrica || older.rubrica;
  return {
    ...older,
    ...newer,
    rubrica,
    motorista: newer.motorista || older.motorista,
    placa: newer.placa || older.placa,
    checklistKey: newer.checklistKey || older.checklistKey,
    vistoriaInspectionId: newer.vistoriaInspectionId || older.vistoriaInspectionId,
    texto: (newer.texto || "").trim() || older.texto,
    createdAt: Math.max(a.createdAt || 0, b.createdAt || 0),
    ...(rubricasRecebimento ? { rubricasRecebimento } : {}),
  };
}

/**
 * Merge a 3 vias para o doc de ocorrências/passagens:
 * - ids removidos localmente (estavam em base e sumiram em local) saem do resultado
 * - ids novos no servidor ou no local entram
 * - ids comuns unem campos e rubricas de recebimento por motorista
 */
export function mergeUnlinkedOccurrencesDocs(
  base: unknown,
  server: unknown,
  local: unknown,
): UnlinkedOccurrencesDoc {
  const baseDoc = normalizeUnlinkedOccurrencesDoc(base);
  const serverDoc = normalizeUnlinkedOccurrencesDoc(server);
  const localDoc = normalizeUnlinkedOccurrencesDoc(local);

  const baseIds = new Set(baseDoc.items.map((i) => i.id));
  const localIds = new Set(localDoc.items.map((i) => i.id));
  const removedLocally = new Set([...baseIds].filter((id) => !localIds.has(id)));

  const byId = new Map<string, UnlinkedDepartureOccurrence>();
  for (const item of serverDoc.items) {
    if (removedLocally.has(item.id)) continue;
    byId.set(item.id, item);
  }
  for (const item of localDoc.items) {
    const prev = byId.get(item.id);
    byId.set(item.id, prev ? mergeUnlinkedOccurrenceItem(prev, item) : item);
  }

  return normalizeUnlinkedOccurrencesDoc({
    items: [...byId.values()].sort((a, b) => a.createdAt - b.createdAt),
  });
}

/**
 * Move PNGs embutidos para docs Firestore separados e deixa só referências no doc principal.
 * Necessário: o doc `ocorrenciasDesvinculadas` já ultrapassava o limite de 1 MB.
 * Reutiliza upload quando a mesma data URL aparece em várias passagens (ex.: 1 recebimento → N itens).
 */
export async function externalizeInlineRubricasInUnlinkedDoc(
  doc: UnlinkedOccurrencesDoc,
): Promise<UnlinkedOccurrencesDoc> {
  /** dataUrl → ref já gravada nesta passagem de externalização. */
  const uploadedByDataUrl = new Map<string, string>();

  async function externalizeOne(storageId: string, dataUrl: string): Promise<string> {
    const cached = uploadedByDataUrl.get(dataUrl);
    if (cached) return cached;
    const ref = (await savePassagemRubricaByStorageId({ storageId, dataUrl })) || dataUrl;
    if (ref !== dataUrl) uploadedByDataUrl.set(dataUrl, ref);
    return ref;
  }

  const items: UnlinkedDepartureOccurrence[] = [];
  for (const item of doc.items) {
    let rubrica = (item.rubrica ?? "").trim();
    if (isRubricaImageDataUrl(rubrica)) {
      rubrica = await externalizeOne(passagemRubricaStorageIdForPassagem(item.id), rubrica);
    }

    let rubricasRecebimento = item.rubricasRecebimento;
    if (rubricasRecebimento && rubricasRecebimento.length > 0) {
      const nextRecv: PassagemRecebimentoRubrica[] = [];
      for (const r of rubricasRecebimento) {
        let rr = (r.rubrica ?? "").trim();
        if (isRubricaImageDataUrl(rr)) {
          const storageId = passagemRubricaStorageIdForRecebimento({
            dataSaidaPtBr: item.dataSaida,
            motorista: r.motorista,
          });
          rr = await externalizeOne(storageId, rr);
        }
        nextRecv.push({ ...r, rubrica: rr });
      }
      rubricasRecebimento = nextRecv;
    }

    items.push({
      ...item,
      rubrica,
      ...(rubricasRecebimento && rubricasRecebimento.length > 0 ? { rubricasRecebimento } : {}),
    });
  }
  return { items };
}
