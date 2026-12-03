import { useEffect, useMemo, useRef, useState } from "react";
import { NavLink, Outlet } from "react-router-dom";
import { Ambulance, Building2 } from "lucide-react";
import { DepartureOcorrenciasCreateModal } from "../components/departure-ocorrencias-create-modal";
import { Button } from "../components/ui/button";
import { useCatalogItems } from "../context/catalog-items-context";
import { useDepartures } from "../context/departures-context";
import {
  clearMobileMotoristaSession,
  findMobileMotoristaCredentialByName,
  isMobileSuperuserEmail,
  loadActiveMobileMotorista,
  loadAuthMobileEmail,
  loadAuthMobileMotorista,
  MOBILE_OPEN_MOTORISTA_LOGIN_EVENT,
  setActiveMobileMotorista,
  setAuthMobileEmail,
  setAuthMobileMotorista,
  setOperarComoMotorista,
  upsertMobileMotoristaCredential,
  type OpenMobileMotoristaLoginDetail,
} from "../lib/mobileMotoristaCredentials";
import {
  createMobileMotoristaAccount,
  sendMobileMotoristaPasswordReset,
  signInMobileMotorista,
} from "../lib/firebase/sotDesktopAccessAuth";
import { isFirebaseConfigured } from "../lib/firebase/config";
import {
  accessAuthErrorMessage,
  isPlausibleEmail,
  normalizeAccessEmail,
} from "../lib/sotDesktopAccess";
import { cn } from "../lib/utils";
import { useDetalheServico } from "../context/detalhe-servico-context";
import { useUnlinkedOccurrences } from "../context/unlinked-occurrences-context";
import { resolveBloqueioRegistroPorPassagemPendente } from "../lib/passagemServico";
import { getVistoriaCloudState, subscribeVistoriaCloudStateChange } from "../lib/vistoriaCloudState";
import { normalizeDriverKey } from "../lib/vistoriaInspectionShared";
import {
  clearPushSubscription,
  ensurePushSubscription,
  requestNotificationPermissionIfNeeded,
  showLocalAlarmNotification,
} from "../lib/mobilePushNotifications";
import {
  getMobileDemoKind,
  isMobileDemoModeActive,
  MOBILE_DEMO_MODE_EVENT,
  type MobileDemoExampleKind,
} from "../lib/mobileDemoExamples";
import {
  resolveMobileMotoristaPendencias,
  shouldFirePendenciaNotification,
  VISTORIA_PENDENCIA_HORA,
  VISTORIA_PENDENCIA_MINUTO,
} from "../lib/mobileMotoristaPendencias";
import { getCurrentDatePtBr } from "../lib/dateFormat";
import {
  disableMobilePushSubscriptionForMotorista,
  saveMobilePushSubscriptionForMotorista,
} from "../lib/firebase/mobilePushSubscriptions";
import { SaidasMobileHeader } from "./saidas-mobile-header";
import { MobileVistoriaFullscreen } from "./mobile-vistoria-fullscreen";
import { SaidasMobileDetalheServicoModal } from "./saidas-mobile-detalhe-servico-modal";
import { PassagemServicoModal } from "./passagem-servico-modal";
import { useSaidasMobileFilterDate } from "./saidas-mobile-filter-date-context";
import { MOBILE_MODAL_OVERLAY_CLASS } from "./mobileModalOverlayClass";
import { useMobileLoadingOverlay } from "./mobile-loading-context";
import { useMobileNavigationActive } from "./mobile-navigation-mode";

type AlarmesConfig = {
  beforeDepartureEnabled: boolean;
  beforeDepartureMinutes: number;
  beforeDepartureSound: "som1" | "som2" | "som3" | "som4" | "som5";
  vistoriaPendenteEnabled: boolean;
  vistoriaPendenteTime: string;
  vistoriaPendenteSound: "som1" | "som2" | "som3" | "som4" | "som5";
};

const ALARMES_CONFIG_KEY = "sot_alarmes_config_v1";
const DEFAULT_ALARMES_CONFIG: AlarmesConfig = {
  beforeDepartureEnabled: false,
  beforeDepartureMinutes: 15,
  beforeDepartureSound: "som1",
  vistoriaPendenteEnabled: true,
  vistoriaPendenteTime: `${String(VISTORIA_PENDENCIA_HORA).padStart(2, "0")}:${String(VISTORIA_PENDENCIA_MINUTO).padStart(2, "0")}`,
  vistoriaPendenteSound: "som1",
};

