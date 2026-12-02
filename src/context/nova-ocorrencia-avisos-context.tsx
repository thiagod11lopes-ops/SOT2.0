import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ensureFirebaseAuth } from "../lib/firebase/auth";
import { isFirebaseConfigured } from "../lib/firebase/config";
import { SOT_STATE_DOC, setSotStateDocWithRetry, subscribeSotStateDoc } from "../lib/firebase/sotStateFirestore";
import { idbGetJson, idbSetJson } from "../lib/indexedDb";
import {
  listAvisosPendentes,
  listAvisosPendentesPorPlaca,
  newNovaOcorrenciaAvisoId,
  NOVA_OCORRENCIA_AVISOS_IDB_KEY,
  normalizeNovaOcorrenciaAvisosDoc,
  ultimoAvisoPendente,
  type NovaOcorrenciaAviso,
  type NovaOcorrenciaAvisoSource,
  type NovaOcorrenciaAvisosDoc,
} from "../lib/novaOcorrenciaAvisos";
import { useSyncPreference } from "./sync-preference-context";

const SUPPRESS_REMOTE_MS = 5000;

/** Une avisos locais e remotos por id — não perde pendentes ao refrescar. */
function mergeNovaOcorrenciaAvisosDocs(
  local: NovaOcorrenciaAvisosDoc,
  remote: NovaOcorrenciaAvisosDoc,
): NovaOcorrenciaAvisosDoc {
  const byId = new Map<string, NovaOcorrenciaAviso>();
  for (const a of remote.items) byId.set(a.id, a);
  for (const a of local.items) {
    const prev = byId.get(a.id);
    if (!prev) {
      byId.set(a.id, a);
      continue;
    }
    byId.set(a.id, {
      ...prev,
      ...a,
      description: a.description || prev.description,
      placa: a.placa || prev.placa,
      sourceId: a.sourceId || prev.sourceId,
      createdAt: Math.max(a.createdAt || 0, prev.createdAt || 0),
      dismissed: Boolean(a.dismissed || prev.dismissed),
      aceitouPorLogin: a.aceitouPorLogin || prev.aceitouPorLogin,
      aceitouEm: Math.max(a.aceitouEm || 0, prev.aceitouEm || 0),
    });
  }
  return normalizeNovaOcorrenciaAvisosDoc({ items: [...byId.values()] });
}

type Value = {
  doc: NovaOcorrenciaAvisosDoc;
  pendentes: NovaOcorrenciaAviso[];
  ultimoPendente: NovaOcorrenciaAviso | null;
  pushAviso: (args: {
    description: string;
    placa?: string;
    source: NovaOcorrenciaAvisoSource;
    sourceId?: string;
  }) => void;
  dismissAviso: (avisoId: string) => void;
  dismissBySourceId: (sourceId: string) => void;
  /**
   * Aceita o aviso (para de piscar) e grava o nome de guerra de quem aceitou.
   * Coincide por id do aviso, sourceId da ocorrência e/ou descrição.
   */
  aceitarOcorrencia: (args: {
    avisoId?: string;
    sourceId?: string;
    description?: string;
    login: string;
  }) => void;
  pendentesPorPlaca: (placa: string) => NovaOcorrenciaAviso[];
};

const Ctx = createContext<Value | null>(null);

