import type { DepartureType } from "./departure";

/** Rubrica de um motorista que confirma o recebimento da passagem. */
export type PassagemRecebimentoRubrica = {
  motorista: string;
  rubrica: string;
  createdAt: number;
  /** Observações registadas no recebimento (seguem na passagem do dia seguinte). */
  observacao?: string;
  /**
   * True quando o motorista recebeu o serviço com a ressalva de que a passagem
   * do plantão anterior ainda não tinha sido registada por todos.
   */
  semPassagem?: boolean;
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
  /**
   * Item do checklist de vistoria (sinistro) quando a ocorrência com VTR
   * também gera pendência em Situação das VTR / vistoria.
   */
  checklistKey?: string;
  /** Id da vistoria criada a partir desta ocorrência (quando aplicável). */
  vistoriaInspectionId?: string;
  /** Confirmações de recebimento (motoristas que entram). */
  rubricasRecebimento?: PassagemRecebimentoRubrica[];
};

export type UnlinkedOccurrencesDoc = {
  items: UnlinkedDepartureOccurrence[];
};

export const NAO_VINCULAR_PLACA_VALUE = "__nao_vincular_placa__";
