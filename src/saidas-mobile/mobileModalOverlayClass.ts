/**
 * Overlay em tela cheia para modais mobile: ancorado no topo, acima de todo o conteúdo
 * (inclui respeito à safe area em dispositivos com notch). Usa `--vv-h` / `--vv-top` (visualViewport)
 * para ficar dentro da área visível, acima do teclado virtual e da barra do Safari no iPhone.
 */
/** Sem `z-index` aqui — cada modal deve acrescentar `z-[…]` para ficar acima do resto e evitar conflito com outro `z-[500]`. */
export const MOBILE_MODAL_OVERLAY_CLASS =
  "pointer-events-auto fixed left-0 right-0 top-[var(--vv-top,0px)] h-[var(--vv-h,100dvh)] flex items-start justify-center bg-black/55 p-4 pt-[max(1rem,env(safe-area-inset-top,0px))]";

/**
 * Modal mobile ancorado acima da barra inferior (Administrativo / Serviço).
 * `pb` reserva altura da tab bar + safe area + folga visual.
 */
export const MOBILE_MODAL_ABOVE_BOTTOM_TABS_OVERLAY_CLASS =
  "pointer-events-auto fixed left-0 right-0 top-[var(--vv-top,0px)] h-[var(--vv-h,100dvh)] flex items-end justify-center bg-black/55 px-4 pt-4 pb-[calc(4.75rem+var(--safe-bottom,0px)+0.65rem)]";
