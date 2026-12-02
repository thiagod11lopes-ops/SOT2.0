import { idbGetJson, idbSetJson } from "./indexedDb";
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
