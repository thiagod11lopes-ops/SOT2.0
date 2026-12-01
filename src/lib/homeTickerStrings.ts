import {
  OLEO_ALERTA_DIAS_PRAZO,
  OLEO_ALERTA_KM_RESTANTES,
  rotuloStatusAtrasoTrocaOleo,
  type StatusTrocaOleo,
} from "./oilMaintenance";

/** Placa com prefixo “Viatura” (telão e card de troca de óleo). */
export function rotuloViaturaPlaca(placa: string): string {
  return `Viatura ${placa.trim()}`;
}

/** Alerta por intervalo de 6 meses (mesmo limiar do dashboard). */
export function fraseProximaTrocaOleoPorIntervaloTempo(st: StatusTrocaOleo): string | null {
  if (st.porPrazo) return rotuloStatusAtrasoTrocaOleo(false, true);
  const noPrazoSeisMeses =
    st.diasAtePrazo !== null && st.diasAtePrazo <= OLEO_ALERTA_DIAS_PRAZO;
  if (!noPrazoSeisMeses) return null;
  const dias = Math.max(0, st.diasAtePrazo!);
  if (dias === 1) return "Falta 1 dia para o vencimento do Óleo";
  return `Faltam ${dias} dias para o vencimento do Óleo`;
}

/**
 * Frase por quilometragem.
 * Com KM excedido (igual à coluna «KM Excedido» em Manutenções) usa o mesmo rótulo;
 * senão, alerta de aproximação (menos de OLEO_ALERTA_KM_RESTANTES km).
 */
export function fraseProximaTrocaOleoPorKmRodados(st: StatusTrocaOleo): string | null {
  if (!st.temRegistro) return null;
  if (st.porKm) return rotuloStatusAtrasoTrocaOleo(true, false);
  if (st.kmRestantes === null) return null;
  if (st.kmRestantes >= OLEO_ALERTA_KM_RESTANTES) return null;
  return `Faltam ${st.kmRestantes.toLocaleString("pt-BR")} km para troca de óleo`;
}

/**
 * Texto combinado (prazo, depois km). O card da home usa só a variante por km.
 */
export function fraseProximaTrocaOleo(st: StatusTrocaOleo): string {
  return fraseProximaTrocaOleoPorIntervaloTempo(st) ?? fraseProximaTrocaOleoPorKmRodados(st) ?? "—";
}
