// Motor central de teclado (pila de modales, atajos F1-F12, Ctrl+F5, Ctrl+H, Keystroke HUD)

export class KeyboardManager {
  constructor() {
    this.modalStack = []; // [{ id, onKeyDown, onClose, element }]
    this.globalHandler = null;
    this.hudEnabled = true;
    this.hudTimer = null;
    this.hudEl = document.getElementById('keystroke-hud');

    window.addEventListener('keydown', (e) => this.handleKeyDown(e), true);
  }

  setGlobalHandler(fn) {
    this.globalHandler = fn;
  }

  setHudEnabled(enabled) {
    this.hudEnabled = Boolean(enabled);
    if (!this.hudEnabled && this.hudEl) {
      this.hudEl.classList.add('hidden');
    }
  }

  hasOpenModal() {
    return this.modalStack.length > 0;
  }

  topModal() {
    return this.modalStack.length > 0 ? this.modalStack[this.modalStack.length - 1] : null;
  }

  pushModal(modalEntry) {
    this.modalStack.push(modalEntry);
  }

  popModal(id = null) {
    if (this.modalStack.length === 0) return null;
    if (id) {
      const idx = this.modalStack.findIndex((m) => m.id === id);
      if (idx >= 0) {
        const [removed] = this.modalStack.splice(idx, 1);
        return removed;
      }
      return null;
    }
    return this.modalStack.pop();
  }

  showKeystroke(e) {
    if (!this.hudEnabled || !this.hudEl) return;
    // Mostrar teclas relevantes de navegación/función
    const interesting =
      /^F\d{1,2}$/.test(e.key) ||
      e.key === 'Enter' ||
      e.key === 'Escape' ||
      e.key === 'Tab' ||
      e.key === 'ArrowUp' ||
      e.key === 'ArrowDown' ||
      e.key === 'ArrowLeft' ||
      e.key === 'ArrowRight' ||
      e.key === 'Delete' ||
      e.ctrlKey ||
      e.altKey;

    if (!interesting) return;
    if (e.key === 'Control' || e.key === 'Alt' || e.key === 'Shift') return;

    const parts = [];
    if (e.ctrlKey) parts.push('Ctrl');
    if (e.altKey) parts.push('Alt');
    if (e.shiftKey && !/^F\d/.test(e.key)) parts.push('Shift');

    const mapNames = {
      Enter: 'Intro ↵',
      Escape: 'Esc',
      ArrowUp: '↑',
      ArrowDown: '↓',
      ArrowLeft: '←',
      ArrowRight: '→',
      Delete: 'Supr',
    };
    parts.push(mapNames[e.key] || (e.key.length === 1 ? e.key.toUpperCase() : e.key));

    this.hudEl.textContent = parts.join(' + ');
    this.hudEl.classList.remove('hidden');
    clearTimeout(this.hudTimer);
    this.hudTimer = setTimeout(() => {
      this.hudEl.classList.add('hidden');
    }, 1100);
  }

  handleKeyDown(e) {
    this.showKeystroke(e);

    // Bloquear comportamientos por defecto molestos del navegador en F-keys
    if (
      e.key === 'F1' ||
      e.key === 'F2' ||
      e.key === 'F3' ||
      e.key === 'F4' ||
      e.key === 'F6' ||
      e.key === 'F7' ||
      e.key === 'F8' ||
      e.key === 'F10' ||
      (e.ctrlKey &&
        (e.key === 'F5' ||
          e.key.toLowerCase() === 'h' ||
          e.key.toLowerCase() === 'i' ||
          e.key.toLowerCase() === 'n' ||
          e.key.toLowerCase() === 't')) ||
      (!this.hasOpenModal() && e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'a')
    ) {
      e.preventDefault();
    }
    if (e.key === 'F11' || e.key === 'F12') {
      // Capturar F11 / Ctrl+F11 (Cambiar tipo doc) y F12 (Config Odoo) sin abrir pantalla completa / devtools por accidente
      e.preventDefault();
    }

    // Si hay un modal abierto, SOLO el modal superior recibe el teclado
    const top = this.topModal();
    if (top) {
      if (top.onKeyDown) {
        const handled = top.onKeyDown(e);
        if (handled) return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        if (top.onClose) top.onClose();
      }
      return;
    }

    if (this.globalHandler) {
      this.globalHandler(e);
    }
  }
}
