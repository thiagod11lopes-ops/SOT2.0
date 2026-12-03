import type { DepartureRecord } from "../types/departure";
import type { UnlinkedDepartureOccurrence } from "../types/unlinkedOccurrence";
import { isRubricaImageDataUrl } from "./rubricaDrawing";
import { normalizeDriverKey } from "./vistoriaInspectionShared";

type RubricaCandidate = { createdAt: number; dataUrl: string };

function pushCandidate(out: RubricaCandidate[], createdAt: number, rubrica: string | undefined) {
  const dataUrl = (rubrica ?? "").trim();
  if (!isRubricaImageDataUrl(dataUrl)) return;
  out.push({
    createdAt: Number.isFinite(createdAt) ? createdAt : 0,
    dataUrl,
  });
}

function motoristaFieldMatches(field: string, alvoKey: string): boolean {
  return field
    .split(/[;,/]+/)
    .map((x) => x.trim())
    .filter(Boolean)
    .some((n) => normalizeDriverKey(n) === alvoKey);
}

/**
 * Última rubrica digital conhecida do motorista (saídas, ocorrências e passagem/recebimento).
 * Usada pelo superutilizador Thiago Lopes ao confirmar processos em nome de outro motorista.
 */
export function findLatestRubricaDataUrlForMotorista(args: {
  motorista: string;
  departures?: readonly DepartureRecord[];
  unlinkedOccurrences?: readonly UnlinkedDepartureOccurrence[];
}): string | null {
  const alvoKey = normalizeDriverKey(args.motorista);
  if (!alvoKey) return null;
  const candidates: RubricaCandidate[] = [];

  for (const d of args.departures ?? []) {
    if (!motoristaFieldMatches(d.motoristas ?? "", alvoKey)) continue;
    const stamp = Math.max(Number(d.updatedAt ?? 0) || 0, Number(d.createdAt ?? 0) || 0);
    pushCandidate(candidates, stamp, d.rubrica);
    pushCandidate(candidates, stamp, d.ocorrenciasRubrica);
  }

  for (const u of args.unlinkedOccurrences ?? []) {
    const stamp = Number(u.createdAt ?? 0) || 0;
    if (normalizeDriverKey(u.motorista ?? "") === alvoKey) {
      pushCandidate(candidates, stamp, u.rubrica);
    }
    for (const r of u.rubricasRecebimento ?? []) {
      if (normalizeDriverKey(r.motorista ?? "") !== alvoKey) continue;
      pushCandidate(candidates, Number(r.createdAt ?? 0) || stamp, r.rubrica);
    }
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.createdAt - a.createdAt);
  return candidates[0]?.dataUrl ?? null;
}
