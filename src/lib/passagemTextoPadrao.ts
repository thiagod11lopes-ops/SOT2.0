import { PASSAGEM_SERVICO_SEM_OCORRENCIA_TEXTO } from "./passagemServico";

/** Texto padrão de fábrica (passagem sem ocorrência). */
export const PASSAGEM_TEXTO_PADRAO_DEFAULT = PASSAGEM_SERVICO_SEM_OCORRENCIA_TEXTO;

export function normalizePassagemTextoPadrao(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.trim();
}

/** Resolve o texto efetivo: valor guardado ou o padrão de fábrica. */
export function resolvePassagemTextoPadrao(stored: string | null | undefined): string {
  const t = (stored ?? "").trim();
  return t.length > 0 ? t : PASSAGEM_TEXTO_PADRAO_DEFAULT;
}
