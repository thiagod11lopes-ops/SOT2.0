import { collection, doc, getDoc, getDocs, getFirestore } from "firebase/firestore";
import { ensureFirebaseAuth } from "./auth";
import { getFirebaseApp, isFirebaseConfigured } from "./config";
import { SOT_STATE_DOC, setSotStateDocWithRetry, type SotStateDocId } from "./sotStateFirestore";
import { batchUpsertDepartures, deleteAllDepartureDocuments } from "./departuresFirestore";
import { normalizeDepartureRows } from "../normalizeDepartures";
import { idbGetJson, idbSetJson } from "../indexedDb";
import { CUSTOM_LOCATIONS_STORAGE_KEY } from "../customLocationsStorage";
import { loadDetalheServicoBundleFromIdb, normalizeDetalheServicoBundle } from "../detalheServicoBundle";
import {
  normalizeVistoriaCloudPayloadForFirestore,
  VISTORIA_LOCAL_SHADOW_STORAGE_KEY,
} from "../vistoriaCloudState";
import type { DepartureRecord } from "../../types/departure";
import {
  normalizeRastreamentoMotoristasPayload,
  persistRastreamentoMotoristasToLocalStorage,
  loadRastreamentoMotoristasFromLocalStorage,
} from "../driverTrackingConfig";
import { RDV_LOCAL_STORAGE_KEY } from "../relatorioDiarioViaturasStorage";
import {
  APPEARANCE_IDB_KEY,
  defaultAppearanceRecord,
  parseAppearanceRecord,
  writeAppearanceToLocalStorage,
  type AppearanceRecord,
} from "../appearanceStorage";

const DEPARTURES_IDB_KEY = "sot-departures-v1";
const CATALOG_IDB_KEY = "sot-catalog-items-v1";
const AVISOS_IDB_KEY = "sot-avisos-v1";
const LIMPEZA_IDB_KEY = "sot-limpeza-pendente-v1";
const OFICINA_IDB_KEY = "sot-oficina-v1";
const OIL_IDB_KEY = "sot-oil-maintenance-v1";
const ESCALA_IDB_KEY = "sot-escala-pao-v2";
const INTEGRANTES_IDB_KEY = "sot-escala-pao-integrantes-v1";
const MOTORISTA_PAO_IDB_KEY = "sot-motorista-pao-v1";
const REPORT_EMAIL_IDB_KEY = "sot_departures_report_email";
const PASSAGEM_TEXTO_PADRAO_IDB_KEY = "sot_passagem_texto_padrao";
const ALARM_DISMISS_IDB_KEY = "sot-alarm-dismiss-v2";
const DETALHE_SERVICO_IDB_KEY = "sot-detalhe-servico-bundle-v2";
const VIATURAS_INOPERANTES_IDB_KEY = "sot-viaturas-inoperantes-v1";

const IDB_READ_ALLOW_FIREBASE_ONLY = { allowWhenFirebaseOnlyOnline: true as const };

export type FirebaseFullBackup = {
  type: "sot_full_backup";
  version: 1;
  exportedAt: string;
  source: "firebase";
  projectId: string;
  departures: DepartureRecord[];
  sotState: Partial<Record<SotStateDocId, unknown>>;
};

export type BackupPreviewItem = {
  aba: string;
  descricao: string;
  quantidade: number;
};

