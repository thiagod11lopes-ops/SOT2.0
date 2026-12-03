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
import {
  loadUnlinkedOccurrencesFromIdb,
  normalizeUnlinkedOccurrencesDoc,
  newUnlinkedOccurrenceId,
  saveUnlinkedOccurrencesToIdb,
} from "../lib/unlinkedOccurrencesStorage";
import type { PdfOccurrenceEntry } from "../types/pdfOccurrence";
import type { DepartureType } from "../types/departure";
import { normalizeLegacyDateToPtBr } from "../lib/dateFormat";
import type { UnlinkedDepartureOccurrence, UnlinkedOccurrencesDoc } from "../types/unlinkedOccurrence";
import { useSyncPreference } from "./sync-preference-context";

type UnlinkedOccurrencesContextValue = {
  items: UnlinkedDepartureOccurrence[];
  /** Primeira carga local ou snapshot remoto concluída. */
  initialLoadComplete: boolean;
  addUnlinkedOccurrence: (args: {
    dataSaida: string;
    tipo: DepartureType;
    texto: string;
    rubrica?: string;
    motorista?: string;
    placa?: string;
    checklistKey?: string;
    vistoriaInspectionId?: string;
  }) => string | undefined;
  /**
   * Substitui passagens de serviço do dia: remove os ids indicados e grava a nova
   * ocorrência numa única atualização (evita corrida na nuvem).
   */
  replaceUnlinkedOccurrences: (
    removeIds: readonly string[],
    add: {
      dataSaida: string;
      tipo: DepartureType;
      texto: string;
      rubrica?: string;
      motorista?: string;
    },
  ) => void;
  /** Acrescenta/atualiza a rubrica de recebimento de um motorista numa passagem existente. */
  addRecebimentoRubricaAPassagem: (args: {
    passagemId: string;
    motorista: string;
    rubrica: string;
    observacao?: string;
  }) => void;
  /** Remove ocorrências/passagens pelos ids (ex.: limpar dados de exemplo). */
  removeUnlinkedOccurrencesByIds: (ids: readonly string[]) => void;
  /** Remove a rubrica de recebimento de um motorista numa passagem. */
  removeRecebimentoRubricaDaPassagem: (args: { passagemId: string; motorista: string }) => void;
  entriesForPdf: (dataSaida: string, tipo: DepartureType) => PdfOccurrenceEntry[];
};

const UnlinkedOccurrencesContext = createContext<UnlinkedOccurrencesContextValue | null>(null);
const SUPPRESS_REMOTE_MS = 5000;

