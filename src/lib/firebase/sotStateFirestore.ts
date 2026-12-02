import {
  doc,
  getDocFromServer,
  getFirestore,
  onSnapshot,
  runTransaction,
  setDoc,
  type Unsubscribe,
} from "firebase/firestore";
import { ensureFirebaseAuth } from "./auth";
import { getFirebaseApp } from "./config";

const COLLECTION = "sot_state";

/** IDs de documentos em `sot_state` (um doc JSON por área da app). */
export const SOT_STATE_DOC = {
  catalog: "catalog",
  avisos: "avisos",
  limpezaPendente: "limpezaPendente",
  viaturasInoperantes: "viaturasInoperantes",
  oficina: "oficina",
  oilMaintenance: "oilMaintenance",
  customLocations: "customLocations",
  escalaPaoBundle: "escalaPaoBundle",
  motoristaPao: "motoristaPao",
  appearance: "appearance",
  departuresReportEmail: "departuresReportEmail",
  /** Texto padrão da passagem de serviço (sem ocorrência) — editável em Configurações. */
  passagemTextoPadrao: "passagemTextoPadrao",
  alarmDismiss: "alarmDismiss",
  /** Configuração global dos alarmes mobile para envio push pelo backend. */
  alarmesConfig: "alarmesConfig",
  /** Intervalo (minutos) entre envios de GPS pelos motoristas no mobile — leitura/escrita em Configurações. */
  rastreamentoMotoristas: "rastreamentoMotoristas",
  /** Mapa placa→tipo de viatura (car/ambulance/truck) usado para renderizar a silhueta certa no Google Maps. */
  vehicleTypeByPlaca: "vehicleTypeByPlaca",
  /** Grelha Detalhe de Serviço (por mês), rodapés e cinzas de coluna — espelho em `localStorage`. */
  detalheServico: "detalheServico",
  /** Estado completo da aba Vistoria (responsabilidades, inspeções e pendências). */
  vistoria: "vistoria",
  /** Relatório Diário de Viaturas (carro-quebrado): mapa ISO data → relatório gravado. */
  rdvByDate: "rdvByDate",
  /** Ocorrências sem placa vinculada (PDF entre tabela e assinatura). */
  ocorrenciasDesvinculadas: "ocorrenciasDesvinculadas",
  /** Avisos «Nova ocorrência» (barra da home + dismiss na aba Ocorrências). */
  novaOcorrenciaAvisos: "novaOcorrenciaAvisos",
  /** Configuração OwnTracks (token partilhado + vínculos motorista→placa) — para iPhones. */
  owntracks: "owntracks",
  /** Pedidos de motorista SIAD (alerta «SIAD SOLICITADO» em todos os dispositivos). */
  siadDriverRequest: "siadDriverRequest",
  /** Pedido do mapa para o motorista da viatura enviar a localização. */
  solicitacaoLocalizacao: "solicitacaoLocalizacao",
  /** Controle de material por planilhas (localização / estoque). */
  materialControle: "materialControle",
  /** E-mails autorizados a entrar no SOT do computador. Não é usado pelo aplicativo mobile. */
  acessoSistema: "acessoSistema",
} as const;

export type SotStateDocId = (typeof SOT_STATE_DOC)[keyof typeof SOT_STATE_DOC];

/**
 * Estoque só do endereço `material.html`.
 * Fica de fora de `SOT_STATE_DOC` para o backup do SOT principal não o ler nem o gravar.
 */
export const MATERIAL_CONTROLE_AVULSO_STATE_DOC = "materialControleAvulso" as const;

export type SotStateCloudDocId = SotStateDocId | typeof MATERIAL_CONTROLE_AVULSO_STATE_DOC;

function docRef(docId: string) {
  const db = getFirestore(getFirebaseApp());
  return doc(db, COLLECTION, docId);
}

/** Remove `undefined` para o Firestore aceitar o objeto. */
function sanitizePayload(data: unknown): unknown {
  return JSON.parse(JSON.stringify(data));
}

/**
 * Garante login anónimo antes de ler/escrever — evita corridas em que `setSotStateDoc` corre
 * (efeitos após hidratar IndexedDB) antes de `ensureFirebaseAuth` noutro efeito terminar.
 */
