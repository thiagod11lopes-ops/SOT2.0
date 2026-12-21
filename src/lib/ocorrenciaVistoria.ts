import { normalizeLegacyDateToPtBr, ptBrToIsoDate } from "./dateFormat";
import {
  appendVistoriaInspectionFromOcorrenciaVtr,
  CHECKLIST_ITEMS,
  type ChecklistKey,
} from "./vistoriaInspectionShared";

/** Rótulo do item do checklist (ex.: «Lanternagem Geral»). */
export function labelItemVistoria(key: ChecklistKey): string {
  return CHECKLIST_ITEMS.find((i) => i.key === key)?.label ?? key;
}

/**
 * Grava a alteração como vistoria feita pelo motorista (autor do registro), apenas com o item
 * escolhido em «Alterações». Não conta como a vistoria completa do dia.
 * Lança erro com mensagem amigável se não for possível gravar.
 */
export async function registrarAlteracaoVistoriaDoMotorista(args: {
  motorista: string;
  viatura: string;
  /** Data dd/mm/aaaa (ou legado) a que a alteração se refere. */
  dataPtBr: string;
  checklistKey: ChecklistKey;
  observacao: string;
  rubricaDataUrl: string;
}): Promise<string> {
  const iso = ptBrToIsoDate(normalizeLegacyDateToPtBr(args.dataPtBr.trim()));
  if (!iso) throw new Error("Data inválida para gravar na vistoria.");
  return appendVistoriaInspectionFromOcorrenciaVtr({
    motorista: args.motorista,
    viatura: args.viatura,
    inspectionDateIso: iso,
    checklistKey: args.checklistKey,
    observacao: args.observacao,
    rubricaDataUrl: args.rubricaDataUrl,
    apenasAlteracao: true,
  });
}
