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
import { isPassagemNaoPassadaTexto } from "../lib/passagemServico";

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
  }) => Promise<string | undefined>;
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
  ) => Promise<void>;
  /** Acrescenta/atualiza a rubrica de recebimento de um motorista numa passagem existente. */
  addRecebimentoRubricaAPassagem: (args: {
    passagemId: string;
    motorista: string;
    rubrica: string;
    observacao?: string;
  }) => Promise<void>;
  /**
   * Acrescenta a mesma rubrica de recebimento a várias passagens numa única gravação
   * (evita corridas e escritas parciais na nuvem). Resolve quando a nuvem confirma (ou falha).
   */
  addRecebimentoRubricaAPassagens: (args: {
    passagemIds: readonly string[];
    motorista: string;
    rubrica: string;
    observacao?: string;
    /** Recebimento com a ressalva de que o serviço não foi passado (libera saídas de ambulância). */
    semPassagem?: boolean;
    /**
     * Se não houver nenhuma passagem a que associar o recebimento (ninguém passou o serviço),
     * cria uma passagem «Não passada» (sem motorista) neste dia «De» e anexa o recebimento a ela.
     */
    passagemNaoPassada?: { dataSaida: string; texto: string };
  }) => Promise<void>;
  /** Remove ocorrências/passagens pelos ids (ex.: limpar dados de exemplo). */
  removeUnlinkedOccurrencesByIds: (ids: readonly string[]) => void;
  /** Remove a rubrica de recebimento de um motorista numa passagem. */
  removeRecebimentoRubricaDaPassagem: (args: { passagemId: string; motorista: string }) => void;
  entriesForPdf: (dataSaida: string, tipo: DepartureType) => PdfOccurrenceEntry[];
};

const UnlinkedOccurrencesContext = createContext<UnlinkedOccurrencesContextValue | null>(null);
/** Janela mínima a ignorar snapshots remotos após mutação local. */
const SUPPRESS_REMOTE_MS = 12_000;
/** Enquanto há escrita em curso, prolonga o suppress para não perder o recebimento. */
const SUPPRESS_WHILE_WRITING_MS = 20_000;

type PersistWaiter = {
  resolve: () => void;
  reject: (err: unknown) => void;
};