export function subscribeSotStateDoc(
  docId: SotStateCloudDocId,
  onPayload: (payload: unknown | null) => void,
  onError: (err: Error) => void,
  options?: { ignoreCachedSnapshotWhenOnline?: boolean },
): Unsubscribe {
  let unsub: Unsubscribe | undefined;
  let cancelled = false;
  let hasDeliveredServerSnapshot = false;
  let serverBackfillInFlight = false;
  void ensureFirebaseAuth()
    .then(() => {
      if (cancelled) return;
      unsub = onSnapshot(
        docRef(docId),
        (snap) => {
          const ignoreCachedOnline =
            options?.ignoreCachedSnapshotWhenOnline === true &&
            typeof navigator !== "undefined" &&
            navigator.onLine &&
            snap.metadata.fromCache &&
            !snap.metadata.hasPendingWrites;
          if (ignoreCachedOnline) {
            if (!hasDeliveredServerSnapshot && !serverBackfillInFlight) {
              serverBackfillInFlight = true;
              void getDocFromServer(docRef(docId))
                .then((serverSnap) => {
                  if (cancelled) return;
                  hasDeliveredServerSnapshot = true;
                  if (!serverSnap.exists()) {
                    onPayload(null);
                    return;
                  }
                  const data = serverSnap.data();
                  const p =
                    data && typeof data === "object" && "payload" in data
                      ? (data as { payload: unknown }).payload
                      : data; // <--- ALTERADO: Usa 'data' se 'payload' não existir
                  onPayload(p ?? null);
                })
                .catch((err) => {
                  if (!cancelled) onError(err instanceof Error ? err : new Error(String(err)));
                })
                .finally(() => {
                  serverBackfillInFlight = false;
                });
            }
            return;
          }
          if (!snap.metadata.fromCache) {
            hasDeliveredServerSnapshot = true;
          }
          if (import.meta.env.DEV && (snap.metadata.fromCache || snap.metadata.hasPendingWrites)) {
            console.debug("[SOT] sot_state snapshot meta", docId, {
              fromCache: snap.metadata.fromCache,
              hasPendingWrites: snap.metadata.hasPendingWrites,
            });
          }
          if (!snap.exists()) {
            onPayload(null);
            return;
          }
          const data = snap.data();
          const p =
            data && typeof data === "object" && "payload" in data ? (data as { payload: unknown }).payload : data; // <--- ALTERADO: Usa 'data' se 'payload' não existir
          onPayload(p ?? null);
        },
        (err) => onError(err instanceof Error ? err : new Error(String(err))),
      );
    })
    .catch((err) => {
      if (!cancelled) onError(err instanceof Error ? err : new Error(String(err)));
    });
  return () => {
    cancelled = true;
    unsub?.();
  };
}

/**
 * Grava o documento juntando a cópia local com o que já está no servidor.
 * Assim dois aparelhos não apagam a alteração um do outro.
 */
export async function writeMergedSotStateDocWithRetry(
  docId: SotStateCloudDocId,
  base: unknown,
  local: unknown,
  merge: (base: unknown, server: unknown, local: unknown) => unknown,
  options?: { maxAttempts?: number },
): Promise<unknown> {
  const maxAttempts = options?.maxAttempts ?? 4;
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await writeMergedSotStateDoc(docId, base, local, merge);
    } catch (e) {
      lastError = e;
      const retry = attempt < maxAttempts && isRetryableFirestoreError(e);
      console.warn(`[SOT] Firestore merge ${docId} tentativa ${attempt}/${maxAttempts}`, e);
      if (!retry) break;
      await sleep(250 * 2 ** (attempt - 1));
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

export async function writeMergedSotStateDoc(
  docId: SotStateCloudDocId,
  base: unknown,
  local: unknown,
  merge: (base: unknown, server: unknown, local: unknown) => unknown,
): Promise<unknown> {
  await ensureFirebaseAuth();
  const db = getFirestore(getFirebaseApp());
  const ref = doc(db, COLLECTION, docId);
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    let server: unknown = null;
    if (snap.exists()) {
      const data = snap.data();
      server = data && typeof data === "object" && "payload" in data ? (data as { payload: unknown }).payload : data;
    }
    const merged = merge(base, server, local);
    tx.set(ref, { payload: sanitizePayload(merged) });
    return merged;
  });
}

export async function setSotStateDoc(docId: SotStateCloudDocId, payload: unknown): Promise<void> {
  await ensureFirebaseAuth();
  await setDoc(docRef(docId), { payload: sanitizePayload(payload) });
}

export async function readSotStateDocFromServer(docId: SotStateCloudDocId): Promise<unknown | null> {
  await ensureFirebaseAuth();
  const snap = await getDocFromServer(docRef(docId));
  if (!snap.exists()) return null;
  const data = snap.data();
  const payload = data && typeof data === "object" && "payload" in data ? (data as { payload?: unknown }).payload : data; // <--- ALTERADO: Usa 'data' se 'payload' não existir
  return payload ?? null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableFirestoreError(err: unknown): boolean {
  const code = err && typeof err === "object" && "code" in err ? String((err as { code?: string }).code) : "";
  return (
    code.includes("unavailable") ||
    code.includes("deadline-exceeded") ||
    code.includes("resource-exhausted") ||
    code.includes("aborted") ||
    code.includes("network") ||
    code === "auth/network-request-failed"
  );
}

/**
 * Gravação com novas tentativas — falhas transitórias de rede/Firestore são comuns em campo.
 */
export async function setSotStateDocWithRetry(
  docId: SotStateCloudDocId,
  payload: unknown,
  options?: { maxAttempts?: number },
): Promise<void> {
  const maxAttempts = options?.maxAttempts ?? 4;
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      await setSotStateDoc(docId, payload);
      return;
    } catch (e) {
      lastError = e;
      const retry = attempt < maxAttempts && isRetryableFirestoreError(e);
      console.warn(`[SOT] Firestore write ${docId} tentativa ${attempt}/${maxAttempts}`, e);
      if (!retry) break;
      await sleep(250 * 2 ** (attempt - 1));
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}
