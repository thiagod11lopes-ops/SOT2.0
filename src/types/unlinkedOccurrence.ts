import type { DepartureType } from "./departure";

/** Rubrica de um motorista que confirma o recebimento da passagem. */
export type PassagemRecebimentoRubrica = {
  motorista: string;
  rubrica: string;
  createdAt: number;
  /** Observações registadas no recebimento (seguem na passagem do dia seguinte). */
  observacao?: string;
};

export type UnlinkedDepartureOccurrence = {
  id: string;
  dataSaida: string;
  tipo: DepartureType;
  texto: string;
  rubrica: string;
  createdAt: number;
  /** Motorista logado no mobile ao registrar (quando disponível). */
  motorista?: string;
  /**
   * Placa da VTR quando a ocorrência cita viatura mas não está ligada a uma saída
   * (ex.: «Ocorrências com VTR» no mobile).
   */
  placa?: string;
  /** Confirmações de recebimento (motoristas que entram). */
  rubricasRecebimento?: PassagemRecebimentoRubrica[];
};

export type UnlinkedOccurrencesDoc = {
  items: UnlinkedDepartureOccurrence[];
};

export const NAO_VINCULAR_PLACA_VALUE = "__nao_vincular_placa__";
