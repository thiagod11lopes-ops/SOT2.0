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
import {
  SOT_STATE_DOC,
  setSotStateDocWithRetry,
  subscribeSotStateDoc,
  writeMergedSotStateDocWithRetry,
} from "../lib/firebase/sotStateFirestore";
import {
  externalizeInlineRubricasInUnlinkedDoc,
  loadUnlinkedOccurrencesFromIdb,
  mergeUnlinkedOccurrencesDocs,
  normalizeUnlinkedOccurrencesDoc,
  newUnlinkedOccurrenceId,
  saveUnlinkedOccurrencesToIdb,
} from "../lib/unlinkedOccurrencesStorage";
import type { PdfOccurrenceEntry } from "../types/pdfOccurrence";
import type { DepartureType } from "../types/departure";
import { normalizeLegacyDateToPtBr } from "../lib/dateFormat";
import type { UnlinkedDepartureOccurrence, UnlinkedOccurrencesDoc } from "../types/unlinkedOccurrence";
import { useSyncPreference } from "./sync-preference-context";
import { isRubricaImageDataUrl } from "../lib/rubricaDrawing";
import { normalizeDriverKey } from "../lib/vistoriaInspectionShared";

function docHasInlineRubricaPng(d: UnlinkedOccurrencesDoc): boolean {
  return d.items.some(
    (i) =>
      isRubricaImageDataUrl(i.rubrica) ||
      (i.rubricasRecebimento ?? []).some((r) => isRubricaImageDataUrl(r.rubrica)),
  );
}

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
  /**
   * Acrescenta a mesma rubrica de recebimento a várias passagens numa única gravação
   * (evita corridas e escritas parciais na nuvem).
   */
  addRecebimentoRubricaAPassagens: (args: {
    passagemIds: readonly string[];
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
const SUPPRESS_REMOTE_MS = 8000;

function isLikelyDocumentSizeError(error: unknown): boolean {
  const code = error && typeof error === "object" && "code" in error ? String((error as { code?: string }).code) : "";
  const msg =
    error && typeof error === "object" && "message" in error ? String((error as { message?: string }).message) : "";
  const haystack = `${code} ${msg}`.toLowerCase();
  return (
    haystack.includes("invalid-argument") ||
    haystack.includes("document too large") ||
    haystack.includes("payload") ||
    haystack.includes("size")
  );
}

export function UnlinkedOccurrencesProvider({ children }: { children: ReactNode }) {
  const [doc, setDoc] = useState<UnlinkedOccurrencesDoc>({ items: [] });
  const [idbReady, setIdbReady] = useState(false);
  const [initialLoadComplete, setInitialLoadComplete] = useState(false);
  const applyingRemoteRef = useRef(false);
  const suppressRemoteUntilRef = useRef(0);
  const docRef = useRef<UnlinkedOccurrencesDoc>({ items: [] });
  const persistGenerationRef = useRef(0);
  const { firebaseOnlyEnabled } = useSyncPreference();
  const useCloud = isFirebaseConfigured() && firebaseOnlyEnabled;

  const bumpLocalMutation = useCallback(() => {
    suppressRemoteUntilRef.current = Date.now() + SUPPRESS_REMOTE_MS;
  }, []);

  const persistLocal = useCallback((next: UnlinkedOccurrencesDoc) => {
    docRef.current = next;
    void saveUnlinkedOccurrencesToIdb(next);
  }, []);

  const persistCloud = useCallback(
    (next: UnlinkedOccurrencesDoc, baseSnapshot: UnlinkedOccurrencesDoc) => {
      if (!useCloud) return;
      const generation = ++persistGenerationRef.current;
      void (async () => {
        try {
          const slim = await externalizeInlineRubricasInUnlinkedDoc(next);
          if (generation !== persistGenerationRef.current) return;
          const mergedRaw = await writeMergedSotStateDocWithRetry(
            SOT_STATE_DOC.ocorrenciasDesvinculadas,
            baseSnapshot,
            slim,
            (base, server, local) => mergeUnlinkedOccurrencesDocs(base, server, local),
          );
          if (generation !== persistGenerationRef.current) return;
          const merged = normalizeUnlinkedOccurrencesDoc(mergedRaw);
          persistLocal(merged);
          applyingRemoteRef.current = true;
          setDoc(merged);
        } catch (e) {
          console.error("[SOT] Erro ao gravar ocorrências/passagens na nuvem (merge):", e);
          try {
            const slim = await externalizeInlineRubricasInUnlinkedDoc(next);
            await setSotStateDocWithRetry(SOT_STATE_DOC.ocorrenciasDesvinculadas, slim);
            if (generation !== persistGenerationRef.current) return;
            persistLocal(slim);
            applyingRemoteRef.current = true;
            setDoc(slim);
          } catch (fallbackErr) {
            console.error("[SOT] Fallback gravação ocorrências desvinculadas:", fallbackErr);
            const sizeHint = isLikelyDocumentSizeError(fallbackErr) || isLikelyDocumentSizeError(e);
            if (typeof window !== "undefined") {
              window.alert(
                sizeHint
                  ? "Não foi possível gravar a passagem/recebimento na nuvem: o documento ultrapassou o limite. Tente novamente — o sistema está a aliviar as rubricas antigas."
                  : "Não foi possível gravar a passagem/recebimento na nuvem. Verifique a ligação e tente novamente.",
              );
            }
          }
        }
      })();
    },
    [persistLocal, useCloud],
  );

  const commitDoc = useCallback(
    (updater: (prev: UnlinkedOccurrencesDoc) => UnlinkedOccurrencesDoc) => {
      bumpLocalMutation();
      setDoc((prev) => {
        const baseSnapshot = docRef.current;
        const next = updater(prev);
        persistLocal(next);
        persistCloud(next, baseSnapshot);
        return next;
      });
    },
    [bumpLocalMutation, persistCloud, persistLocal],
  );

  useEffect(() => {
    if (useCloud) {
      setIdbReady(true);
      setInitialLoadComplete(false);
      return;
    }
    setInitialLoadComplete(false);
    void loadUnlinkedOccurrencesFromIdb().then((loaded) => {
      setDoc(loaded);
      docRef.current = loaded;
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
            if (Date.now() < suppressRemoteUntilRef.current) return;
            if (applyingRemoteRef.current) {
              applyingRemoteRef.current = false;
            }
            if (payload === null) {
              const local = docRef.current;
              if (local.items.length > 0) {
                persistCloud(local, local);
              }
              setInitialLoadComplete(true);
              return;
            }
            const remote = normalizeUnlinkedOccurrencesDoc(payload);
            const local = docRef.current;
            const merged = mergeUnlinkedOccurrencesDocs(local, remote, local);
            persistLocal(merged);
            setDoc(merged);
            setInitialLoadComplete(true);
            // Reenvia se o merge trouxe itens só locais, ou se ainda há PNG embutido (migrar p/ refs).
            if (
              JSON.stringify(merged) !== JSON.stringify(remote) ||
              docHasInlineRubricaPng(merged)
            ) {
              persistCloud(merged, remote);
            }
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
  }, [useCloud, idbReady, persistCloud, persistLocal]);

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

      const newUnlinkedItem: UnlinkedDepartureOccurrence = {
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

      commitDoc((prev) => ({ items: [...prev.items, newUnlinkedItem] }));
      return newUnlinkedItem.id;
    },
    [commitDoc],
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
      commitDoc((prev) => {
        const kept = idSet.size > 0 ? prev.items.filter((i) => !idSet.has(i.id)) : [...prev.items];
        return {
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
      });
    },
    [commitDoc],
  );

  const addRecebimentoRubricaAPassagens = useCallback(
    (args: {
      passagemIds: readonly string[];
      motorista: string;
      rubrica: string;
      observacao?: string;
    }) => {
      const ids = [...new Set(args.passagemIds.map((x) => x.trim()).filter(Boolean))];
      const motorista = args.motorista.trim();
      const rubrica = args.rubrica.trim();
      const observacao = (args.observacao ?? "").trim();
      if (ids.length === 0 || !motorista || !rubrica) return;
      const idSet = new Set(ids);
      const motoristaKey = normalizeDriverKey(motorista) || motorista.toLowerCase();
      commitDoc((prev) => {
        const nextItems = prev.items.map((item) => {
          if (!idSet.has(item.id)) return item;
          const restantes = (item.rubricasRecebimento ?? []).filter(
            (r) => (normalizeDriverKey(r.motorista) || r.motorista.trim().toLowerCase()) !== motoristaKey,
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
        return { items: nextItems };
      });
    },
    [commitDoc],
  );

  const addRecebimentoRubricaAPassagem = useCallback(
    (args: { passagemId: string; motorista: string; rubrica: string; observacao?: string }) => {
      addRecebimentoRubricaAPassagens({
        passagemIds: [args.passagemId],
        motorista: args.motorista,
        rubrica: args.rubrica,
        observacao: args.observacao,
      });
    },
    [addRecebimentoRubricaAPassagens],
  );

  const removeUnlinkedOccurrencesByIds = useCallback(
    (ids: readonly string[]) => {
      const idSet = new Set(ids.map((x) => x.trim()).filter(Boolean));
      if (idSet.size === 0) return;
      commitDoc((prev) => ({ items: prev.items.filter((i) => !idSet.has(i.id)) }));
    },
    [commitDoc],
  );

  const removeRecebimentoRubricaDaPassagem = useCallback(
    (args: { passagemId: string; motorista: string }) => {
      const passagemId = args.passagemId.trim();
      const motoristaKey = normalizeDriverKey(args.motorista) || args.motorista.trim().toLowerCase();
      if (!passagemId || !motoristaKey) return;
      commitDoc((prev) => {
        const nextItems = prev.items.map((item) => {
          if (item.id !== passagemId) return item;
          return {
            ...item,
            rubricasRecebimento: (item.rubricasRecebimento ?? []).filter(
              (r) => (normalizeDriverKey(r.motorista) || r.motorista.trim().toLowerCase()) !== motoristaKey,
            ),
          };
        });
        return { items: nextItems };
      });
    },
    [commitDoc],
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
      addRecebimentoRubricaAPassagens,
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
      addRecebimentoRubricaAPassagens,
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