export function NovaOcorrenciaAvisosProvider({ children }: { children: ReactNode }) {
  const [doc, setDoc] = useState<NovaOcorrenciaAvisosDoc>({ items: [] });
  const [ready, setReady] = useState(false);
  const suppressRemoteUntilRef = useRef(0);
  const docRef = useRef(doc);
  docRef.current = doc;
  const { firebaseOnlyEnabled } = useSyncPreference();
  const useCloud = isFirebaseConfigured() && firebaseOnlyEnabled;

  const bumpLocal = useCallback(() => {
    suppressRemoteUntilRef.current = Date.now() + SUPPRESS_REMOTE_MS;
  }, []);

  const persistLocal = useCallback((next: NovaOcorrenciaAvisosDoc) => {
    docRef.current = next;
    void idbSetJson(NOVA_OCORRENCIA_AVISOS_IDB_KEY, next);
  }, []);

  const persistCloud = useCallback(
    (next: NovaOcorrenciaAvisosDoc) => {
      if (!useCloud) return;
      void setSotStateDocWithRetry(SOT_STATE_DOC.novaOcorrenciaAvisos, next).catch((e) => {
        console.error("[SOT] Gravar avisos de nova ocorrência:", e);
      });
    },
    [useCloud],
  );

  const persist = useCallback(
    (next: NovaOcorrenciaAvisosDoc) => {
      persistLocal(next);
      persistCloud(next);
    },
    [persistLocal, persistCloud],
  );

  /** IndexedDB primeiro: após F5 os avisos pendentes aparecem logo. */
  useEffect(() => {
    void idbGetJson<unknown>(NOVA_OCORRENCIA_AVISOS_IDB_KEY).then((raw) => {
      const local = normalizeNovaOcorrenciaAvisosDoc(raw);
      setDoc(local);
      docRef.current = local;
      setReady(true);
    });
  }, []);

  useEffect(() => {
    if (!useCloud || !ready) return;
    let cancelled = false;
    let unsub: (() => void) | undefined;
    void (async () => {
      try {
        await ensureFirebaseAuth();
        if (cancelled) return;
        unsub = subscribeSotStateDoc(
          SOT_STATE_DOC.novaOcorrenciaAvisos,
          (payload) => {
            if (cancelled) return;
            if (Date.now() < suppressRemoteUntilRef.current) return;

            // Documento ainda inexistente na nuvem: não apagar o local; reenviar se houver itens.
            if (payload === null) {
              const local = docRef.current;
              if (local.items.length > 0) {
                persistCloud(local);
              }
              return;
            }

            const remote = normalizeNovaOcorrenciaAvisosDoc(payload);
            const local = docRef.current;
            const merged = mergeNovaOcorrenciaAvisosDocs(local, remote);

            // Remoto vazio mas local com pendentes → manter local e gravar na nuvem.
            if (remote.items.length === 0 && listAvisosPendentes(local).length > 0) {
              persistCloud(local);
              return;
            }

            setDoc(merged);
            persistLocal(merged);

            // Se o merge trouxe itens só locais, sincroniza de volta.
            if (merged.items.length > remote.items.length) {
              persistCloud(merged);
            }
          },
          (err) => console.error("[SOT] Firestore avisos nova ocorrência:", err),
          { ignoreCachedSnapshotWhenOnline: true },
        );
      } catch (e) {
        console.error("[SOT] Firebase auth (avisos nova ocorrência):", e);
      }
    })();
    return () => {
      cancelled = true;
      unsub?.();
    };
  }, [useCloud, ready, persistCloud, persistLocal]);

  const pushAviso = useCallback(
    (args: {
      description: string;
      placa?: string;
      source: NovaOcorrenciaAvisoSource;
      sourceId?: string;
    }) => {
      const description = args.description.trim();
      if (!description) return;
      bumpLocal();
      setDoc((prev) => {
        const item: NovaOcorrenciaAviso = {
          id: newNovaOcorrenciaAvisoId(),
          description,
          placa: (args.placa ?? "").trim(),
          source: args.source,
          sourceId: (args.sourceId ?? "").trim(),
          createdAt: Date.now(),
          dismissed: false,
          aceitouPorLogin: "",
          aceitouEm: 0,
        };
        const next = normalizeNovaOcorrenciaAvisosDoc({ items: [item, ...prev.items] });
        persist(next);
        return next;
      });
    },
    [bumpLocal, persist],
  );

  const dismissAviso = useCallback(
    (avisoId: string) => {
      const id = avisoId.trim();
      if (!id) return;
      bumpLocal();
      setDoc((prev) => {
        const next: NovaOcorrenciaAvisosDoc = {
          items: prev.items.map((a) => (a.id === id ? { ...a, dismissed: true } : a)),
        };
        persist(next);
        return next;
      });
    },
    [bumpLocal, persist],
  );

  const dismissBySourceId = useCallback(
    (sourceId: string) => {
      const sid = sourceId.trim();
      if (!sid) return;
      bumpLocal();
      setDoc((prev) => {
        const next: NovaOcorrenciaAvisosDoc = {
          items: prev.items.map((a) =>
            a.sourceId && a.sourceId === sid ? { ...a, dismissed: true } : a,
          ),
        };
        persist(next);
        return next;
      });
    },
    [bumpLocal, persist],
  );

  const aceitarOcorrencia = useCallback(
    (args: { avisoId?: string; sourceId?: string; description?: string; login: string }) => {
      const login = args.login.trim();
      if (!login) return;
      const avisoId = (args.avisoId ?? "").trim();
      const sourceId = (args.sourceId ?? "").trim();
      const description = (args.description ?? "").trim().toLowerCase();
      const now = Date.now();
      bumpLocal();
      setDoc((prev) => {
        const next: NovaOcorrenciaAvisosDoc = {
          items: prev.items.map((a) => {
            const match =
              (avisoId && a.id === avisoId) ||
              (sourceId && a.sourceId === sourceId) ||
              (description && a.description.trim().toLowerCase() === description);
            if (!match) return a;
            if (a.dismissed && a.aceitouPorLogin) return a;
            return {
              ...a,
              dismissed: true,
              aceitouPorLogin: a.aceitouPorLogin || login,
              aceitouEm: a.aceitouEm || now,
            };
          }),
        };
        persist(next);
        return next;
      });
    },
    [bumpLocal, persist],
  );

  const value = useMemo<Value>(
    () => ({
      doc,
      pendentes: listAvisosPendentes(doc),
      ultimoPendente: ultimoAvisoPendente(doc),
      pushAviso,
      dismissAviso,
      dismissBySourceId,
      aceitarOcorrencia,
      pendentesPorPlaca: (placa: string) => listAvisosPendentesPorPlaca(doc, placa),
    }),
    [doc, pushAviso, dismissAviso, dismissBySourceId, aceitarOcorrencia],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useNovaOcorrenciaAvisos(): Value {
  const ctx = useContext(Ctx);
  if (!ctx) {
    throw new Error("useNovaOcorrenciaAvisos deve ser usado dentro de NovaOcorrenciaAvisosProvider");
  }
  return ctx;
}
