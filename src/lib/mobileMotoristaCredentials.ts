import { normalizeAccessEmail, isPlausibleEmail } from "./sotDesktopAccess";
import { normalizeDriverKey } from "./vistoriaInspectionShared";

/** Ligação local motorista ↔ e-mail (a senha fica no Firebase Auth). */
export type MobileMotoristaCredential = {
  motorista: string;
  email: string;
  updatedAt: number;
};

const STORAGE_KEY = "sot_mobile_motorista_credentials_v2";
const LEGACY_STORAGE_KEY = "sot_mobile_motorista_credentials_v1";
const ACTIVE_MOTORISTA_KEY = "sot_mobile_logged_motorista_v1";

function normalizeNameKey(value: string): string {
  return normalizeDriverKey(value);
}

function migrateLegacyCredentialsIfNeeded(): void {
  if (typeof localStorage === "undefined") return;
  try {
    if (localStorage.getItem(STORAGE_KEY)) return;
    const legacyRaw = localStorage.getItem(LEGACY_STORAGE_KEY);
    if (!legacyRaw) return;
    // Formato antigo: só nome+senha local — sem e-mail. Descarta e força novo registo.
    localStorage.removeItem(LEGACY_STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

export function loadMobileMotoristaCredentials(): MobileMotoristaCredential[] {
  if (typeof localStorage === "undefined") return [];
  migrateLegacyCredentialsIfNeeded();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Array<Record<string, unknown>>;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((row) => ({
        motorista: String(row.motorista ?? "").trim(),
        email: normalizeAccessEmail(String(row.email ?? "")),
        updatedAt: Number(row.updatedAt ?? 0) || 0,
      }))
      .filter((x) => x.motorista.length > 0 && isPlausibleEmail(x.email))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    return [];
  }
}

export function saveMobileMotoristaCredentials(list: MobileMotoristaCredential[]): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  } catch {
    /* ignore */
  }
}

export function upsertMobileMotoristaCredential(args: {
  motorista: string;
  email: string;
  now?: number;
}): MobileMotoristaCredential[] {
  const motorista = args.motorista.trim();
  const email = normalizeAccessEmail(args.email);
  if (!motorista || !isPlausibleEmail(email)) return loadMobileMotoristaCredentials();
  const now = args.now ?? Date.now();
  const key = normalizeNameKey(motorista);
  const current = loadMobileMotoristaCredentials();
  const next = current.filter((x) => normalizeNameKey(x.motorista) !== key);
  next.unshift({ motorista, email, updatedAt: now });
  saveMobileMotoristaCredentials(next);
  return next;
}

export function removeMobileMotoristaCredential(motorista: string): MobileMotoristaCredential[] {
  const key = normalizeNameKey(motorista);
  const current = loadMobileMotoristaCredentials();
  const next = current.filter((x) => normalizeNameKey(x.motorista) !== key);
  saveMobileMotoristaCredentials(next);
  return next;
}

export function findMobileMotoristaCredentialByName(
  motorista: string,
): MobileMotoristaCredential | null {
  const key = normalizeNameKey(motorista);
  const list = loadMobileMotoristaCredentials();
  return list.find((x) => normalizeNameKey(x.motorista) === key) ?? null;
}

export function loadActiveMobileMotorista(): string | null {
  if (typeof localStorage === "undefined") return null;
  try {
    const raw = String(localStorage.getItem(ACTIVE_MOTORISTA_KEY) ?? "").trim();
    return raw || null;
  } catch {
    return null;
  }
}

export function setActiveMobileMotorista(motorista: string | null): void {
  if (typeof localStorage === "undefined") return;
  try {
    if (!motorista || !motorista.trim()) {
      localStorage.removeItem(ACTIVE_MOTORISTA_KEY);
      window.dispatchEvent(new Event("sot-mobile-motorista"));
      return;
    }
    localStorage.setItem(ACTIVE_MOTORISTA_KEY, motorista.trim());
    window.dispatchEvent(new Event("sot-mobile-motorista"));
  } catch {
    /* ignore */
  }
}

export const MOBILE_OPEN_MOTORISTA_LOGIN_EVENT = "sot-mobile-open-motorista-login";

export type OpenMobileMotoristaLoginDetail = {
  motorista?: string;
  reason?: string;
};

/** Abre o modal de login do motorista (escutado em `SaidasLayout`). */
export function openMobileMotoristaLogin(detail?: OpenMobileMotoristaLoginDetail): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent(MOBILE_OPEN_MOTORISTA_LOGIN_EVENT, {
      detail: {
        motorista: detail?.motorista?.trim() || "",
        reason: detail?.reason?.trim() || "",
      },
    }),
  );
}

/** Primeiro nome útil no campo «Motoristas» da saída (para pré-preencher o login). */
export function firstMotoristaFromField(field: string): string {
  return (
    field
      .split(/[;,/]+/)
      .map((x) => x.trim())
      .find((x) => x.length > 0) ?? ""
  );
}
