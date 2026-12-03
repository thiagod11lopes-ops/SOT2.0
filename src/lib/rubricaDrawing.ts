/** Rubrica guardada como imagem data URL (PNG/JPEG/WebP) após desenho manual no mobile. */
export function isRubricaImageDataUrl(value: string | undefined | null): boolean {
  const s = String(value ?? "").trim();
  return s.startsWith("data:image/");
}

export type VistoriaRubricaKind = "comum" | "administrativa";

const VISTORIA_RUBRICA_REF_PREFIX = "rubrica_ref:v1:";

export function buildVistoriaRubricaRef(inspectionId: string, kind: VistoriaRubricaKind): string {
  return `${VISTORIA_RUBRICA_REF_PREFIX}${kind}:${inspectionId.trim()}`;
}

export function parseVistoriaRubricaRef(
  value: string | undefined | null,
): { kind: VistoriaRubricaKind; inspectionId: string } | null {
  const s = String(value ?? "").trim();
  if (!s.startsWith(VISTORIA_RUBRICA_REF_PREFIX)) return null;
  const body = s.slice(VISTORIA_RUBRICA_REF_PREFIX.length);
  const sep = body.indexOf(":");
  if (sep <= 0) return null;
  const kindRaw = body.slice(0, sep);
  const inspectionId = body.slice(sep + 1).trim();
  if (!inspectionId) return null;
  if (kindRaw !== "comum" && kindRaw !== "administrativa") return null;
  return { kind: kindRaw, inspectionId };
}

/** Rubricas de passagem/recebimento fora do documento principal (evita limite 1 MB do Firestore). */
const PASSAGEM_RUBRICA_REF_PREFIX = "passagem_rubrica_ref:v1:";

export function buildPassagemRubricaRef(storageId: string): string {
  return `${PASSAGEM_RUBRICA_REF_PREFIX}${storageId.trim()}`;
}

export function parsePassagemRubricaRef(value: string | undefined | null): { storageId: string } | null {
  const s = String(value ?? "").trim();
  if (!s.startsWith(PASSAGEM_RUBRICA_REF_PREFIX)) return null;
  const storageId = s.slice(PASSAGEM_RUBRICA_REF_PREFIX.length).trim();
  if (!storageId) return null;
  return { storageId };
}

export function isPassagemRubricaRef(value: string | undefined | null): boolean {
  return parsePassagemRubricaRef(value) != null;
}

/** True se o valor é PNG embutido ou referência externa de rubrica. */
export function isStoredRubricaValue(value: string | undefined | null): boolean {
  const s = String(value ?? "").trim();
  if (!s) return false;
  return isRubricaImageDataUrl(s) || parseVistoriaRubricaRef(s) != null || parsePassagemRubricaRef(s) != null;
}