type PersistJob = {
  next: UnlinkedOccurrencesDoc;
  base: UnlinkedOccurrencesDoc;
};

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
  const persistQueueRef = useRef<PersistJob | null>(null);
  const persistInFlightRef = useRef(false);
  const persistWaitersRef = useRef<PersistWaiter[]>([]);
  const { firebaseOnlyEnabled } = useSyncPreference();
  const useCloud = isFirebaseConfigured() && firebaseOnlyEnabled;

  const bumpLocalMutation = useCallback((ms: number = SUPPRESS_REMOTE_MS) => {
    const until = Date.now() + ms;
    if (until > suppressRemoteUntilRef.current) suppressRemoteUntilRef.current = until;
  }, []);

  const persistLocal = useCallback((next: UnlinkedOccurrencesDoc) => {
    docRef.current = next;
    void saveUnlinkedOccurrencesToIdb(next);
  }, []);

  const resolvePersistWaiters = useCallback((err?: unknown) => {
    const waiters = persistWaitersRef.current;
    persistWaitersRef.current = [];
    for (const w of waiters) {
      if (err !== undefined) w.reject(err);
      else w.resolve();
    }
  }, []);

  const flushPersistCloud = useCallback(async () => {
    if (!useCloud || persistInFlightRef.current) return;
    persistInFlightRef.current = true;
    let lastError: unknown;
    try {
      while (persistQueueRef.current) {
        const job = persistQueueRef.current;
        persistQueueRef.current = null;
        bumpLocalMutation(SUPPRESS_WHILE_WRITING_MS);
        try {
          const slim = await externalizeInlineRubricasInUnlinkedDoc(job.next);
          // Se chegou pedido mais recente durante o upload, descarta este write e faz o novo.
          if (persistQueueRef.current) continue;
          const mergedRaw = await writeMergedSotStateDocWithRetry(
            SOT_STATE_DOC.ocorrenciasDesvinculadas,
            job.base,
            slim,
            (base, server, local) => mergeUnlinkedOccurrencesDocs(base, server, local),
          );
          if (persistQueueRef.current) continue;
          const merged = normalizeUnlinkedOccurrencesDoc(mergedRaw);
          persistLocal(merged);
          applyingRemoteRef.current = true;
          setDoc(merged);
          lastError = undefined;
        } catch (e) {
          console.error("[SOT] Erro ao gravar ocorrências/passagens na nuvem (merge):", e);
          try {
            if (persistQueueRef.current) continue;
            const slim = await externalizeInlineRubricasInUnlinkedDoc(job.next);
            if (persistQueueRef.current) continue;
            await setSotStateDocWithRetry(SOT_STATE_DOC.ocorrenciasDesvinculadas, slim);
            persistLocal(slim);
            applyingRemoteRef.current = true;
            setDoc(slim);
            lastError = undefined;
          } catch (fallbackErr) {
            console.error("[SOT] Fallback gravação ocorrências desvinculadas:", fallbackErr);
            lastError = fallbackErr;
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
      }
    } finally {
      persistInFlightRef.current = false;
      if (persistQueueRef.current) {
        void flushPersistCloud();
      } else if (lastError !== undefined) {
        resolvePersistWaiters(lastError);
      } else {
        resolvePersistWaiters();
      }
    }
  }, [bumpLocalMutation, persistLocal, resolvePersistWaiters, useCloud]);

  const enqueuePersistCloud = useCallback(
    (next: UnlinkedOccurrencesDoc, baseSnapshot: UnlinkedOccurrencesDoc) => {
      if (!useCloud) return;
      const prev = persistQueueRef.current;
      // Coalesce: mantém o base da 1.ª mutação da cadeia e o next mais recente.
      persistQueueRef.current = {
        next,
        base: prev?.base ?? baseSnapshot,
      };
      bumpLocalMutation(SUPPRESS_WHILE_WRITING_MS);
      void flushPersistCloud();
    },
    [bumpLocalMutation, flushPersistCloud, useCloud],
  );

  const commitDoc = useCallback(
    (updater: (prev: UnlinkedOccurrencesDoc) => UnlinkedOccurrencesDoc): Promise<void> => {
      bumpLocalMutation();
      return new Promise<void>((resolve, reject) => {
        if (useCloud) {
          persistWaitersRef.current.push({ resolve, reject });
        }
        setDoc((prev) => {
          const baseSnapshot = docRef.current;
          const next = updater(prev);
          persistLocal(next);
          if (useCloud) {
            enqueuePersistCloud(next, baseSnapshot);
          } else {
            queueMicrotask(() => resolve());
          }
          return next;
        });
      });
    },
    [bumpLocalMutation, enqueuePersistCloud, persistLocal, useCloud],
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
                enqueuePersistCloud(local, local);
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
              enqueuePersistCloud(merged, remote);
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
  }, [useCloud, idbReady, enqueuePersistCloud, persistLocal]);

  const addUnlinkedOccurrence = useCallback(
    async (args: {
      dataSaida: string;
      tipo: DepartureType;
      texto: string;
      rubrica?: string;
      motorista?: string;
      placa?: string;
      checklistKey?: string;
      vistoriaInspectionId?: string;
    }): Promise<string | undefined> => {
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

      await commitDoc((prev) => ({ items: [...prev.items, newUnlinkedItem] }));
      return newUnlinkedItem.id;
    },
    [commitDoc],
  );

  const replaceUnlinkedOccurrences = useCallback(
    async (
      removeIds: readonly string[],
      add: {
        dataSaida: string;
        tipo: DepartureType;
        texto: string;
        rubrica?: string;
        motorista?: string;
      },
    ): Promise<void> => {
      const texto = add.texto.trim();
      const dataSaida = add.dataSaida.trim();
      if (!texto || !dataSaida) return;
      const idSet = new Set(removeIds.filter(Boolean));
      const rubrica = (add.rubrica ?? "").trim();
      const motorista = (add.motorista ?? "").trim();
      await commitDoc((prev) => {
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
    async (args: {
      passagemIds: readonly string[];
      motorista: string;
      rubrica: string;
      observacao?: string;
      semPassagem?: boolean;
      passagemNaoPassada?: { dataSaida: string; texto: string };
    }): Promise<void> => {
      const ids = [...new Set(args.passagemIds.map((x) => x.trim()).filter(Boolean))];
      const motorista = args.motorista.trim();
      const rubrica = args.rubrica.trim();
      const observacao = (args.observacao ?? "").trim();
      const semPassagem = args.semPassagem === true;
      const naoPassada = args.passagemNaoPassada;
      if ((ids.length === 0 && !naoPassada) || !motorista || !rubrica) return;
      const idSet = new Set(ids);
      const motoristaKey = normalizeDriverKey(motorista) || motorista.toLowerCase();
      await commitDoc((prev) => {
        let baseItems = prev.items;
        const idsAlvo = new Set(idSet);
        if (naoPassada && idsAlvo.size === 0) {
          const dataSaida = naoPassada.dataSaida.trim();
          const existente = baseItems.find(
            (i) =>
              i.tipo === "Ambulância" &&
              i.dataSaida.trim() === dataSaida &&
              isPassagemNaoPassadaTexto(i.texto),
          );
          if (existente) {
            idsAlvo.add(existente.id);
          } else {
            const novoId = newUnlinkedOccurrenceId();
            baseItems = [
              ...baseItems,
              {
                id: novoId,
                dataSaida,
                tipo: "Ambulância",
                texto: naoPassada.texto,
                rubrica: "",
                createdAt: Date.now(),
              },
            ];
            idsAlvo.add(novoId);
          }
        }
        const nextItems = baseItems.map((item) => {
          if (!idsAlvo.has(item.id)) return item;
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
                ...(semPassagem ? { semPassagem: true } : {}),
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
    async (args: {
      passagemId: string;
      motorista: string;
      rubrica: string;
      observacao?: string;
    }): Promise<void> => {
      await addRecebimentoRubricaAPassagens({
        passagemIds: [args.passagemId],
        motorista: args.motorista,
        rubrica: args.rubrica,
        observacao: args.observacao,
      });
    },
    [addRecebimentoRubricaAPassagens],
  );

  const removeUnlinkedOccurrencesByIds = useCallback(
    async (ids: readonly string[]) => {
      const idSet = new Set(ids.map((x) => x.trim()).filter(Boolean));
      if (idSet.size === 0) return;
      await commitDoc((prev) => ({ items: prev.items.filter((i) => !idSet.has(i.id)) }));
    },
    [commitDoc],
  );

  const removeRecebimentoRubricaDaPassagem = useCallback(
    async (args: { passagemId: string; motorista: string }) => {
      const passagemId = args.passagemId.trim();
      const motoristaKey = normalizeDriverKey(args.motorista) || args.motorista.trim().toLowerCase();
      if (!passagemId || !motoristaKey) return;
      await commitDoc((prev) => {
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
