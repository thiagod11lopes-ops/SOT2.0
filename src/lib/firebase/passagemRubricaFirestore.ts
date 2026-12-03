import { doc, getDoc, getFirestore, setDoc } from "firebase/firestore";
import { ensureFirebaseAuth } from "./auth";
import { getFirebaseApp } from "./config";
import {
  buildPassagemRubricaRef,
  isRubricaImageDataUrl,
  parsePassagemRubricaRef,
  parseVistoriaRubricaRef,
} from "../rubricaDrawing";
import { optimizeRubricaDataUrl } from "../rubricaOptimize";
import { normalizeDriverKey } from "../vistoriaInspectionShared";

const COLLECTION = "sot_state";
const DOC_PREFIX = "passagem_rubrica_v1_";

type RubricaDoc = {
  dataUrl?: string;
  updatedAt: number;
};

const cache = new Map<string, string>();

function storageDocRef(storageId: string) {
  return doc(getFirestore(getFirebaseApp()), COLLECTION, `${DOC_PREFIX}${storageId}`);
}

function sanitizeStorageId(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "_")
    .replace(/_+/g, "_")
    .slice(0, 140);
}

/** Id estável para a rubrica de quem passa o serviço. */
export function passagemRubricaStorageIdForPassagem(occurrenceId: string): string {
  return sanitizeStorageId(`pass_${occurrenceId}`);
}

/** Id estável para a rubrica de quem recebe (partilhável entre passagens do mesmo dia). */
export function passagemRubricaStorageIdForRecebimento(args: {
  dataSaidaPtBr: string;
  motorista: string;
}): string {
  const day = args.dataSaidaPtBr.trim().replace(/\//g, "-");
  const motorista = normalizeDriverKey(args.motorista) || "motorista";
  return sanitizeStorageId(`recv_${day}_${motorista}`);
}

export async function savePassagemRubricaByStorageId(args: {
  storageId: string;
  dataUrl: string;
}): Promise<string> {
  const storageId = sanitizeStorageId(args.storageId);
  let dataUrl = args.dataUrl.trim();
  if (!storageId || !dataUrl) return "";
  try {
    dataUrl = (await optimizeRubricaDataUrl(dataUrl)) || dataUrl;
  } catch (err) {
    console.warn("[SOT] Falha ao otimizar rubrica de passagem antes do save:", err);
  }
  await ensureFirebaseAuth();
  await setDoc(
    storageDocRef(storageId),
    { dataUrl, updatedAt: Date.now() } satisfies RubricaDoc,
    { merge: true },
  );
  const ref = buildPassagemRubricaRef(storageId);
  cache.set(ref, dataUrl);
  return ref;
}

export async function loadPassagemRubricaFromRef(refValue: string): Promise<string> {
  const parsed = parsePassagemRubricaRef(refValue);
  if (!parsed) return "";
  const ck = refValue.trim();
  if (cache.has(ck)) return cache.get(ck) ?? "";
  await ensureFirebaseAuth();
  const snap = await getDoc(storageDocRef(parsed.storageId));
  if (!snap.exists()) {
    cache.set(ck, "");
    return "";
  }
  const data = snap.data() as Partial<RubricaDoc>;
  const out = typeof data.dataUrl === "string" ? data.dataUrl.trim() : "";
  cache.set(ck, out);
  return out;
}

/** Resolve PNG embutido ou referência (passagem / vistoria) para data URL. */
export async function resolveRubricaValueToDataUrl(value: string | undefined | null): Promise<string> {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  if (isRubricaImageDataUrl(raw)) return raw;
  if (parsePassagemRubricaRef(raw)) return loadPassagemRubricaFromRef(raw);
  if (parseVistoriaRubricaRef(raw)) {
    const { loadVistoriaRubricaFromRef } = await import("./vistoriaRubricaFirestore");
    return loadVistoriaRubricaFromRef(raw);
  }
  return "";
}

export async function resolveRubricaMapToDataUrls(
  map: ReadonlyMap<string, string> | undefined | null,
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!map) return out;
  await Promise.all(
    [...map.entries()].map(async ([key, value]) => {
      const dataUrl = await resolveRubricaValueToDataUrl(value);
      if (dataUrl) out.set(key, dataUrl);
    }),
  );
  return out;
}