function loadAlarmesConfig(): AlarmesConfig {
  if (typeof localStorage === "undefined") return DEFAULT_ALARMES_CONFIG;
  try {
    const raw = localStorage.getItem(ALARMES_CONFIG_KEY);
    if (!raw) return DEFAULT_ALARMES_CONFIG;
    const parsed = JSON.parse(raw) as Partial<AlarmesConfig>;
    const n = Number(parsed.beforeDepartureMinutes);
    const isValidSound = (s: unknown): s is AlarmesConfig["beforeDepartureSound"] =>
      s === "som1" || s === "som2" || s === "som3" || s === "som4" || s === "som5";
    return {
      beforeDepartureEnabled: Boolean(parsed.beforeDepartureEnabled),
      beforeDepartureMinutes: Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 15,
      beforeDepartureSound: isValidSound(parsed.beforeDepartureSound)
        ? parsed.beforeDepartureSound
        : DEFAULT_ALARMES_CONFIG.beforeDepartureSound,
      vistoriaPendenteEnabled: Boolean(parsed.vistoriaPendenteEnabled),
      vistoriaPendenteTime:
        typeof parsed.vistoriaPendenteTime === "string" && /^\d{2}:\d{2}$/.test(parsed.vistoriaPendenteTime)
          ? parsed.vistoriaPendenteTime
          : DEFAULT_ALARMES_CONFIG.vistoriaPendenteTime,
      vistoriaPendenteSound: isValidSound(parsed.vistoriaPendenteSound)
        ? parsed.vistoriaPendenteSound
        : DEFAULT_ALARMES_CONFIG.vistoriaPendenteSound,
    };
  } catch {
    return DEFAULT_ALARMES_CONFIG;
  }
}

function todayIsoLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function parsePtBrDateAndTimeToLocal(datePtBr: string, timeHhMm: string): Date | null {
  const dm = datePtBr.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  const tm = timeHhMm.match(/^(\d{2}):(\d{2})$/);
  if (!dm || !tm) return null;
  const day = Number(dm[1]);
  const month = Number(dm[2]) - 1;
  const year = Number(dm[3]);
  const hour = Number(tm[1]);
  const minute = Number(tm[2]);
  if (!Number.isFinite(day + month + year + hour + minute)) return null;
  return new Date(year, month, day, hour, minute, 0, 0);
}

async function ativarAvisoNoCelular(motorista: string, renew = false): Promise<void> {
  const nome = motorista.trim();
  if (!nome) return;
  const permission = await requestNotificationPermissionIfNeeded();
  if (permission !== "granted") return;
  const subscription = await ensurePushSubscription({ renew });
  if (!subscription) return;
  await saveMobilePushSubscriptionForMotorista(nome, subscription);
}

