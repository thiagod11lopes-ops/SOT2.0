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
/** Login real autenticado (e-mail/senha). Diferente do «operar como» do superutilizador. */
const AUTH_MOTORISTA_KEY = "sot_mobile_auth_motorista_v1";
/** E-mail Firebase da sessão autenticada (fonte de verdade do superutilizador). */
const AUTH_EMAIL_KEY = "sot_mobile_auth_email_v1";

/** True na app de saídas mobile (`#/saidas` ou shell mobile.html / Capacitor). */
export function isSaidasMobileRoute(): boolean {
  if (typeof window === "undefined") return false;
  if (/^#\/saidas(\/|$)/.test(window.location.hash)) return true;
  const path = window.location.pathname.toLowerCase();
  return (
    path.endsWith("/mobile.html") ||
    path.endsWith("mobile.html") ||
    path.endsWith("/saidas-mobile.html") ||
    path.endsWith("saidas-mobile.html")
  );
}

/** E-mail Firebase do superutilizador mobile (único critério). */
export const MOBILE_SUPERUSER_EMAIL = "thiagod11lopes@gmail.com";

export function isMobileSuperuserEmail(email: string | null | undefined): boolean {
  return normalizeAccessEmail(email ?? "") === MOBILE_SUPERUSER_EMAIL;
}

/**
 * @deprecated Preferir e-mail (`isMobileSuperuserEmail` / `isAuthMobileSuperuser`).
 * Mantido só para mensagens/compat; já não desbloqueia o superutilizador.
 */
export function isMobileSuperuserMotorista(_name: string | null | undefined): boolean {
  return false;
}

/** Superutilizador = e-mail da sessão (ou o passado explicitamente) é o autorizado. */
export function isMobileSuperuserIdentity(args: {
  motorista?: string | null;
  email?: string | null;
}): boolean {
  if (isMobileSuperuserEmail(args.email)) return true;
  if (args.email != null && String(args.email).trim() !== "") return false;
  return isMobileSuperuserEmail(loadAuthMobileEmail());
}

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

/** Motorista efectivo (processos / escala). Pode ser «operar como» se o auth for superutilizador. */
export function loadActiveMobileMotorista(): string | null {
  if (typeof localStorage === "undefined") return null;
  try {
    const raw = String(localStorage.getItem(ACTIVE_MOTORISTA_KEY) ?? "").trim();
    return raw || null;
  } catch {
    return null;
  }
}

/** Conta autenticada no aparelho (quem fez login com e-mail/senha). */
export function loadAuthMobileMotorista(): string | null {
  if (typeof localStorage === "undefined") return null;
  try {
    const raw = String(localStorage.getItem(AUTH_MOTORISTA_KEY) ?? "").trim();
    if (raw) return raw;
    // Compat: sessões antigas só tinham o activo.
    return loadActiveMobileMotorista();
  } catch {
    return null;
  }
}

export function setAuthMobileMotorista(motorista: string | null): void {
  if (typeof localStorage === "undefined") return;
  try {
    if (!motorista || !motorista.trim()) {
      localStorage.removeItem(AUTH_MOTORISTA_KEY);
      return;
    }
    localStorage.setItem(AUTH_MOTORISTA_KEY, motorista.trim());
  } catch {
    /* ignore */
  }
}

/** E-mail com que o motorista autenticou nesta sessão. */
export function loadAuthMobileEmail(): string | null {
  if (typeof localStorage === "undefined") return null;
  try {
    const raw = normalizeAccessEmail(String(localStorage.getItem(AUTH_EMAIL_KEY) ?? ""));
    if (raw && isPlausibleEmail(raw)) return raw;
    // Migração: sessões antigas só tinham nome — tenta o e-mail ligado ao motorista auth.
    const auth = String(localStorage.getItem(AUTH_MOTORISTA_KEY) ?? "").trim();
    if (!auth) return null;
    const linked = findMobileMotoristaCredentialByName(auth);
    if (!linked?.email) return null;
    localStorage.setItem(AUTH_EMAIL_KEY, linked.email);
    return linked.email;
  } catch {
    return null;
  }
}

export function setAuthMobileEmail(email: string | null): void {
  if (typeof localStorage === "undefined") return;
  try {
    const norm = normalizeAccessEmail(email ?? "");
    if (!norm || !isPlausibleEmail(norm)) {
      localStorage.removeItem(AUTH_EMAIL_KEY);
      return;
    }
    localStorage.setItem(AUTH_EMAIL_KEY, norm);
  } catch {
    /* ignore */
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

/**
 * True se a sessão mobile autenticou com thiagod11lopes@gmail.com.
 * No desktop / fora do shell mobile nunca activa.
 */
export function isAuthMobileSuperuser(): boolean {
  if (!isSaidasMobileRoute()) return false;
  return isMobileSuperuserEmail(loadAuthMobileEmail());
}

/**
 * Define o motorista efectivo. Só o superutilizador autenticado pode escolher outro nome.
 * Utilizadores normais ficam sempre iguais à própria conta.
 */
export function setOperarComoMotorista(motoristaAlvo: string): boolean {
  if (!isAuthMobileSuperuser()) return false;
  const alvo = motoristaAlvo.trim();
  if (!alvo) return false;
  setActiveMobileMotorista(alvo);
  return true;
}

export function clearMobileMotoristaSession(): void {
  setAuthMobileMotorista(null);
  setAuthMobileEmail(null);
  setActiveMobileMotorista(null);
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