function toDepartureRecord(id: string, data: Record<string, unknown>): DepartureRecord | null {
  const tipo = data.tipo;
  if (tipo !== "Administrativa" && tipo !== "Ambulância") return null;
  const createdAt = typeof data.createdAt === "number" ? data.createdAt : 0;
  return {
    id,
    createdAt,
    version: typeof data.version === "number" ? data.version : 0,
    updatedAt: typeof data.updatedAt === "number" ? data.updatedAt : createdAt,
    updatedBy: typeof data.updatedBy === "string" ? data.updatedBy : "",
    tipo,
    dataPedido: String(data.dataPedido ?? ""),
    horaPedido: String(data.horaPedido ?? ""),
    dataSaida: String(data.dataSaida ?? ""),
    horaSaida: String(data.horaSaida ?? ""),
    setor: String(data.setor ?? ""),
    ramal: String(data.ramal ?? ""),
    objetivoSaida: String(data.objetivoSaida ?? ""),
    numeroPassageiros: String(data.numeroPassageiros ?? ""),
    responsavelPedido: String(data.responsavelPedido ?? ""),
    om: String(data.om ?? ""),
    viaturas: String(data.viaturas ?? ""),
    motoristas: String(data.motoristas ?? ""),
    hospitalDestino: String(data.hospitalDestino ?? ""),
    tipoSaidaInterHospitalar: data.tipoSaidaInterHospitalar === true,
    tipoSaidaAlta: data.tipoSaidaAlta === true,
    tipoSaidaOutros: data.tipoSaidaOutros === true,
    kmSaida: String(data.kmSaida ?? ""),
    kmChegada: String(data.kmChegada ?? ""),
    chegada: String(data.chegada ?? ""),
    cidade: String(data.cidade ?? ""),
    bairro: String(data.bairro ?? ""),
    rubrica: String(data.rubrica ?? ""),
    cancelada: data.cancelada === true,
    ocorrencias: String(data.ocorrencias ?? ""),
    ocorrenciasRubrica: String(data.ocorrenciasRubrica ?? ""),
    editadoPorLogin: String(data.editadoPorLogin ?? "").trim(),
  };
}

export async function exportFullBackupFromFirebase(): Promise<FirebaseFullBackup> {
  if (!isFirebaseConfigured()) throw new Error("Firebase não está configurado neste build.");
  await ensureFirebaseAuth();
  const db = getFirestore(getFirebaseApp());

  const departuresSnap = await getDocs(collection(db, "departures"));
  const departuresRaw: DepartureRecord[] = [];
  departuresSnap.forEach((d) => {
    const row = toDepartureRecord(d.id, d.data() as Record<string, unknown>);
    if (row) departuresRaw.push(row);
  });
  const departures = normalizeDepartureRows(departuresRaw);

  const sotState: Partial<Record<SotStateDocId, unknown>> = {};
  for (const docId of Object.values(SOT_STATE_DOC)) {
    const snap = await getDoc(doc(db, "sot_state", docId));
    if (!snap.exists()) continue;
    const data = snap.data();
    sotState[docId] =
      data && typeof data === "object" && "payload" in data ? (data as { payload: unknown }).payload : null;
  }

  return {
    type: "sot_full_backup",
    version: 1,
    exportedAt: new Date().toISOString(),
    source: "firebase",
    projectId: String(import.meta.env.VITE_FIREBASE_PROJECT_ID ?? ""),
    departures,
    sotState,
  };
}

