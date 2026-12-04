/**
 * Reduz o tamanho das rubricas (PNG data URL) antes de gravar na nuvem.
 * Mantém uma imagem por acto — só comprime, não deduplica.
 */

/** Largura máxima suficiente para PDF (~22 mm) e UI mobile. */
const MAX_W = 640;
/** Altura máxima (pad + faixa do nome). */
const MAX_H = 320;
/** Se já estiver abaixo disto, não vale a pena recomprimir. */
const SKIP_IF_CHARS_LE = 48_000;

function tryCanvasDataUrl(canvas: HTMLCanvasElement, type: string, quality?: number): string {
  try {
    const url = quality != null ? canvas.toDataURL(type, quality) : canvas.toDataURL(type);
    return url.startsWith("data:image/") ? url : "";
  } catch {
    return "";
  }
}

function pickSmallestDataUrl(candidates: readonly string[], fallback: string): string {
  let smallest = fallback;
  for (const c of candidates) {
    if (c && c.length < smallest.length) smallest = c;
  }
  return smallest;
}

function compressedCandidatesFromCanvas(canvas: HTMLCanvasElement): string[] {
  return [
    tryCanvasDataUrl(canvas, "image/png"),
    tryCanvasDataUrl(canvas, "image/jpeg", 0.72),
    tryCanvasDataUrl(canvas, "image/jpeg", 0.58),
    tryCanvasDataUrl(canvas, "image/jpeg", 0.48),
    tryCanvasDataUrl(canvas, "image/webp", 0.62),
  ].filter(Boolean);
}

function scaleToFit(srcW: number, srcH: number): { w: number; h: number } {
  const scale = Math.min(1, MAX_W / Math.max(1, srcW), MAX_H / Math.max(1, srcH));
  return {
    w: Math.max(1, Math.round(srcW * scale)),
    h: Math.max(1, Math.round(srcH * scale)),
  };
}

/**
 * Comprime a partir de um canvas já desenhado (síncrono — ideal no `getDataUrl` do pad).
 */
export function compressRubricaCanvasToDataUrl(source: HTMLCanvasElement): string {
  const { w: outW, h: outH } = scaleToFit(source.width, source.height);
  const canvas = document.createElement("canvas");
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext("2d");
  if (!ctx) return source.toDataURL("image/png");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, outW, outH);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, 0, 0, outW, outH);

  const png = tryCanvasDataUrl(canvas, "image/png") || source.toDataURL("image/png");
  return pickSmallestDataUrl(compressedCandidatesFromCanvas(canvas), png);
}

/**
 * Comprime uma data URL já existente (gravações Firestore / migração de PNGs embutidos).
 */
export async function optimizeRubricaDataUrl(dataUrl: string | undefined | null): Promise<string> {
  const src = String(dataUrl ?? "").trim();
  if (!src.startsWith("data:image/")) return src;
  if (src.length <= SKIP_IF_CHARS_LE) return src;
  if (typeof document === "undefined") return src;

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("Falha ao carregar rubrica para otimização."));
    el.src = src;
  });

  const { w: outW, h: outH } = scaleToFit(img.naturalWidth || img.width, img.naturalHeight || img.height);
  const canvas = document.createElement("canvas");
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext("2d");
  if (!ctx) return src;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, outW, outH);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, 0, 0, outW, outH);

  const compressed = pickSmallestDataUrl(compressedCandidatesFromCanvas(canvas), src);
  return compressed.length < src.length ? compressed : src;
}
