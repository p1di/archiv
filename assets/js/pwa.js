/* pwa.js — Service Worker Registrierung & Installations-Helfer */
(function () {
  let deferredPrompt = null;

  function isStandalone() {
    return (
      window.matchMedia('(display-mode: standalone)').matches ||
      window.navigator.standalone === true
    );
  }

  function isIOS() {
    return /iphone|ipad|ipod/i.test(window.navigator.userAgent);
  }

  function isAndroid() {
    return /android/i.test(window.navigator.userAgent);
  }

  function getSwPath() {
    const script = document.currentScript || document.querySelector('script[src*="pwa.js"]');
    if (script && script.dataset && script.dataset.sw) {
      return script.dataset.sw;
    }
    const p = window.location.pathname;
    if (/\/(ddf|hp|alf|greg|tkkg)(\/|$)/i.test(p)) {
      return '../sw.js';
    }
    return './sw.js';
  }

  const swPath = getSwPath();

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    window.addEventListener('load', () => {
      navigator.serviceWorker
        .register(swPath)
        .catch((err) => console.warn('Service Worker Registrierung fehlgeschlagen:', err));
    });
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    window.dispatchEvent(new CustomEvent('archiv_install_available'));
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    window.dispatchEvent(new CustomEvent('archiv_app_installed'));
  });

  window.ArchivPWA = {
    isStandalone,
    isIOS,
    isAndroid,
    canPrompt: () => !!deferredPrompt,
    promptInstall: async () => {
      if (!deferredPrompt) return false;
      deferredPrompt.prompt();
      try {
        const choice = await deferredPrompt.userChoice;
        deferredPrompt = null;
        return choice && choice.outcome === 'accepted';
      } catch (_) {
        return false;
      }
    }
  };
})();