function toRecordMap(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export async function restoreFullBackupToLocal(backup: FirebaseFullBackup): Promise<void> {
  const sot = backup.sotState ?? {};
  await idbSetJson(DEPARTURES_IDB_KEY, backup.departures ?? [], { maxAttempts: 6 });
  await idbSetJson(CATALOG_IDB_KEY, sot.catalog ?? {}, { maxAttempts: 6 });
  await idbSetJson(AVISOS_IDB_KEY, sot.avisos ?? {}, { maxAttempts: 6 });
  await idbSetJson(LIMPEZA_IDB_KEY, sot.limpezaPendente ?? [], { maxAttempts: 6 });
  await idbSetJson(OFICINA_IDB_KEY, sot.oficina ?? {}, { maxAttempts: 6 });
  await idbSetJson(OIL_IDB_KEY, sot.oilMaintenance ?? {}, { maxAttempts: 6 });
  await idbSetJson(CUSTOM_LOCATIONS_STORAGE_KEY, sot.customLocations ?? {}, { maxAttempts: 6 });

  const escalaBundle = toRecordMap(sot.escalaPaoBundle);
  await idbSetJson(ESCALA_IDB_KEY, toRecordMap(escalaBundle.escala), { maxAttempts: 6 });
  await idbSetJson(
    INTEGRANTES_IDB_KEY,
    Array.isArray(escalaBundle.integrantes) ? escalaBundle.integrantes : [],
    { maxAttempts: 6 },
  );

  const motoristaPao = toRecordMap(sot.motoristaPao);
  await idbSetJson(MOTORISTA_PAO_IDB_KEY, String(motoristaPao.nome ?? ""), { maxAttempts: 6 });

  const appearance = toRecordMap(sot.appearance);
  const appearanceRecord: AppearanceRecord =
    parseAppearanceRecord(appearance) ?? defaultAppearanceRecord();
  await idbSetJson(APPEARANCE_IDB_KEY, appearanceRecord, { maxAttempts: 6 });
  writeAppearanceToLocalStorage(appearanceRecord);

  const reportEmail = toRecordMap(sot.departuresReportEmail);
  await idbSetJson(REPORT_EMAIL_IDB_KEY, String(reportEmail.email ?? ""), { maxAttempts: 6 });

  const passagemTexto = toRecordMap(sot.passagemTextoPadrao);
  await idbSetJson(PASSAGEM_TEXTO_PADRAO_IDB_KEY, String(passagemTexto.texto ?? ""), { maxAttempts: 6 });

  await idbSetJson(ALARM_DISMISS_IDB_KEY, sot.alarmDismiss ?? {}, { maxAttempts: 6 });
  await idbSetJson(DETALHE_SERVICO_IDB_KEY, sot.detalheServico ?? {}, { maxAttempts: 6 });

  const inopRaw = sot[SOT_STATE_DOC.viaturasInoperantes];
  if (Array.isArray(inopRaw)) {
    const inopList = inopRaw.filter((x): x is string => typeof x === "string" && x.trim().length > 0);
    await idbSetJson(
      VIATURAS_INOPERANTES_IDB_KEY,
      [...inopList].sort((a, b) => a.localeCompare(b, "pt-BR")),
      { maxAttempts: 6 },
    );
  }

  if (typeof localStorage !== "undefined") {
    try {
      if (Object.prototype.hasOwnProperty.call(sot, SOT_STATE_DOC.vistoria)) {
        const vis = normalizeVistoriaCloudPayloadForFirestore(sot[SOT_STATE_DOC.vistoria]);
        localStorage.setItem(
          VISTORIA_LOCAL_SHADOW_STORAGE_KEY,
          JSON.stringify({
            ...vis,
            updatedAt: Math.max(vis.updatedAt || 0, Date.now()),
          }),
        );
      }
    } catch {
      /* ignore */
    }
  }

  const rdvByDate = sot.rdvByDate;
  if (rdvByDate && typeof rdvByDate === "object") {
    try {
      localStorage.setItem(RDV_LOCAL_STORAGE_KEY, JSON.stringify(rdvByDate));
    } catch {
      /* ignore */
    }
  }

  if (Object.prototype.hasOwnProperty.call(sot, SOT_STATE_DOC.rastreamentoMotoristas)) {
    persistRastreamentoMotoristasToLocalStorage(
      normalizeRastreamentoMotoristasPayload(sot.rastreamentoMotoristas),
    );
  }
}

/**
 * Envia para o Firebase todo o estado operacional guardado localmente (IndexedDB + chaves em localStorage
 * usadas pelo backup geral). Deve ser chamado **antes** de ativar «Usar somente dados do Firebase», para
 * não perder dados carregados por backup local.
 */
export async function pushLocalOperationalStateToFirebase(): Promise<void> {
  if (!isFirebaseConfigured()) throw new Error("Firebase não está configurado neste build.");
  await ensureFirebaseAuth();

  async function getIdb<T>(key: string): Promise<T | null> {
    return idbGetJson<T>(key, IDB_READ_ALLOW_FIREBASE_ONLY);
  }

  const depRaw = await getIdb<unknown[]>(DEPARTURES_IDB_KEY);
  const departures = normalizeDepartureRows(Array.isArray(depRaw) ? depRaw : []);
  await batchUpsertDepartures(departures);

  const catalog = toRecordMap(await getIdb(CATALOG_IDB_KEY));
  await setSotStateDocWithRetry(SOT_STATE_DOC.catalog, catalog);

  const avisos = toRecordMap(await getIdb(AVISOS_IDB_KEY));
  await setSotStateDocWithRetry(SOT_STATE_DOC.avisos, avisos);

  const limpezaRaw = await getIdb<unknown>(LIMPEZA_IDB_KEY);
  const limpezaList = Array.isArray(limpezaRaw)
    ? limpezaRaw.filter((x): x is string => typeof x === "string" && x.trim().length > 0)
    : [];
  await setSotStateDocWithRetry(
    SOT_STATE_DOC.limpezaPendente,
    [...limpezaList].sort((a, b) => a.localeCompare(b, "pt-BR")),
  );

  await setSotStateDocWithRetry(SOT_STATE_DOC.oficina, toRecordMap(await getIdb(OFICINA_IDB_KEY)));
  await setSotStateDocWithRetry(SOT_STATE_DOC.oilMaintenance, toRecordMap(await getIdb(OIL_IDB_KEY)));
  await setSotStateDocWithRetry(
    SOT_STATE_DOC.customLocations,
    toRecordMap(await getIdb(CUSTOM_LOCATIONS_STORAGE_KEY)),
  );

  const escala = toRecordMap(await getIdb(ESCALA_IDB_KEY));
  const integrantesRaw = await getIdb<unknown>(INTEGRANTES_IDB_KEY);
  const integrantes = Array.isArray(integrantesRaw)
    ? integrantesRaw.filter((x): x is string => typeof x === "string")
    : [];
  await setSotStateDocWithRetry(SOT_STATE_DOC.escalaPaoBundle, { escala, integrantes });

  const motoristaPaoNome = String((await getIdb<string>(MOTORISTA_PAO_IDB_KEY)) ?? "").trim();
  await setSotStateDocWithRetry(SOT_STATE_DOC.motoristaPao, { nome: motoristaPaoNome });

  const appearanceRecord =
    parseAppearanceRecord(await getIdb<unknown>(APPEARANCE_IDB_KEY)) ?? defaultAppearanceRecord();
  await setSotStateDocWithRetry(SOT_STATE_DOC.appearance, appearanceRecord);

  const reportEmail = String((await getIdb<string>(REPORT_EMAIL_IDB_KEY)) ?? "").trim();
  await setSotStateDocWithRetry(SOT_STATE_DOC.departuresReportEmail, { email: reportEmail });

  const passagemTextoPadrao = String((await getIdb<string>(PASSAGEM_TEXTO_PADRAO_IDB_KEY)) ?? "").trim();
  await setSotStateDocWithRetry(SOT_STATE_DOC.passagemTextoPadrao, { texto: passagemTextoPadrao });

  await setSotStateDocWithRetry(SOT_STATE_DOC.alarmDismiss, toRecordMap(await getIdb(ALARM_DISMISS_IDB_KEY)));

  // Usa o loader oficial (com normalização/migração), evitando publicar payload vazio
  // quando houver dados legados ainda não materializados diretamente no IDB cru.
  const detalheBundle = await loadDetalheServicoBundleFromIdb();
  await setSotStateDocWithRetry(SOT_STATE_DOC.detalheServico, normalizeDetalheServicoBundle(detalheBundle));

  const inopRaw = await getIdb<unknown>(VIATURAS_INOPERANTES_IDB_KEY);
  const inopList = Array.isArray(inopRaw)
    ? inopRaw.filter((x): x is string => typeof x === "string" && x.trim().length > 0)
    : [];
  await setSotStateDocWithRetry(
    SOT_STATE_DOC.viaturasInoperantes,
    [...inopList].sort((a, b) => a.localeCompare(b, "pt-BR")),
  );

  if (typeof localStorage !== "undefined") {
    try {
      const rdvRaw = localStorage.getItem(RDV_LOCAL_STORAGE_KEY);
      if (rdvRaw && rdvRaw.trim()) {
        const rdvParsed = JSON.parse(rdvRaw) as unknown;
        if (rdvParsed && typeof rdvParsed === "object") {
          await setSotStateDocWithRetry(SOT_STATE_DOC.rdvByDate, rdvParsed);
        }
      }
    } catch {
      /* ignore */
    }

    try {
      const visRaw = localStorage.getItem(VISTORIA_LOCAL_SHADOW_STORAGE_KEY);
      if (visRaw && visRaw.trim()) {
        const visParsed = JSON.parse(visRaw) as unknown;
        const vis = normalizeVistoriaCloudPayloadForFirestore(visParsed);
        const hasData =
          vis.assignments.length > 0 ||
          vis.inspections.length > 0 ||
          vis.resolvedIssues.length > 0 ||
          vis.issueControls.length > 0 ||
          vis.priorityOrderKeys.length > 0;
        if (hasData || vis.updatedAt > 0) {
          await setSotStateDocWithRetry(SOT_STATE_DOC.vistoria, {
            ...vis,
            updatedAt: Math.max(vis.updatedAt, Date.now()),
          });
        }
      }
    } catch {
      /* ignore */
    }

    await setSotStateDocWithRetry(
      SOT_STATE_DOC.rastreamentoMotoristas,
      normalizeRastreamentoMotoristasPayload(loadRastreamentoMotoristasFromLocalStorage()),
    );
  }
}

/**
 * Substitui no Firebase as saídas e cada documento em `sot_state` presente no backup.
 * Apaga primeiro todas as saídas remotas para espelhar o ficheiro (IDs que só existiam na nuvem são removidos).
 */
export async function importFullBackupToFirebase(backup: FirebaseFullBackup): Promise<void> {
  if (!isFirebaseConfigured()) throw new Error("Firebase não está configurado neste build.");
  await ensureFirebaseAuth();

  await deleteAllDepartureDocuments();
  const deps = normalizeDepartureRows(Array.isArray(backup.departures) ? backup.departures : []);
  if (deps.length > 0) {
    await batchUpsertDepartures(deps);
  }

  const sot = backup.sotState ?? {};
  const docIds = Object.values(SOT_STATE_DOC) as SotStateDocId[];

  for (const docId of docIds) {
    if (!Object.prototype.hasOwnProperty.call(sot, docId)) continue;
    const rawPayload = (sot as Record<string, unknown>)[docId];
    let payload: unknown = rawPayload;

    if (docId === SOT_STATE_DOC.vistoria) {
      const vis = normalizeVistoriaCloudPayloadForFirestore(rawPayload);
      payload = { ...vis, updatedAt: Math.max(vis.updatedAt || 0, Date.now()) };
    } else if (docId === SOT_STATE_DOC.detalheServico) {
      payload = normalizeDetalheServicoBundle(rawPayload);
    } else if (docId === SOT_STATE_DOC.rastreamentoMotoristas) {
      payload = normalizeRastreamentoMotoristasPayload(rawPayload);
    }

    await setSotStateDocWithRetry(docId, payload);
  }
}

export function parseFullBackupJson(raw: unknown): FirebaseFullBackup {
  if (!raw || typeof raw !== "object") throw new Error("Arquivo inválido.");
  const o = raw as Record<string, unknown>;
  if (o.type !== "sot_full_backup" || o.version !== 1) {
    throw new Error("Formato de backup não reconhecido.");
  }
  return o as FirebaseFullBackup;
}

export function buildBackupPreviewItems(backup: FirebaseFullBackup): BackupPreviewItem[] {
  const sot = backup.sotState ?? {};
  const catalog = toRecordMap(sot.catalog);
  const avisos = toRecordMap(sot.avisos);
  const oficina = toRecordMap(sot.oficina);
  const oil = toRecordMap(sot.oilMaintenance);
  const customLocations = toRecordMap(sot.customLocations);
  const escalaBundle = toRecordMap(sot.escalaPaoBundle);
  const detalheServico = toRecordMap(sot.detalheServico);
  const rdvByDate = toRecordMap(sot.rdvByDate);

  const visRaw =
    sot.vistoria && typeof sot.vistoria === "object" ? (sot.vistoria as Record<string, unknown>) : undefined;
  const visInspections = Array.isArray(visRaw?.inspections) ? visRaw.inspections.length : 0;
  const visAssignments = Array.isArray(visRaw?.assignments) ? visRaw.assignments.length : 0;
  const visPriorities = Array.isArray(visRaw?.priorityOrderKeys) ? visRaw.priorityOrderKeys.length : 0;

  const catalogTotal = [
    "setores",
    "responsaveis",
    "oms",
    "hospitais",
    "motoristas",
    "viaturasAdministrativas",
    "ambulancias",
  ].reduce((acc, key) => acc + (Array.isArray(catalog[key]) ? catalog[key].length : 0), 0);

  const avisosTotal =
    (Array.isArray(avisos.avisosGeraisItens) ? avisos.avisosGeraisItens.length : 0) +
    (Array.isArray(avisos.alarmesDiarios) ? avisos.alarmesDiarios.length : 0);

  const escalaTotal =
    Object.keys(toRecordMap(escalaBundle.escala)).length +
    (Array.isArray(escalaBundle.integrantes) ? escalaBundle.integrantes.length : 0);

  const detalheTotal =
    Object.keys(toRecordMap(detalheServico.sheets)).length +
    Object.keys(toRecordMap(detalheServico.rodapes)).length +
    Object.keys(toRecordMap(detalheServico.columnGrayByMonth)).length;

  const rdvDiasTotal = Object.keys(rdvByDate).filter((k) => /^\d{4}-\d{2}-\d{2}$/.test(k)).length;

  return [
    { aba: "Cadastrar Saída / Listas", descricao: "Saídas completas (coleção departures)", quantidade: backup.departures.length },
    { aba: "Frota e Pessoal", descricao: "Catálogos (motoristas, viaturas, setores, etc.)", quantidade: catalogTotal },
    { aba: "Avisos", descricao: "Avisos gerais e alarmes diários", quantidade: avisosTotal },
    { aba: "Vistoria", descricao: "Viaturas na oficina", quantidade: Object.keys(oficina).length },
    { aba: "Vistoria", descricao: "Troca de óleo", quantidade: Object.keys(oil).length },
    { aba: "Cadastrar Saída", descricao: "Cidades e bairros extras", quantidade: Object.keys(customLocations).length },
    { aba: "Escala do Pão", descricao: "Escala e integrantes", quantidade: escalaTotal },
    { aba: "Cabeçalho", descricao: "Motorista do pão", quantidade: Object.keys(toRecordMap(sot.motoristaPao)).length },
    { aba: "Configurações", descricao: "Aparência e e-mail do relatório", quantidade: Object.keys(toRecordMap(sot.appearance)).length + Object.keys(toRecordMap(sot.departuresReportEmail)).length },
    { aba: "Avisos", descricao: "Dismiss de alarmes", quantidade: Object.keys(toRecordMap(sot.alarmDismiss)).length },
    { aba: "Detalhe de Serviço", descricao: "Planilhas, rodapés e colunas cinza", quantidade: detalheTotal },
    { aba: "Vistoria", descricao: "Inspeções (calendário e estado das viaturas)", quantidade: visInspections },
    { aba: "Vistoria", descricao: "Responsabilidade (motorista ↔ viatura)", quantidade: visAssignments },
    { aba: "Vistoria", descricao: "Prioridades (ordem)", quantidade: visPriorities },
    { aba: "Carro quebrado / RDV", descricao: "Relatórios diários por data", quantidade: rdvDiasTotal },
  ];
}
