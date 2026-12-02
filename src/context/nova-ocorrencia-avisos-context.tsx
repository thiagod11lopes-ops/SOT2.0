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

const SUPPRESS_REMOTE_MS = 4000;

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
  const applyingRemoteRef = useRef(false);
  const suppressRemoteUntilRef = useRef(0);
  const docRef = useRef(doc);
  docRef.current = doc;
  const { firebaseOnlyEnabled } = useSyncPreference();
  const useCloud = isFirebaseConfigured() && firebaseOnlyEnabled;

  const bumpLocal = useCallback(() => {
    suppressRemoteUntilRef.current = Date.now() + SUPPRESS_REMOTE_MS;
  }, []);

  const persist = useCallback(
    (next: NovaOcorrenciaAvisosDoc) => {
      docRef.current = next;
      void idbSetJson(NOVA_OCORRENCIA_AVISOS_IDB_KEY, next);
      if (!useCloud) return;
      applyingRemoteRef.current = false;
      void setSotStateDocWithRetry(SOT_STATE_DOC.novaOcorrenciaAvisos, next).catch((e) => {
        console.error("[SOT] Gravar avisos de nova ocorrência:", e);
      });
    },
    [useCloud],
  );

  useEffect(() => {
    void idbGetJson<unknown>(NOVA_OCORRENCIA_AVISOS_IDB_KEY).then((raw) => {
      setDoc(normalizeNovaOcorrenciaAvisosDoc(raw));
      setReady(true);
    });
  }, []);

  useEffect(() => {
    if (!useCloud || !ready) return;
    let cancelled = false;
    const unsub = subscribeSotStateDoc(
      SOT_STATE_DOC.novaOcorrenciaAvisos,
      (payload) => {
        if (cancelled) return;
        if (Date.now() < suppressRemoteUntilRef.current) return;
        applyingRemoteRef.current = true;
        const incoming = normalizeNovaOcorrenciaAvisosDoc(payload);
        setDoc(incoming);
        void idbSetJson(NOVA_OCORRENCIA_AVISOS_IDB_KEY, incoming);
      },
      (err) => console.error("[SOT] Firestore avisos nova ocorrência:", err),
    );
    return () => {
      cancelled = true;
      unsub();
    };
  }, [useCloud, ready]);

  useEffect(() => {
    if (!ready || !useCloud) return;
    if (applyingRemoteRef.current) {
      applyingRemoteRef.current = false;
      return;
    }
    if (Date.now() < suppressRemoteUntilRef.current) return;
    const t = window.setTimeout(() => {
      void setSotStateDocWithRetry(SOT_STATE_DOC.novaOcorrenciaAvisos, docRef.current).catch((e) => {
        console.error("[SOT] Sync avisos nova ocorrência:", e);
      });
    }, 150);
    return () => window.clearTimeout(t);
  }, [doc, ready, useCloud]);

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
