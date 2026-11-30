import { normalizeLegacyDateToPtBr } from "./dateFormat";
import type { UnlinkedDepartureOccurrence } from "../types/unlinkedOccurrence";

/** Prefixo gravado no texto da ocorrência desvinculada de passagem de serviço. */
export const PASSAGEM_SERVICO_TEXTO_PREFIX = "[Passagem de serviço";

export const PASSAGEM_SERVICO_SEM_OCORRENCIA_TEXTO =
  "Passo o serviço sem anormalidades e sem ocorrências a registrar. O celular de serviço encontra-se operacional, com carga adequada e apto ao emprego. As viaturas sob minha responsabilidade foram vistoriadas e permanecem em condições de emprego, conforme a escala e as determinações vigentes.";

export function isPassagemServicoTexto(texto: string): boolean {
  return /^\s*\[Passagem de serviço/i.test(texto.trim());
}

/** Remove o prefixo `[Passagem de serviço — …]` para exibição no PDF. */
export function passagemServicoCorpoTexto(texto: string): string {
  return texto.replace(/^\s*\[Passagem de serviço[^\]]*\]\s*/i, "").trim();
}

/**
 * Passagens de serviço já registadas para o dia `dataSaidaPtBr` (dd/mm/aaaa),
 * tipo Ambulância — a data gravada é o dia «De» (PDF + assinaturas).
 */
export function listPassagensServicoDoDia(
  items: readonly UnlinkedDepartureOccurrence[],
  dataSaidaPtBr: string,
): UnlinkedDepartureOccurrence[] {
  const d = normalizeLegacyDateToPtBr(dataSaidaPtBr.trim());
  if (!d) return [];
  return items.filter(
    (i) =>
      i.tipo === "Ambulância" &&
      normalizeLegacyDateToPtBr(i.dataSaida) === d &&
      isPassagemServicoTexto(i.texto),
  );
}
