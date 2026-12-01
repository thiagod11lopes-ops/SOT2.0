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
  normalizePassagemTextoPadrao,
  PASSAGEM_TEXTO_PADRAO_DEFAULT,
  resolvePassagemTextoPadrao,
} from "../lib/passagemTextoPadrao";
import { useSyncPreference } from "./sync-preference-context";

const IDB_KEY = "sot_passagem_texto_padrao";
const SUPPRESS_REMOTE_MS = 5000;

async function loadFromIdb(): Promise<string> {
  const v = await idbGetJson<unknown>(IDB_KEY);
  if (typeof v === "string") return v.trim();
  if (v && typeof v === "object" && typeof (v as { texto?: unknown }).texto === "string") {
    return String((v as { texto: string }).texto).trim();
  }
  return "";
}

async function saveToIdb(value: string): Promise<void> {
  await idbSetJson(IDB_KEY, value.trim());
}

function normalizePayload(raw: unknown): string {
  if (!raw || typeof raw !== "object") return "";
  const o = raw as Record<string, unknown>;
  return normalizePassagemTextoPadrao(o.texto);
}

type Value = {
  /** Texto guardado (pode estar vazio = usar padrão de fábrica). */
  textoStored: string;
  /** Texto efetivo usado no modal (nunca vazio). */
  textoPadrao: string;
  setTextoPadrao: (value: string) => void;
  resetTextoPadrao: () => void;
};

const Ctx = createContext<Value | null>(null);

export function PassagemTextoPadraoProvider({ children }: { children: ReactNode }) {
  const [textoStored, setTextoStoredState] = useState("");
  const [idbReady, setIdbReady] = useState(false);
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
      return;
    }
    void loadFromIdb().then((t) => {
      setTextoStoredState(t);
      setIdbReady(true);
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
          SOT_STATE_DOC.passagemTextoPadrao,
          (payload) => {
            if (cancelled) return;
            void (async () => {
              if (payload === null) return;
              if (Date.now() < suppressRemoteUntilRef.current) return;
              applyingRemoteRef.current = true;
              const next = normalizePayload(payload);
              setTextoStoredState(next);
              void saveToIdb(next);
              hydratedRef.current = true;
            })();
          },
          (err) => console.error("[SOT] Firestore texto passagem padrão:", err),
          { ignoreCachedSnapshotWhenOnline: true },
        );
      } catch (e) {
        console.error("[SOT] Firebase auth (texto passagem):", e);
      }
    })();
    return () => {
      cancelled = true;
      unsub?.();
    };
  }, [useCloud, idbReady]);

  useEffect(() => {
    if (!idbReady) return;
    void saveToIdb(textoStored);
  }, [textoStored, idbReady]);

  useEffect(() => {
    if (!idbReady || !hydratedRef.current || !useCloud) return;
    if (applyingRemoteRef.current) {
      applyingRemoteRef.current = false;
      return;
    }
    void setSotStateDocWithRetry(SOT_STATE_DOC.passagemTextoPadrao, {
      texto: textoStored.trim(),
    }).catch((e) => {
      console.error("[SOT] Gravar texto passagem na nuvem:", e);
    });
  }, [textoStored, useCloud, idbReady]);

  const setTextoPadrao = useCallback(
    (value: string) => {
      bumpLocalMutation();
      setTextoStoredState(value.trim());
    },
    [bumpLocalMutation],
  );

  const resetTextoPadrao = useCallback(() => {
    bumpLocalMutation();
    setTextoStoredState("");
  }, [bumpLocalMutation]);

  const textoPadrao = useMemo(
    () => resolvePassagemTextoPadrao(textoStored),
    [textoStored],
  );

  const value = useMemo(
    () => ({ textoStored, textoPadrao, setTextoPadrao, resetTextoPadrao }),
    [textoStored, textoPadrao, setTextoPadrao, resetTextoPadrao],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function usePassagemTextoPadrao() {
  const ctx = useContext(Ctx);
  if (!ctx) {
    throw new Error("usePassagemTextoPadrao deve ser usado dentro de PassagemTextoPadraoProvider");
  }
  return ctx;
}

export { PASSAGEM_TEXTO_PADRAO_DEFAULT };