export function UnlinkedOccurrencesProvider({ children }: { children: ReactNode }) {
  const [doc, setDoc] = useState<UnlinkedOccurrencesDoc>({ items: [] });
  const [idbReady, setIdbReady] = useState(false);
  const [initialLoadComplete, setInitialLoadComplete] = useState(false);
  const applyingRemoteRef = useRef(false);
  const hydratedRef = useRef(true);
  const suppressRemoteUntilRef = useRef(0);
  const { firebaseOnlyEnabled } = useSyncPreference();
  const useCloud = isFirebaseConfigured() && firebaseOnlyEnabled;

  const bumpLocalMutation = useCallback(() => {
    suppressRemoteUntilRef.current = Date.now() + SUPPRESS_REMOTE_MS;
  }, []);

  useEffect(() => {
    if (useCloud) {
      setIdbReady(true);
      setInitialLoadComplete(false);
      return;
    }
    setInitialLoadComplete(false);
    void loadUnlinkedOccurrencesFromIdb().then((loaded) => {
      setDoc(loaded);
      setIdbReady(true);
      setInitialLoadComplete(true);
    });
  }, [useCloud]);

  useEffect(() => {
    if (!useCloud || !idbReady) return;
    let cancelled = false;
    let unsub: (() => void) | undefined;
    void (async () => {
      try {
        await ensureFirebaseAuth();
        if (cancelled) return;
        unsub = subscribeSotStateDoc(
          SOT_STATE_DOC.ocorrenciasDesvinculadas,
          (payload) => {
            if (cancelled) return;
            if (payload === null) {
              setInitialLoadComplete(true);
              return;
            }
            if (Date.now() < suppressRemoteUntilRef.current) return;
            applyingRemoteRef.current = true;
            const next = normalizeUnlinkedOccurrencesDoc(payload);
            setDoc(next);
            void saveUnlinkedOccurrencesToIdb(next);
            hydratedRef.current = true;
            setInitialLoadComplete(true);
          },
          (err) => {
            console.error("[SOT] Firestore ocorrências desvinculadas:", err);
            setInitialLoadComplete(true);
          },
          { ignoreCachedSnapshotWhenOnline: true },
        );
      } catch (e) {
        console.error("[SOT] Firebase auth (ocorrências desvinculadas):", e);
        setInitialLoadComplete(true);
      }
    })();
    return () => {
      cancelled = true;
      unsub?.();
    };
  }, [useCloud, idbReady]);

  useEffect(() => {
    if (!idbReady) return;
    void saveUnlinkedOccurrencesToIdb(doc);
  }, [doc, idbReady]);

  // Remover este useEffect pois a gravação é feita diretamente em addUnlinkedOccurrence
  // useEffect(() => {
  //   if (!idbReady || !hydratedRef.current || !useCloud) return;
  //   if (applyingRemoteRef.current) {
  //     applyingRemoteRef.current = false;
  //     return;
  //   }
  //   void setSotStateDocWithRetry(SOT_STATE_DOC.ocorrenciasDesvinculadas, doc).catch((e) => {
  //     console.error("[SOT] Gravar ocorrências desvinculadas na nuvem:", e);
  //   });
  // }, [doc, useCloud, idbReady]);

  const addUnlinkedOccurrence = useCallback(
    (args: {
      dataSaida: string;
      tipo: DepartureType;
      texto: string;
      rubrica?: string;
      motorista?: string;
      placa?: string;
      checklistKey?: string;
      vistoriaInspectionId?: string;
    }) => {
      const texto = args.texto.trim();
      const dataSaida = args.dataSaida.trim();
      const rubrica = (args.rubrica ?? "").trim();
      const motorista = (args.motorista ?? "").trim();
      const placa = (args.placa ?? "").trim();
      const checklistKey = (args.checklistKey ?? "").trim();
      const vistoriaInspectionId = (args.vistoriaInspectionId ?? "").trim();
      if (!texto || !dataSaida) return undefined;

      bumpLocalMutation(); // Sinaliza uma mutação local para potencialmente suprimir o remoto por um tempo

      const newUnlinkedItem = {
        id: newUnlinkedOccurrenceId(),
        dataSaida,
        tipo: args.tipo,
        texto,
        rubrica,
        motorista: motorista || undefined,
        placa: placa || undefined,
        checklistKey: checklistKey || undefined,
        vistoriaInspectionId: vistoriaInspectionId || undefined,
        createdAt: Date.now(),
      };

      setDoc((prev) => {
        const nextDoc = {
          items: [...prev.items, newUnlinkedItem],
        };
        // Chamada explícita para o Firebase aqui
        if (useCloud) {
          console.log("[SOT] Tentando gravar ocorrência desvinculada no Firebase:", nextDoc);
          if (nextDoc.items.length > 0 && nextDoc.items[nextDoc.items.length - 1]?.rubrica) {
            console.log("[SOT] Rubrica enviada (última ocorrência):", nextDoc.items[nextDoc.items.length - 1].rubrica.substring(0, 100) + "..."); // Mostra os primeiros 100 caracteres
            console.log("[SOT] Tamanho total da rubrica enviada:", nextDoc.items[nextDoc.items.length - 1].rubrica.length);
          }
          void setSotStateDocWithRetry(SOT_STATE_DOC.ocorrenciasDesvinculadas, nextDoc).catch((e) => {
            console.error("[SOT] Erro ao gravar ocorrência desvinculada na nuvem:", e);
          });
        } else {
          console.log("[SOT] useCloud é false. Ocorrência desvinculada não gravada no Firebase.");
        }
        return nextDoc;
      });
      return newUnlinkedItem.id;
    },
    [bumpLocalMutation, useCloud],
  );

  const replaceUnlinkedOccurrences = useCallback(
    (
      removeIds: readonly string[],
      add: {
        dataSaida: string;
        tipo: DepartureType;
        texto: string;
        rubrica?: string;
        motorista?: string;
      },
    ) => {
      const texto = add.texto.trim();
      const dataSaida = add.dataSaida.trim();
      if (!texto || !dataSaida) return;
      const idSet = new Set(removeIds.filter(Boolean));
      const rubrica = (add.rubrica ?? "").trim();
      const motorista = (add.motorista ?? "").trim();
      bumpLocalMutation();
      setDoc((prev) => {
        const kept = idSet.size > 0 ? prev.items.filter((i) => !idSet.has(i.id)) : [...prev.items];
        const nextDoc = {
          items: [
            ...kept,
            {
              id: newUnlinkedOccurrenceId(),
              dataSaida,
              tipo: add.tipo,
              texto,
              rubrica,
              motorista: motorista || undefined,
              createdAt: Date.now(),
            },
          ],
        };
        if (useCloud) {
          void setSotStateDocWithRetry(SOT_STATE_DOC.ocorrenciasDesvinculadas, nextDoc).catch((e) => {
            console.error("[SOT] Erro ao substituir ocorrência desvinculada na nuvem:", e);
          });
        }
        return nextDoc;
      });
    },
    [bumpLocalMutation, useCloud],
  );

  const addRecebimentoRubricaAPassagem = useCallback(
    (args: { passagemId: string; motorista: string; rubrica: string; observacao?: string }) => {
      const passagemId = args.passagemId.trim();
      const motorista = args.motorista.trim();
      const rubrica = args.rubrica.trim();
      const observacao = (args.observacao ?? "").trim();
      if (!passagemId || !motorista || !rubrica) return;
      bumpLocalMutation();
      setDoc((prev) => {
        const nextItems = prev.items.map((item) => {
          if (item.id !== passagemId) return item;
          const restantes = (item.rubricasRecebimento ?? []).filter(
            (r) => r.motorista.trim().toLowerCase() !== motorista.toLowerCase(),
          );
          return {
            ...item,
            rubricasRecebimento: [
              ...restantes,
              {
                motorista,
                rubrica,
                createdAt: Date.now(),
                ...(observacao ? { observacao } : {}),
              },
            ],
          };
        });
        const nextDoc = { items: nextItems };
        if (useCloud) {
          void setSotStateDocWithRetry(SOT_STATE_DOC.ocorrenciasDesvinculadas, nextDoc).catch((e) => {
            console.error("[SOT] Erro ao gravar rubrica de recebimento na nuvem:", e);
          });
        }
        return nextDoc;
      });
    },
    [bumpLocalMutation, useCloud],
  );

  const removeUnlinkedOccurrencesByIds = useCallback(
    (ids: readonly string[]) => {
      const idSet = new Set(ids.map((x) => x.trim()).filter(Boolean));
      if (idSet.size === 0) return;
      bumpLocalMutation();
      setDoc((prev) => {
        const nextDoc = { items: prev.items.filter((i) => !idSet.has(i.id)) };
        if (useCloud) {
          void setSotStateDocWithRetry(SOT_STATE_DOC.ocorrenciasDesvinculadas, nextDoc).catch((e) => {
            console.error("[SOT] Erro ao remover ocorrências de exemplo na nuvem:", e);
          });
        }
        return nextDoc;
      });
    },
    [bumpLocalMutation, useCloud],
  );

  const removeRecebimentoRubricaDaPassagem = useCallback(
    (args: { passagemId: string; motorista: string }) => {
      const passagemId = args.passagemId.trim();
      const motoristaKey = args.motorista.trim().toLowerCase();
      if (!passagemId || !motoristaKey) return;
      bumpLocalMutation();
      setDoc((prev) => {
        const nextItems = prev.items.map((item) => {
          if (item.id !== passagemId) return item;
          return {
            ...item,
            rubricasRecebimento: (item.rubricasRecebimento ?? []).filter(
              (r) => r.motorista.trim().toLowerCase() !== motoristaKey,
            ),
          };
        });
        const nextDoc = { items: nextItems };
        if (useCloud) {
          void setSotStateDocWithRetry(SOT_STATE_DOC.ocorrenciasDesvinculadas, nextDoc).catch((e) => {
            console.error("[SOT] Erro ao remover rubrica de recebimento demo na nuvem:", e);
          });
        }
        return nextDoc;
      });
    },
    [bumpLocalMutation, useCloud],
  );

  const entriesForPdf = useCallback(
    (dataSaida: string, tipo: DepartureType): PdfOccurrenceEntry[] => {
      const d = normalizeLegacyDateToPtBr(dataSaida.trim());
      return doc.items
        .filter((i) => normalizeLegacyDateToPtBr(i.dataSaida) === d && i.tipo === tipo)
        .sort((a, b) => a.createdAt - b.createdAt)
        .map((i) => {
          const corpo = i.texto.trim();
          const placa = (i.placa ?? "").trim();
          return {
            texto: placa ? `${placa}: ${corpo}` : corpo,
            rubrica: i.rubrica.trim() || undefined,
          };
        })
        .filter((e) => e.texto.length > 0);
    },
    [doc.items],
  );

  const value = useMemo(
    () => ({
      items: doc.items,
      initialLoadComplete,
      addUnlinkedOccurrence,
      replaceUnlinkedOccurrences,
      addRecebimentoRubricaAPassagem,
      removeUnlinkedOccurrencesByIds,
      removeRecebimentoRubricaDaPassagem,
      entriesForPdf,
    }),
    [
      doc.items,
      initialLoadComplete,
      addUnlinkedOccurrence,
      replaceUnlinkedOccurrences,
      addRecebimentoRubricaAPassagem,
      removeUnlinkedOccurrencesByIds,
      removeRecebimentoRubricaDaPassagem,
      entriesForPdf,
    ],
  );

  return (
    <UnlinkedOccurrencesContext.Provider value={value}>{children}</UnlinkedOccurrencesContext.Provider>
  );
}

export function useUnlinkedOccurrences(): UnlinkedOccurrencesContextValue {
  const ctx = useContext(UnlinkedOccurrencesContext);
  if (!ctx) {
    throw new Error("useUnlinkedOccurrences deve ser usado dentro de UnlinkedOccurrencesProvider");
  }
  return ctx;
}
