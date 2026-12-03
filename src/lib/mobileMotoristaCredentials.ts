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

/** True na app de saídas mobile (`#/saidas`). Superutilizador / última rubrica só aqui. */
export function isSaidasMobileRoute(): boolean {
  return typeof window !== "undefined" && /^#\/saidas(\/|$)/.test(window.location.hash);
}

/** E-mail Firebase do superutilizador mobile (Thiago Lopes). */
export const MOBILE_SUPERUSER_EMAIL = "thiagod11lopes@gmail.com";

export function isMobileSuperuserEmail(email: string | null | undefined): boolean {
  return normalizeAccessEmail(email ?? "") === MOBILE_SUPERUSER_EMAIL;
}

/**
 * Apenas o login do Thiago Lopes pode operar como outros motoristas
 * e reutilizar as últimas rubricas deles — e só na rota mobile.
 * Aceita variantes do nome (2°/2º/SG/só «Thiago Lopes»).
 */
export function isMobileSuperuserMotorista(name: string | null | undefined): boolean {
  const key = normalizeNameKey(name ?? "");
  if (!key) return false;
  if (key === "2°sg thiago lopes") return true;
  // Fallback: qualquer posto + «thiago lopes» (ex.: «1sg ef thiago lopes»).
  return /\bthiago lopes$/.test(key);
}

/** True se o nome ou o e-mail ligado à conta autenticada for o superutilizador. */
export function isMobileSuperuserIdentity(args: {
  motorista?: string | null;
  email?: string | null;
}): boolean {
  if (isMobileSuperuserMotorista(args.motorista)) return true;
  if (isMobileSuperuserEmail(args.email)) return true;
  const nome = (args.motorista ?? "").trim();
  if (!nome) return false;
  const linked = findMobileMotoristaCredentialByName(nome);
  return isMobileSuperuserEmail(linked?.email);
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
 * True se a conta autenticada é o superutilizador Thiago Lopes
 * e estamos na app mobile (`#/saidas`). No desktop nunca activa.
 */
export function isAuthMobileSuperuser(): boolean {
  if (!isSaidasMobileRoute()) return false;
  return isMobileSuperuserIdentity({ motorista: loadAuthMobileMotorista() });
}

/**
 * Define o motorista efectivo. Só o superutilizador autenticado pode escolher outro nome.
 * Utilizadores normais ficam sempre iguais à própria conta.
 */
export function setOperarComoMotorista(motoristaAlvo: string): boolean {
  if (!isSaidasMobileRoute()) return false;
  const auth = loadAuthMobileMotorista();
  if (!isMobileSuperuserIdentity({ motorista: auth })) return false;
  const alvo = motoristaAlvo.trim();
  if (!alvo) return false;
  setActiveMobileMotorista(alvo);
  return true;
}

export function clearMobileMotoristaSession(): void {
  setAuthMobileMotorista(null);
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