export function SaidasLayout() {
  const { runWithTrackedProgress } = useMobileLoadingOverlay();
  /**
   * Quando o modal de navegação em ecrã cheio estiver aberto, escondemos o
   * cabeçalho (Detalhe de Serviço, Vistoria, Escala do Pão, Vistoria
   * Administrativa, Cadastro de motorista) e a barra inferior
   * (Administrativas/Ambulância). Assim o motorista vê apenas o mapa.
   */
  const navigationActive = useMobileNavigationActive();
  const { departures } = useDepartures();
  const { bundle: detalheServicoBundle } = useDetalheServico();
  const { items: unlinkedOccurrenceItems } = useUnlinkedOccurrences();
  const { items: catalogItems } = useCatalogItems();
  const { filterDatePtBr } = useSaidasMobileFilterDate();
  const [detalheServicoOpen, setDetalheServicoOpen] = useState(false);
  const [ocorrenciasModalOpen, setOcorrenciasModalOpen] = useState(false);
  const [passagemServicoOpen, setPassagemServicoOpen] = useState(false);
  const [vistoriaMobileOpen, setVistoriaMobileOpen] = useState(false);
  const [demoLaunchKind, setDemoLaunchKind] = useState<MobileDemoExampleKind | null>(
    () => getMobileDemoKind(),
  );
  const [vistoriaCloudTick, setVistoriaCloudTick] = useState(0);

  useEffect(() => {
    const sync = () => setDemoLaunchKind(getMobileDemoKind());
    window.addEventListener(MOBILE_DEMO_MODE_EVENT, sync);
    return () => window.removeEventListener(MOBILE_DEMO_MODE_EVENT, sync);
  }, []);

  useEffect(() => {
    return subscribeVistoriaCloudStateChange(() => {
      setVistoriaCloudTick((n) => n + 1);
    });
  }, []);

  const [vistoriaAdministrativaMotorista, setVistoriaAdministrativaMotorista] = useState<string | null>(null);
  const [vistoriaAdminModalOpen, setVistoriaAdminModalOpen] = useState(false);
  const [vistoriaAdminMotoristaId, setVistoriaAdminMotoristaId] = useState("");
  const [cadastroCredModalOpen, setCadastroCredModalOpen] = useState(false);
  const [cadastroMotorista, setCadastroMotorista] = useState("");
  const [cadastroEmail, setCadastroEmail] = useState("");
  const [cadastroSenha, setCadastroSenha] = useState("");
  const [cadastroSenhaConfirm, setCadastroSenhaConfirm] = useState("");
  const [cadastroLoginHint, setCadastroLoginHint] = useState("");
  const [cadastroErro, setCadastroErro] = useState("");
  const [cadastroInfo, setCadastroInfo] = useState("");
  const [cadastroBusy, setCadastroBusy] = useState(false);
  const [motoristaLogadoMobile, setMotoristaLogadoMobile] = useState<string | null>(
    () => loadActiveMobileMotorista(),
  );
  const [authMotoristaMobile, setAuthMotoristaMobile] = useState<string | null>(
    () => loadAuthMobileMotorista(),
  );
  const [authEmailMobile, setAuthEmailMobile] = useState<string | null>(() => loadAuthMobileEmail());
  const loginObrigatorio = !motoristaLogadoMobile?.trim();
  const superuserAuth = isMobileSuperuserEmail(authEmailMobile);

  const motoristaPendencias = useMemo(() => {
    void vistoriaCloudTick;
    if (isMobileDemoModeActive() || Boolean(demoLaunchKind)) {
      return resolveMobileMotoristaPendencias({
        motorista: null,
        bundle: null,
        unlinkedItems: [],
        assignments: [],
        inspections: [],
      });
    }
    const cloud = getVistoriaCloudState();
    return resolveMobileMotoristaPendencias({
      motorista: motoristaLogadoMobile,
      bundle: detalheServicoBundle,
      unlinkedItems: unlinkedOccurrenceItems,
      assignments: cloud.assignments,
      inspections: cloud.inspections,
      dataParaPtBr: filterDatePtBr || getCurrentDatePtBr(),
    });
  }, [
    motoristaLogadoMobile,
    detalheServicoBundle,
    unlinkedOccurrenceItems,
    filterDatePtBr,
    vistoriaCloudTick,
    demoLaunchKind,
  ]);

  useEffect(() => {
    const onOpenLogin = (event: Event) => {
      const detail = (event as CustomEvent<OpenMobileMotoristaLoginDetail>).detail;
      const sugestao = String(detail?.motorista ?? "").trim();
      const reason = String(detail?.reason ?? "").trim();
      setCadastroMotorista(sugestao);
      const linked = sugestao ? findMobileMotoristaCredentialByName(sugestao) : null;
      setCadastroEmail(linked?.email ?? "");
      setCadastroSenha("");
      setCadastroSenhaConfirm("");
      setCadastroErro("");
      setCadastroInfo("");
      setCadastroLoginHint(
        reason === "iniciar-saida"
          ? "Para iniciar a saída, selecione o seu nome e entre com e-mail e senha."
          : "",
      );
      setCadastroCredModalOpen(true);
    };
    window.addEventListener(MOBILE_OPEN_MOTORISTA_LOGIN_EVENT, onOpenLogin as EventListener);
    return () =>
      window.removeEventListener(MOBILE_OPEN_MOTORISTA_LOGIN_EVENT, onOpenLogin as EventListener);
  }, []);

  useEffect(() => {
    if (!loginObrigatorio) return;
    setCadastroCredModalOpen(true);
    setCadastroLoginHint((prev) =>
      prev.includes("iniciar a saída")
        ? prev
        : "Login obrigatório. Selecione o seu nome, informe e-mail e senha. O acesso fica guardado neste aparelho até sair.",
    );
  }, [loginObrigatorio]);

  useEffect(() => {
    const nome = cadastroMotorista.trim();
    if (!nome) return;
    const linked = findMobileMotoristaCredentialByName(nome);
    if (linked?.email) setCadastroEmail(linked.email);
  }, [cadastroMotorista]);

  useEffect(() => {
    const nome = motoristaLogadoMobile?.trim();
    if (!nome) return;
    if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
    void ativarAvisoNoCelular(nome);
  }, [motoristaLogadoMobile]);
  const [alarmToast, setAlarmToast] = useState<{ title: string; body: string } | null>(null);
  const alarmesStateRef = useRef<{ lastDepartureKey: string; lastVistoriaKey: string }>({
    lastDepartureKey: "",
    lastVistoriaKey: "",
  });

  function playAlarmBeep(sound: AlarmesConfig["beforeDepartureSound"]) {
    if (typeof window === "undefined") return;
    const Ctx = window.AudioContext || (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    try {
      const ctx = new Ctx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = 880;
      gain.gain.value = 0.001;
      osc.connect(gain);
      gain.connect(ctx.destination);
      const now = ctx.currentTime;
      const freq =
        sound === "som1" ? 880 : sound === "som2" ? 740 : sound === "som3" ? 988 : sound === "som4" ? 660 : 523;
      const duration = sound === "som5" ? 0.42 : sound === "som3" ? 0.24 : 0.3;
      osc.frequency.value = freq;
      gain.gain.exponentialRampToValueAtTime(0.12, now + 0.02);
      if (sound === "som4") {
        osc.frequency.setValueAtTime(freq, now);
        osc.frequency.linearRampToValueAtTime(freq * 1.35, now + duration * 0.75);
      }
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
      osc.start(now);
      osc.stop(now + duration + 0.02);
      window.setTimeout(() => void ctx.close(), 650);
    } catch {
      /* ignore */
    }
  }

  // eslint-disable-next-line react-hooks/exhaustive-deps -- Função de utilidade que não precisa de useCallback
  function notifyAlarm(title: string, body: string, sound: AlarmesConfig["beforeDepartureSound"]): void {
    if (typeof window === "undefined") return;
    playAlarmBeep(sound);
    setAlarmToast({ title, body });
    void showLocalAlarmNotification(title, { body, tag: "sot-mobile-alarm", requireInteraction: true });
  }

  const motoristasCatalogoOrdenados = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const m of catalogItems.motoristas) {
      const t = m.trim();
      if (!t) continue;
      const k = t.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(m);
    }
    return out.sort((a, b) => a.localeCompare(b, "pt-BR"));
  }, [catalogItems.motoristas]);

  function closeCadastroCredModal() {
    if (loginObrigatorio) return;
    setCadastroCredModalOpen(false);
    setCadastroMotorista("");
    setCadastroEmail("");
    setCadastroSenha("");
    setCadastroSenhaConfirm("");
    setCadastroErro("");
    setCadastroInfo("");
    setCadastroLoginHint("");
    window.dispatchEvent(new Event("sot-mobile-motorista-login-cancelled"));
  }

  function concluirLoginMotorista(motorista: string, email: string, fromIniciarSaida: boolean) {
    const emailNorm = normalizeAccessEmail(email);
    upsertMobileMotoristaCredential({ motorista, email: emailNorm });
    setAuthMobileMotorista(motorista);
    setAuthMobileEmail(emailNorm);
    setAuthMotoristaMobile(motorista);
    setAuthEmailMobile(emailNorm);
    setActiveMobileMotorista(motorista);
    setMotoristaLogadoMobile(motorista);
    void ativarAvisoNoCelular(motorista, true);
    setCadastroCredModalOpen(false);
    setCadastroMotorista("");
    setCadastroEmail("");
    setCadastroSenha("");
    setCadastroSenhaConfirm("");
    setCadastroErro("");
    setCadastroInfo("");
    setCadastroLoginHint("");
    // Edição de saídas é bloqueada à parte (cartões); login/vistoria/ocorrências ficam livres.
    if (fromIniciarSaida) {
      const bloqueio = resolveBloqueioRegistroPorPassagemPendente(
        detalheServicoBundle,
        unlinkedOccurrenceItems,
        motorista,
      );
      if (bloqueio.blocked) {
        window.alert(bloqueio.message);
        window.dispatchEvent(new Event("sot-mobile-motorista-login-cancelled"));
        return;
      }
    }
    if (!fromIniciarSaida) {
      if (isMobileSuperuserEmail(emailNorm)) {
        window.alert(
          `Login efetuado como ${motorista}. Pode selecionar outro motorista no ícone de utilizadores (ao lado da escala do pão) e usar a última rubrica dele nos processos.`,
        );
      } else {
        window.alert(`Login efetuado como ${motorista}. O acesso ficou guardado neste aparelho.`);
      }
    }
  }

  async function handleSalvarCadastroCred() {
    const motorista = cadastroMotorista.trim();
    const email = normalizeAccessEmail(cadastroEmail);
    const senha = cadastroSenha.trim();
    const confirma = cadastroSenhaConfirm.trim();
    const fromIniciarSaida = cadastroLoginHint.includes("iniciar a saída");
    const existing = findMobileMotoristaCredentialByName(motorista);
    const primeiroAcessoNesteAparelho = !existing;

    setCadastroErro("");
    setCadastroInfo("");

    if (!motorista) {
      setCadastroErro("Selecione o seu nome na lista de motoristas.");
      return;
    }
    if (!isPlausibleEmail(email)) {
      setCadastroErro("Informe um e-mail válido.");
      return;
    }
    if (senha.length < 6) {
      setCadastroErro("A senha precisa ter pelo menos 6 caracteres.");
      return;
    }
    if (primeiroAcessoNesteAparelho && senha !== confirma) {
      setCadastroErro("A confirmação da senha não confere.");
      return;
    }
    if (!isFirebaseConfigured()) {
      setCadastroErro("Firebase não está configurado neste aparelho. Não é possível autenticar.");
      return;
    }

    setCadastroBusy(true);
    try {
      if (primeiroAcessoNesteAparelho) {
        try {
          await createMobileMotoristaAccount(email, senha);
        } catch (createErr) {
          const code =
            typeof createErr === "object" && createErr && "code" in createErr
              ? String((createErr as { code: string }).code)
              : "";
          if (code === "auth/email-already-in-use") {
            await signInMobileMotorista(email, senha);
          } else {
            throw createErr;
          }
        }
      } else {
        await signInMobileMotorista(email, senha);
      }
      concluirLoginMotorista(motorista, email, fromIniciarSaida);
    } catch (error) {
      setCadastroErro(accessAuthErrorMessage(error));
    } finally {
      setCadastroBusy(false);
    }
  }

  async function handleRecuperarSenhaMotorista() {
    const email = normalizeAccessEmail(cadastroEmail);
    setCadastroErro("");
    setCadastroInfo("");
    if (!isPlausibleEmail(email)) {
      setCadastroErro("Informe o e-mail para receber o link de recuperação.");
      return;
    }
    if (!isFirebaseConfigured()) {
      setCadastroErro("Firebase não está configurado neste aparelho.");
      return;
    }
    setCadastroBusy(true);
    try {
      await sendMobileMotoristaPasswordReset(email);
      setCadastroInfo("Enviámos um link de recuperação para o e-mail informado. Verifique a caixa de entrada.");
    } catch (error) {
      setCadastroErro(accessAuthErrorMessage(error));
    } finally {
      setCadastroBusy(false);
    }
  }

  async function handlePermitirNotificacoesNoLogin() {
    const permission = await requestNotificationPermissionIfNeeded();
    if (permission !== "granted") {
      if (permission === "denied") {
        window.alert("Notificações bloqueadas neste navegador. Ative nas permissões do sistema/navegador.");
      } else if (permission === "unsupported") {
        window.alert("Este dispositivo/navegador não suporta notificações push.");
      }
      return;
    }
    const motorista = cadastroMotorista.trim() || motoristaLogadoMobile?.trim() || "";
    if (!motorista) {
      window.alert("Permissão concedida. Agora selecione o motorista e toque em Guardar para finalizar o login.");
      return;
    }
    const subscription = await ensurePushSubscription({ renew: true });
    if (!subscription) {
      window.alert("Permissão concedida, mas não foi possível registrar o dispositivo para push.");
      return;
    }
    await saveMobilePushSubscriptionForMotorista(motorista, subscription);
    window.alert(`Notificações ativadas para ${motorista} neste celular.`);
  }

  function handleLogoutMotoristaMobile() {
    const auth = authMotoristaMobile?.trim() || motoristaLogadoMobile?.trim() || "";
    if (auth) {
      void disableMobilePushSubscriptionForMotorista(auth);
      void clearPushSubscription();
    }
    clearMobileMotoristaSession();
    setAuthMotoristaMobile(null);
    setAuthEmailMobile(null);
    setMotoristaLogadoMobile(null);
  }

  function handleOperarComoChange(nome: string) {
    if (!setOperarComoMotorista(nome)) {
      window.alert("Apenas o login com thiagod11lopes@gmail.com pode operar como outros motoristas.");
      return;
    }
    setMotoristaLogadoMobile(nome.trim());
  }

  function closeVistoriaAdminModal() {
    setVistoriaAdminModalOpen(false);
    setVistoriaAdminMotoristaId("");
  }

  function handleVistoriaAdminMotoristaOk() {
    const m = vistoriaAdminMotoristaId.trim();
    if (!m) {
      window.alert("Selecione o motorista que será o vistoriador.");
      return;
    }
    setVistoriaAdministrativaMotorista(m);
    closeVistoriaAdminModal();
    setVistoriaMobileOpen(true);
  }

  function waitForMobileModalLoad(
    progressEvent: string,
    readyEvent: string,
    progress: { setProgress: (value: number) => void },
  ): Promise<void> {
    return new Promise<void>((resolve) => {
      let done = false;
      const onProgress = (event: Event) => {
        const custom = event as CustomEvent<number>;
        progress.setProgress(custom.detail);
      };
      const timer = window.setTimeout(() => {
        if (done) return;
        done = true;
        progress.setProgress(100);
        window.removeEventListener(progressEvent, onProgress as EventListener);
        window.removeEventListener(readyEvent, onReady as EventListener);
        resolve();
      }, 9000);
      const onReady = () => {
        if (done) return;
        done = true;
        progress.setProgress(100);
        window.clearTimeout(timer);
        window.removeEventListener(progressEvent, onProgress as EventListener);
        window.removeEventListener(readyEvent, onReady as EventListener);
        resolve();
      };
      window.addEventListener(progressEvent, onProgress as EventListener);
      window.addEventListener(readyEvent, onReady as EventListener);
    });
  }

  function openVistoriaWithFirebaseProgress() {
    void runWithTrackedProgress(
      async (progress) => {
        progress.setProgress(5);
        setVistoriaAdministrativaMotorista(null);
        setVistoriaMobileOpen(true);
        progress.setProgress(12);
        await waitForMobileModalLoad(
          "sot-mobile-vistoria-progress",
          "sot-mobile-vistoria-ready",
          progress,
        );
      },
      { label: "Sincronizando calendário e placas com o Firebase...", minDurationMs: 300 },
    );
  }

  useEffect(() => {
    if (!alarmToast) return;
    const t = window.setTimeout(() => setAlarmToast(null), 7000);
    return () => window.clearTimeout(t);
  }, [alarmToast]);

  useEffect(() => {
    void requestNotificationPermissionIfNeeded();
  }, []);

  useEffect(() => {
    if (!motoristaLogadoMobile?.trim()) return;
    let cancelled = false;
    void (async () => {
      const permission = await requestNotificationPermissionIfNeeded();
      if (cancelled || permission !== "granted") return;
      const subscription = await ensurePushSubscription();
      if (cancelled || !subscription) return;
      await saveMobilePushSubscriptionForMotorista(motoristaLogadoMobile, subscription);
    })();
    return () => {
      cancelled = true;
    };
  }, [motoristaLogadoMobile]);

  useEffect(() => {
    if (!motoristaLogadoMobile?.trim()) return;
    const motoristaLogado = motoristaLogadoMobile.trim();
    let cancelled = false;
    let timer: number | null = null;

    function driverMatchesDepartureField(field: string, motorista: string): boolean {
      const nk = normalizeDriverKey(motorista);
      if (!nk) return false;
      const tokens = field
        .split(/[;,/]+/)
        .map((x) => x.trim())
        .filter(Boolean);
      return tokens.some((t) => normalizeDriverKey(t) === nk);
    }

    async function tick() {
      if (cancelled) return;
      const config = loadAlarmesConfig();
      const motorista = motoristaLogado;
      const now = new Date();
      const dayIso = todayIsoLocal();

      if (config.beforeDepartureEnabled) {
        const leadMin = Math.max(0, config.beforeDepartureMinutes);
        for (const row of departures) {
          if (!driverMatchesDepartureField(row.motoristas ?? "", motorista)) continue;
          const time = (row.horaSaida || row.horaPedido || "").trim();
          const date = (row.dataSaida || row.dataPedido || "").trim();
          const dt = parsePtBrDateAndTimeToLocal(date, time);
          if (!dt) continue;
          const alarmAt = new Date(dt.getTime() - leadMin * 60_000);
          const delta = now.getTime() - alarmAt.getTime();
          if (delta < 0 || delta > 60_000) continue;
          const fireKey = `dep:${dayIso}:${row.id}:${leadMin}`;
          if (alarmesStateRef.current.lastDepartureKey === fireKey) continue;
          alarmesStateRef.current.lastDepartureKey = fireKey;
          notifyAlarm(
            "Alarme de saída",
            `${motorista}: saída às ${time || "--:--"} (${leadMin} min antes).`,
            config.beforeDepartureSound,
          );
          break;
        }
      }

      if (!isMobileDemoModeActive()) {
        const cloud = getVistoriaCloudState();
        const pend = resolveMobileMotoristaPendencias({
          motorista,
          bundle: detalheServicoBundle,
          unlinkedItems: unlinkedOccurrenceItems,
          assignments: cloud.assignments,
          inspections: cloud.inspections,
          now,
          dataParaPtBr: getCurrentDatePtBr(),
        });

        if (pend.passagemPendente && shouldFirePendenciaNotification({
          tipo: "passagem",
          motorista,
          dayIso,
        })) {
          notifyAlarm(
            "Passagem de serviço pendente",
            pend.passagemMensagem || `${motorista}: há pendência de passagem/recebimento.`,
            config.beforeDepartureSound,
          );
        }

        const vistoriaAlarmTime =
          typeof config.vistoriaPendenteTime === "string" && /^\d{2}:\d{2}$/.test(config.vistoriaPendenteTime)
            ? config.vistoriaPendenteTime
            : `${String(VISTORIA_PENDENCIA_HORA).padStart(2, "0")}:${String(VISTORIA_PENDENCIA_MINUTO).padStart(2, "0")}`;
        const [hh, mm] = vistoriaAlarmTime.split(":").map(Number);
        const afterDeadline =
          now.getHours() > hh || (now.getHours() === hh && now.getMinutes() >= mm);
        const atExactMinute = now.getHours() === hh && now.getMinutes() === mm;
        const shouldNotifyVistoria =
          (config.vistoriaPendenteEnabled !== false) &&
          pend.vistoriaPendente &&
          (atExactMinute || afterDeadline);

        if (
          shouldNotifyVistoria &&
          shouldFirePendenciaNotification({ tipo: "vistoria", motorista, dayIso })
        ) {
          const fireKey = `vis:${dayIso}:${normalizeDriverKey(motorista)}`;
          if (alarmesStateRef.current.lastVistoriaKey !== fireKey) {
            alarmesStateRef.current.lastVistoriaKey = fireKey;
            notifyAlarm(
              "Vistoria pendente",
              pend.vistoriaMensagem ||
                `${motorista}: viatura(s) ainda pendente(s) após as ${vistoriaAlarmTime}.`,
              config.vistoriaPendenteSound,
            );
          }
        }
      }

      timer = window.setTimeout(tick, 20_000);
    }

    timer = window.setTimeout(tick, 1000);
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [
    motoristaLogadoMobile,
    departures,
    notifyAlarm,
    detalheServicoBundle,
    unlinkedOccurrenceItems,
  ]);

  return (
    <div className="flex h-full min-h-0 w-full min-w-0 max-w-full flex-col overflow-x-hidden bg-[hsl(var(--background))]">
      {vistoriaAdminModalOpen ? (
        <div
          className={`${MOBILE_MODAL_OVERLAY_CLASS} z-[520]`}
          role="dialog"
          aria-modal="true"
          aria-labelledby="vistoria-admin-titulo"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) closeVistoriaAdminModal();
          }}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-4 shadow-2xl"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <h2 id="vistoria-admin-titulo" className="mb-1 text-lg font-semibold text-[hsl(var(--foreground))]">
              Vistoria administrativa
            </h2>
            <p className="mb-4 text-sm text-[hsl(var(--muted-foreground))]">
              Escolha o motorista que será o vistoriador nesta vistoria avulsa.
            </p>
            <div className="space-y-3">
              <label className="block text-sm font-medium text-[hsl(var(--foreground))]">Vistoriador (motorista)</label>
              <select
                className="min-h-12 w-full rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 text-base text-[hsl(var(--foreground))] outline-none focus:ring-2 focus:ring-[hsl(var(--ring))]/40"
                value={vistoriaAdminMotoristaId}
                onChange={(e) => setVistoriaAdminMotoristaId(e.target.value)}
                aria-label="Motorista vistoriador"
              >
                <option value="">— Selecionar —</option>
                {motoristasCatalogoOrdenados.map((nome) => (
                  <option key={nome} value={nome}>
                    {nome}
                  </option>
                ))}
              </select>
              <div className="flex flex-wrap gap-2 pt-1">
                <Button
                  type="button"
                  className="min-h-11 flex-1 rounded-xl border border-red-600/90 bg-red-500 font-semibold text-white"
                  onClick={closeVistoriaAdminModal}
                >
                  Cancelar
                </Button>
                <Button
                  type="button"
                  className="min-h-11 flex-1 rounded-xl border border-emerald-600/90 bg-emerald-500 font-semibold text-white"
                  onClick={handleVistoriaAdminMotoristaOk}
                >
                  OK
                </Button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
      {cadastroCredModalOpen ? (
        <div
          className={`${MOBILE_MODAL_OVERLAY_CLASS} z-[520]`}
          role="dialog"
          aria-modal="true"
          aria-labelledby="cadastro-motorista-mobile-titulo"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) closeCadastroCredModal();
          }}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-4 shadow-2xl"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <h2
              id="cadastro-motorista-mobile-titulo"
              className="mb-1 text-lg font-semibold text-[hsl(var(--foreground))]"
            >
              Login do motorista
            </h2>
            <p className="mb-4 text-sm text-[hsl(var(--muted-foreground))]">
              {cadastroLoginHint ||
                "Selecione o seu nome e entre com e-mail e senha. No primeiro acesso neste aparelho a conta é criada; depois o login fica guardado até sair."}
            </p>
            <div className="space-y-3">
              <label className="block text-sm font-medium text-[hsl(var(--foreground))]">Motorista</label>
              <select
                className="min-h-12 w-full rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 text-base text-[hsl(var(--foreground))] outline-none focus:ring-2 focus:ring-[hsl(var(--ring))]/40"
                value={cadastroMotorista}
                onChange={(e) => setCadastroMotorista(e.target.value)}
                aria-label="Selecionar motorista"
                disabled={cadastroBusy}
              >
                <option value="">— Selecionar —</option>
                {motoristasCatalogoOrdenados.map((nome) => (
                  <option key={nome} value={nome}>
                    {nome}
                  </option>
                ))}
              </select>
              <label className="block text-sm font-medium text-[hsl(var(--foreground))]">E-mail</label>
              <input
                type="email"
                autoComplete="username"
                inputMode="email"
                value={cadastroEmail}
                onChange={(e) => setCadastroEmail(e.target.value)}
                className="min-h-12 w-full rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 text-base text-[hsl(var(--foreground))] outline-none focus:ring-2 focus:ring-[hsl(var(--ring))]/40"
                aria-label="E-mail do motorista"
                disabled={cadastroBusy}
              />
              <label className="block text-sm font-medium text-[hsl(var(--foreground))]">Senha</label>
              <input
                type="password"
                autoComplete="current-password"
                value={cadastroSenha}
                onChange={(e) => setCadastroSenha(e.target.value)}
                className="min-h-12 w-full rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 text-base text-[hsl(var(--foreground))] outline-none focus:ring-2 focus:ring-[hsl(var(--ring))]/40"
                aria-label="Senha do motorista mobile"
                disabled={cadastroBusy}
              />
              {!findMobileMotoristaCredentialByName(cadastroMotorista.trim()) ? (
                <>
                  <label className="block text-sm font-medium text-[hsl(var(--foreground))]">
                    Confirmar senha
                  </label>
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={cadastroSenhaConfirm}
                    onChange={(e) => setCadastroSenhaConfirm(e.target.value)}
                    className="min-h-12 w-full rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 text-base text-[hsl(var(--foreground))] outline-none focus:ring-2 focus:ring-[hsl(var(--ring))]/40"
                    aria-label="Confirmar senha do motorista mobile"
                    disabled={cadastroBusy}
                  />
                </>
              ) : null}
              {cadastroErro ? (
                <p className="text-sm text-red-600" role="alert">
                  {cadastroErro}
                </p>
              ) : null}
              {cadastroInfo ? (
                <p className="text-sm text-emerald-700" role="status">
                  {cadastroInfo}
                </p>
              ) : null}
              <div className="flex flex-wrap gap-2 pt-1">
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11 flex-1 rounded-xl"
                  disabled={cadastroBusy}
                  onClick={() => {
                    void handleRecuperarSenhaMotorista();
                  }}
                >
                  Recuperar senha
                </Button>
                <Button
                  type="button"
                  className="min-h-11 flex-1 rounded-xl border border-sky-600/90 bg-sky-500 font-semibold text-white"
                  disabled={cadastroBusy}
                  onClick={() => {
                    void handlePermitirNotificacoesNoLogin();
                  }}
                >
                  Permitir notificações
                </Button>
              </div>
              <div className="flex flex-wrap gap-2 pt-1">
                {loginObrigatorio ? null : (
                  <Button
                    type="button"
                    className="min-h-11 flex-1 rounded-xl border border-red-600/90 bg-red-500 font-semibold text-white"
                    disabled={cadastroBusy}
                    onClick={closeCadastroCredModal}
                  >
                    Cancelar
                  </Button>
                )}
                <Button
                  type="button"
                  className="min-h-11 flex-1 rounded-xl border border-emerald-600/90 bg-emerald-500 font-semibold text-white disabled:opacity-60"
                  disabled={cadastroBusy}
                  onClick={() => {
                    void handleSalvarCadastroCred();
                  }}
                >
                  {cadastroBusy
                    ? "A entrar…"
                    : findMobileMotoristaCredentialByName(cadastroMotorista.trim())
                      ? "Entrar"
                      : "Criar acesso e entrar"}
                </Button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
      <MobileVistoriaFullscreen
        open={vistoriaMobileOpen}
        onOpenChange={(next) => {
          setVistoriaMobileOpen(next);
          if (!next) setVistoriaAdministrativaMotorista(null);
        }}
        administrativeVistoriadorMotorista={vistoriaAdministrativaMotorista}
        demoMode={demoLaunchKind === "vistoria"}
        demoMotorista={motoristaLogadoMobile}
      />
      <SaidasMobileDetalheServicoModal
        open={detalheServicoOpen}
        onOpenChange={setDetalheServicoOpen}
        filterDatePtBr={filterDatePtBr}
      />
      <DepartureOcorrenciasCreateModal
        open={ocorrenciasModalOpen}
        onOpenChange={setOcorrenciasModalOpen}
        defaultDatePtBr={filterDatePtBr}
        viaturasAdministrativas={catalogItems.viaturasAdministrativas}
        ambulancias={catalogItems.ambulancias}
        motoristaLogado={motoristaLogadoMobile}
        alignTop
        demoMode={demoLaunchKind === "ocorrencia_vtr"}
      />
      <PassagemServicoModal
        open={passagemServicoOpen}
        onOpenChange={setPassagemServicoOpen}
        defaultDatePtBr={filterDatePtBr}
        motoristaLogado={motoristaLogadoMobile}
        demoKind={
          demoLaunchKind === "passagem" || demoLaunchKind === "recebimento"
            ? demoLaunchKind
            : null
        }
      />
      {navigationActive ? null : (
        <SaidasMobileHeader
          motoristaLogado={motoristaLogadoMobile}
          authMotorista={authMotoristaMobile}
          operarComoOptions={superuserAuth ? motoristasCatalogoOrdenados : undefined}
          onOperarComoChange={superuserAuth ? handleOperarComoChange : undefined}
          showDemoExamples={superuserAuth}
          onDemoLaunch={(kind) => {
            setDemoLaunchKind(kind);
          }}
          demoHighlightKind={demoLaunchKind}
          pulsePassagemPendente={motoristaPendencias.passagemPendente}
          pulseVistoriaPendente={motoristaPendencias.vistoriaPendente}
          passagemBotaoRotulo={motoristaPendencias.passagemBotaoRotulo}
          onLogout={handleLogoutMotoristaMobile}
          onDetalheServico={() => setDetalheServicoOpen(true)}
          onVistoria={() => {
            if (demoLaunchKind === "vistoria") {
              setVistoriaAdministrativaMotorista(null);
            }
            openVistoriaWithFirebaseProgress();
          }}
          onOcorrencias={() => setOcorrenciasModalOpen(true)}
          onPassagemServico={() => setPassagemServicoOpen(true)}
          onVistoriaAdministrativa={() => {
            setVistoriaAdminMotoristaId("");
            setVistoriaAdminModalOpen(true);
          }}
          onCadastroMotorista={() => {
            const atual = motoristaLogadoMobile?.trim() || "";
            setCadastroMotorista(atual);
            const linked = atual ? findMobileMotoristaCredentialByName(atual) : null;
            setCadastroEmail(linked?.email ?? "");
            setCadastroSenha("");
            setCadastroSenhaConfirm("");
            setCadastroErro("");
            setCadastroInfo("");
            setCadastroLoginHint(
              atual
                ? "Para trocar de motorista, selecione outro nome e autentique com e-mail e senha."
                : "Selecione o seu nome e autentique com e-mail e senha.",
            );
            setCadastroCredModalOpen(true);
          }}
        />
      )}

      <main className="mx-auto flex min-h-0 w-full min-w-0 max-w-lg flex-1 flex-col overflow-y-auto overflow-x-hidden overscroll-y-contain overscroll-x-none px-3 pb-28 pt-2 min-[480px]:px-4">
        <Outlet />
      </main>

      {navigationActive ? null : (
      <nav
        className="fixed bottom-0 left-0 right-0 z-30 border-t border-[hsl(var(--border))]/80 bg-[hsl(var(--card))]/90 px-2 pb-[calc(0.5rem+var(--safe-bottom))] pt-2 backdrop-blur-2xl"
        style={{ paddingBottom: "max(0.5rem, var(--safe-bottom))" }}
        aria-label="Tipo de saída"
      >
        <div className="mx-auto flex max-w-lg gap-2">
          <NavLink
            to="/saidas/administrativas"
            className={({ isActive }) =>
              cn(
                "saidas-mobile-tab saidas-mobile-tab--admin",
                isActive && "saidas-mobile-tab--active",
              )
            }
          >
            <Building2 className="h-5 w-5" aria-hidden />
            <span className="leading-none">Administrativo</span>
          </NavLink>
          <NavLink
            to="/saidas/ambulancia"
            className={({ isActive }) =>
              cn(
                "saidas-mobile-tab saidas-mobile-tab--servico",
                isActive && "saidas-mobile-tab--active",
              )
            }
          >
            <Ambulance className="h-5 w-5" aria-hidden />
            <span className="leading-none">Serviço</span>
          </NavLink>
        </div>
      </nav>
      )}
      {alarmToast ? (
        <div className="pointer-events-none fixed inset-x-0 top-[calc(var(--safe-top)+0.65rem)] z-[560] flex justify-center px-3">
          <div className="w-full max-w-lg rounded-xl border border-amber-300/80 bg-amber-100/95 px-3 py-2 shadow-lg backdrop-blur">
            <p className="text-sm font-semibold text-amber-900">{alarmToast.title}</p>
            <p className="text-xs text-amber-900/90">{alarmToast.body}</p>
          </div>
        </div>
      ) : null}
    </div>
  );
}
