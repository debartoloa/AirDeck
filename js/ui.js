/**
 * AirDeck UI Controller — binds DOM controls to ConnectionManager, TransferManager,
 * ScreenManager, WakeLockManager, and DiagnosticLogger.
 */
import { APP_VERSION, buildRoomUrl, detectDeviceProfile, formatBytes, formatSpeed, isNonSafariIOS, normalizeRoomCode } from './config.js';
import { fetchWorkerIceServers } from './connection.js';
import { ConnectionState } from './fsm.js';
import { OfflinePeer } from './offlinePeer.js';
import {
  TURN_PROVIDERS,
  clearTurnCredentials,
  deleteTurnProfile,
  getActiveTurnConfig,
  loadTurnState,
  saveTurnProfile,
  saveWorkerUrl,
  setActiveTurnProvider
} from './storage.js';

const MODE_LABELS = {
  auto: 'Auto',
  direct: 'Vicino',
  relay: 'A distanza'
};

const TX_STATUS_LABELS = {
  queued: 'In coda',
  sending: 'Invio...',
  receiving: 'Ricezione...',
  completed: 'Completato',
  cancelled: 'Annullato',
  error: 'Errore'
};

export class AirDeckUI {
  constructor({
    logger,
    connectionManager,
    transferManager,
    screenManager,
    wakeLockManager,
    settings,
    onSaveSettings,
    onResetSettings,
    onCheckUpdates,
    onApplyUpdate
  }) {
    this.logger = logger;
    this.connectionManager = connectionManager;
    this.transferManager = transferManager;
    this.screenManager = screenManager;
    this.wakeLockManager = wakeLockManager;
    this.settings = settings;
    this.onSaveSettings = onSaveSettings;
    this.onResetSettings = onResetSettings;
    this.onCheckUpdates = typeof onCheckUpdates === 'function' ? onCheckUpdates : null;
    this.onApplyUpdate = typeof onApplyUpdate === 'function' ? onApplyUpdate : () => window.location.reload();

    this.el = {
      versionBadge: document.getElementById('app-version-badge'),
      footerVersion: document.getElementById('footer-version'),
      modePill: document.getElementById('connection-mode-pill'),
      wakeBadge: document.getElementById('wakelock-badge'),
      wakeBadgeLabel: document.getElementById('wakelock-badge-label'),
      installBtn: document.getElementById('btn-install-pwa'),
      installGuideBanner: document.getElementById('install-guide-banner'),
      installGuideText: document.getElementById('install-guide-text'),
      btnInstallGuideClose: document.getElementById('btn-install-guide-close'),
      updateBanner: document.getElementById('update-banner'),
      updateBannerTitle: document.getElementById('update-banner-title'),
      btnApplyUpdate: document.getElementById('btn-apply-update'),
      btnUpdateBannerClose: document.getElementById('btn-update-banner-close'),
      btnCheckUpdates: document.getElementById('btn-check-updates'),
      updateCheckStatus: document.getElementById('update-check-status'),
      insecureBanner: document.getElementById('insecure-banner'),
      iosBrowserBanner: document.getElementById('ios-browser-banner'),
      btnIosCopyLink: document.getElementById('btn-ios-copy-link'),
      iosCopyFeedback: document.getElementById('ios-copy-feedback'),
      btnIosBannerClose: document.getElementById('btn-ios-banner-close'),

      errorCard: document.getElementById('error-card'),
      signalingBanner: document.getElementById('signaling-banner'),
      signalingSpinner: document.getElementById('signaling-spinner'),
      signalingNoticeText: document.getElementById('signaling-notice-text'),
      errorTitle: document.getElementById('error-title'),
      errorDetail: document.getElementById('error-detail'),
      errorHint: document.getElementById('error-hint'),
      btnErrorRetry: document.getElementById('btn-error-retry'),
      btnErrorTech: document.getElementById('btn-error-tech'),

      statusDot: document.getElementById('status-dot'),
      statusSpinner: document.getElementById('status-spinner'),
      statusLabel: document.getElementById('status-label'),
      statusSublabel: document.getElementById('status-sublabel'),
      transportBadge: document.getElementById('transport-badge'),
      connectedActions: document.getElementById('connected-actions'),
      btnGoFiles: document.getElementById('btn-go-files'),
      btnDisconnect: document.getElementById('btn-disconnect'),

      roomCodeDisplay: document.getElementById('room-code-display'),
      qrContainer: document.getElementById('qr-container'),
      btnNewRoom: document.getElementById('btn-new-room'),
      btnCopyLink: document.getElementById('btn-copy-link'),
      copyLinkLabel: document.getElementById('copy-link-label'),
      btnShareLink: document.getElementById('btn-share-link'),

      joinForm: document.getElementById('join-form'),
      joinCodeInput: document.getElementById('join-code-input'),
      btnJoinRoom: document.getElementById('btn-join-room'),
      joinErrorMsg: document.getElementById('join-error-msg'),
      modeGrid: document.getElementById('connection-mode-grid'),
      remoteTurnPanel: document.getElementById('remote-turn-panel'),
      remoteTurnMissingWarning: document.getElementById('remote-turn-missing-warning'),
      remoteTurnWarningText: document.getElementById('remote-turn-warning-text'),
      remoteTurnStatusPill: document.getElementById('remote-turn-status-pill'),
      btnOpenTurnModal: document.getElementById('btn-open-turn-modal'),
      homeTurnSwitcher: document.getElementById('home-turn-switcher'),
      turnModalBackdrop: document.getElementById('turn-modal-backdrop'),
      btnCloseTurnModal: document.getElementById('btn-close-turn-modal'),
      turnTabWorker: document.getElementById('turn-tab-worker'),
      turnTabMetered: document.getElementById('turn-tab-metered'),
      turnTabBadgeWorker: document.getElementById('turn-tab-badge-worker'),
      turnTabBadgeMetered: document.getElementById('turn-tab-badge-metered'),
      modalTurnSwitcher: document.getElementById('modal-turn-switcher'),
      modalWorkerFields: document.getElementById('modal-worker-fields'),
      modalWorkerUrl: document.getElementById('modal-worker-url'),
      btnModalTestWorker: document.getElementById('btn-modal-test-worker'),
      modalManualFields: document.getElementById('modal-manual-fields'),
      modalTurnUrl: document.getElementById('modal-turn-url'),
      modalTurnUser: document.getElementById('modal-turn-user'),
      modalTurnPass: document.getElementById('modal-turn-pass'),
      btnModalSaveTurn: document.getElementById('btn-modal-save-turn'),
      btnModalDeleteTurn: document.getElementById('btn-modal-delete-turn'),
      modalTurnFeedback: document.getElementById('modal-turn-feedback'),
      modalTurnDocsLink: document.getElementById('modal-turn-docs-link'),
      disconnectModalBackdrop: document.getElementById('disconnect-modal-backdrop'),
      disconnectModalSubtitle: document.getElementById('disconnect-modal-subtitle'),
      disconnectModalMessage: document.getElementById('disconnect-modal-message'),
      btnCloseDisconnectModal: document.getElementById('btn-close-disconnect-modal'),
      btnDisconnectModalReconnect: document.getElementById('btn-disconnect-modal-reconnect'),
      btnDisconnectModalOk: document.getElementById('btn-disconnect-modal-ok'),
      onlinePairingLayout: document.getElementById('online-pairing-layout'),
      offlinePairingCard: document.getElementById('offline-pairing-card'),
      btnOfflineReset: document.getElementById('btn-offline-reset'),
      btnOfflineBackOnline: document.getElementById('btn-offline-back-online'),
      offlineStatusMsg: document.getElementById('offline-status-msg'),
      offlineErrorMsg: document.getElementById('offline-error-msg'),
      btnOfflineCreateOffer: document.getElementById('btn-offline-create-offer'),
      offlineOfferOutputWrap: document.getElementById('offline-offer-output-wrap'),
      offlineOfferQr: document.getElementById('offline-offer-qr'),
      offlineOfferText: document.getElementById('offline-offer-text'),
      btnOfflineCopyOffer: document.getElementById('btn-offline-copy-offer'),
      offlineGuestOfferInput: document.getElementById('offline-guest-offer-input'),
      btnOfflineCreateAnswer: document.getElementById('btn-offline-create-answer'),
      offlineAnswerOutputWrap: document.getElementById('offline-answer-output-wrap'),
      offlineAnswerQr: document.getElementById('offline-answer-qr'),
      offlineAnswerText: document.getElementById('offline-answer-text'),
      btnOfflineCopyAnswer: document.getElementById('btn-offline-copy-answer'),
      offlineHostAnswerInput: document.getElementById('offline-host-answer-input'),
      btnOfflineAcceptAnswer: document.getElementById('btn-offline-accept-answer'),

      filesOfflineNotice: document.getElementById('files-offline-notice'),
      chunkSizePill: document.getElementById('chunk-size-pill'),
      dropZone: document.getElementById('drop-zone'),
      fileInput: document.getElementById('file-input'),
      btnPickFiles: document.getElementById('btn-pick-files'),
      btnClearTransfers: document.getElementById('btn-clear-transfers'),
      transferList: document.getElementById('transfer-list'),
      navFilesBadge: document.getElementById('nav-files-badge'),

      clipboardInput: document.getElementById('clipboard-input'),
      btnSendClipboard: document.getElementById('btn-send-clipboard'),
      btnPasteClipboard: document.getElementById('btn-paste-clipboard'),
      clipboardFeedback: document.getElementById('clipboard-feedback'),
      clipboardList: document.getElementById('clipboard-list'),

      screenUnsupportedBanner: document.getElementById('screen-unsupported-banner'),
      screenErrorBanner: document.getElementById('screen-error-banner'),
      screenErrorText: document.getElementById('screen-error-text'),
      screenIosBgNotice: document.getElementById('screen-ios-bg-notice'),
      screenIosBgNoticeText: document.getElementById('screen-ios-bg-notice-text'),
      screenStatePill: document.getElementById('screen-state-pill'),
      screenPlayerWrap: document.getElementById('screen-player-wrap'),
      screenVideo: document.getElementById('screen-video'),
      screenPlaceholder: document.getElementById('screen-placeholder'),
      screenPlaceholderTitle: document.getElementById('screen-placeholder-title'),
      screenPlaceholderDesc: document.getElementById('screen-placeholder-desc'),
      screenAudioToggle: document.getElementById('screen-audio-toggle'),
      screenVoipMicToggle: document.getElementById('screen-voip-mic-toggle'),
      btnScreenShare: document.getElementById('btn-screen-share'),
      btnScreenShareLabel: document.getElementById('btn-screen-share-label'),
      btnScreenStop: document.getElementById('btn-screen-stop'),
      btnScreenFullscreen: document.getElementById('btn-screen-fullscreen'),
      btnScreenFullscreenLabel: document.getElementById('btn-screen-fullscreen-label'),
      btnScreenFsOverlay: document.getElementById('btn-screen-fs-overlay'),
      btnScreenFsOverlayLabel: document.getElementById('btn-screen-fs-overlay-label'),
      btnScreenPip: document.getElementById('btn-screen-pip'),
      btnScreenMute: document.getElementById('btn-screen-mute'),
      btnScreenMuteLabel: document.getElementById('btn-screen-mute-label'),
      pipKeepAliveWrap: document.getElementById('pip-keepalive-wrap'),
      btnPipKeepAlive: document.getElementById('btn-pip-keepalive'),
      btnPipKeepAliveLabel: document.getElementById('btn-pip-keepalive-label'),
      pipKeepAliveFeedback: document.getElementById('pip-keepalive-feedback'),

      diagFsmPill: document.getElementById('diag-fsm-pill'),
      diagTransport: document.getElementById('diag-transport'),
      diagIceState: document.getElementById('diag-ice-state'),
      diagPcState: document.getElementById('diag-pc-state'),
      diagRtt: document.getElementById('diag-rtt'),
      diagCandidates: document.getElementById('diag-candidates'),
      diagBytes: document.getElementById('diag-bytes'),
      diagSignaling: document.getElementById('diag-signaling'),

      settingsForm: document.getElementById('settings-form'),
      settingDeviceName: document.getElementById('setting-device-name'),
      settingChunkSize: document.getElementById('setting-chunk-size'),
      settingSignalingMode: document.getElementById('setting-signaling-mode'),
      customSignalingFields: document.getElementById('custom-signaling-fields'),
      settingSigHost: document.getElementById('setting-sig-host'),
      settingSigPort: document.getElementById('setting-sig-port'),
      settingSigPath: document.getElementById('setting-sig-path'),
      settingSigSecure: document.getElementById('setting-sig-secure'),
      settingStunUrls: document.getElementById('setting-stun-urls'),
      settingTurnUrl: document.getElementById('setting-turn-url'),
      settingTurnUser: document.getElementById('setting-turn-user'),
      settingTurnPass: document.getElementById('setting-turn-pass'),
      settingAutoDownload: document.getElementById('setting-autodownload'),
      settingWakeLock: document.getElementById('setting-wakelock'),
      btnResetSettings: document.getElementById('btn-reset-settings'),
      settingsFeedback: document.getElementById('settings-feedback'),

      eventLog: document.getElementById('event-log'),
      btnCopyLogs: document.getElementById('btn-copy-logs'),
      btnClearLogs: document.getElementById('btn-clear-logs'),

      navItems: Array.from(document.querySelectorAll('.nav-item')),
      tabPanels: Array.from(document.querySelectorAll('.tab-panel'))
    };

    const profile = detectDeviceProfile();
    this.isAppleMobile = profile.platform === 'iOS' || profile.platform === 'iPadOS';
    this.el.screenVoipMicToggle.checked = this.isAppleMobile;
    this.deferredInstallPrompt = null;
    this.activeTab = 'tab-connect';

    this._initVersion();
    this._checkSecureContext();
    this._initIOSBrowserBanner();
    this._bindNavigation();
    this._bindPairingControls();
    this._bindQuickTurnControls();
    this._bindOfflineControls();
    this._bindFileControls();
    this._bindScreenControls();
    this._bindSettingsControls();
    this._bindLogControls();
    this._bindInstallPrompt();
    this._bindUpdateControls();
    this._bindWakeLockToggle();
    this._bindDisconnectModal();

    this.applySettingsToUI(this.settings);
    this.renderScreenState(this.screenManager.getSnapshot());
    this.renderWakeLockStatus({
      supported: this.wakeLockManager.isSupported(),
      enabled: this.settings.wakeLockEnabled,
      active: this.wakeLockManager.isActive()
    });
  }

  _initVersion() {
    this.el.versionBadge.textContent = `v${APP_VERSION}`;
    this.el.footerVersion.textContent = `v${APP_VERSION}`;
  }

  _checkSecureContext() {
    if (!window.isSecureContext) {
      this.el.insecureBanner.classList.remove('hidden');
    }
  }

  _initIOSBrowserBanner() {
    if (!this.el.iosBrowserBanner) return;
    if (!isNonSafariIOS()) return;

    this.el.iosBrowserBanner.classList.remove('hidden');

    this.el.btnIosBannerClose.addEventListener('click', () => {
      this.el.iosBrowserBanner.classList.add('hidden');
    });

    this.el.btnIosCopyLink.addEventListener('click', async () => {
      const url = window.location.href;
      try {
        await navigator.clipboard.writeText(url);
      } catch {
        window.prompt('Copia il link e incollalo su Safari:', url);
      }
      this.el.iosCopyFeedback.classList.remove('hidden');
      clearTimeout(this.el.iosCopyFeedback.__hideTimer);
      this.el.iosCopyFeedback.__hideTimer = setTimeout(() => {
        this.el.iosCopyFeedback.classList.add('hidden');
      }, 3200);
    });
  }

  switchTab(tabId) {
    this.activeTab = tabId;
    for (const btn of this.el.navItems) {
      btn.classList.toggle('active', btn.dataset.tab === tabId);
    }
    for (const panel of this.el.tabPanels) {
      panel.classList.toggle('active', panel.id === tabId);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  _bindNavigation() {
    for (const btn of this.el.navItems) {
      btn.addEventListener('click', () => {
        this.switchTab(btn.dataset.tab);
      });
    }
    this.el.btnGoFiles.addEventListener('click', () => this.switchTab('tab-files'));
    this.el.btnErrorTech.addEventListener('click', () => this.switchTab('tab-tech'));
  }

  _bindPairingControls() {
    this.el.btnNewRoom.addEventListener('click', () => {
      this.hideError();
      this.connectionManager.newRoom();
    });

    this.el.btnErrorRetry.addEventListener('click', () => {
      this.hideError();
      this.connectionManager.retry();
    });

    this.el.btnDisconnect.addEventListener('click', () => {
      this.screenManager.resetOnDisconnect();
      this.connectionManager.disconnect();
    });

    this.el.btnCopyLink.addEventListener('click', async () => {
      const code = this.connectionManager.getRoomCode();
      if (!code) return;
      const url = buildRoomUrl(code);
      try {
        await navigator.clipboard.writeText(url);
        this.el.copyLinkLabel.textContent = 'Copiato!';
        setTimeout(() => {
          this.el.copyLinkLabel.textContent = 'Copia Link';
        }, 1800);
      } catch {
        window.prompt('Copia il link della stanza:', url);
      }
    });

    this.el.btnShareLink.addEventListener('click', async () => {
      const code = this.connectionManager.getRoomCode();
      if (!code) return;
      const url = buildRoomUrl(code);
      if (navigator.share) {
        try {
          await navigator.share({
            title: 'AirDeck — Connessione rapida',
            text: `Unisciti alla stanza AirDeck ${code}`,
            url
          });
          return;
        } catch {
          // User cancelled or share failed; fall back to copy
        }
      }
      this.el.btnCopyLink.click();
    });

    this.el.joinCodeInput.addEventListener('input', () => {
      this.el.joinCodeInput.value = normalizeRoomCode(this.el.joinCodeInput.value);
      this.el.joinErrorMsg.classList.add('hidden');
    });

    this.el.joinForm.addEventListener('submit', (event) => {
      event.preventDefault();
      const code = normalizeRoomCode(this.el.joinCodeInput.value);
      if (code.length !== 6) {
        this.el.joinErrorMsg.textContent = 'Inserisci un codice stanza valido di 6 caratteri.';
        this.el.joinErrorMsg.classList.remove('hidden');
        return;
      }
      this.el.joinErrorMsg.classList.add('hidden');
      this.hideError();
      this.connectionManager.joinRoom(code);
    });

    const modeCards = Array.from(this.el.modeGrid.querySelectorAll('.select-card'));
    for (const card of modeCards) {
      card.addEventListener('click', () => {
        const mode = card.dataset.mode;
        if (!mode || mode === this.settings.connectionMode) return;
        this.settings = this.onSaveSettings({ connectionMode: mode });
        this.applySettingsToUI(this.settings);
        this.connectionManager.reinitializeWithSettings(this.settings);
      });
    }
  }

  _bindQuickTurnControls() {
    this.activeModalProvider = 'worker';
    this.lastWorkerWarning = '';

    const openModal = () => {
      const turnState = loadTurnState();
      this.activeModalProvider = turnState.active || 'worker';
      this._renderTurnModalTab(this.activeModalProvider);
      this.el.modalTurnFeedback.classList.add('hidden');
      this.el.turnModalBackdrop.classList.remove('hidden');
    };

    const closeModal = () => {
      this.el.turnModalBackdrop.classList.add('hidden');
    };

    this.el.btnOpenTurnModal.addEventListener('click', openModal);
    this.el.btnCloseTurnModal.addEventListener('click', closeModal);
    this.el.turnModalBackdrop.addEventListener('click', (event) => {
      if (event.target === this.el.turnModalBackdrop) closeModal();
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !this.el.turnModalBackdrop.classList.contains('hidden')) {
        closeModal();
      }
    });

    for (const tabBtn of [this.el.turnTabWorker, this.el.turnTabMetered]) {
      tabBtn.addEventListener('click', () => {
        const provider = tabBtn.dataset.provider;
        if (!provider) return;
        this.activeModalProvider = provider;
        this._renderTurnModalTab(provider);
        this.el.modalTurnFeedback.classList.add('hidden');
      });
    }

    const switchProvider = (providerId) => {
      this.lastWorkerWarning = '';
      setActiveTurnProvider(providerId);
      this.applySettingsToUI(this.settings);
      this._renderTurnModalTab(this.activeModalProvider);
      this.connectionManager.reinitializeWithSettings(this.settings);
    };

    const switchButtons = Array.from(document.querySelectorAll('.turn-quick-switch .switch-pill'));
    for (const btn of switchButtons) {
      btn.addEventListener('click', () => {
        const provider = btn.dataset.provider;
        if (!provider) return;
        switchProvider(provider);
      });
    }

    this.el.btnModalTestWorker.addEventListener('click', async () => {
      const workerUrl = this.el.modalWorkerUrl.value.trim();
      if (!/^https?:\/\/.+/i.test(workerUrl)) {
        this._showInlineFeedback(
          this.el.modalTurnFeedback,
          'URL Worker non valido: deve iniziare con https://',
          true
        );
        return;
      }
      this.el.btnModalTestWorker.disabled = true;
      this._showInlineFeedback(this.el.modalTurnFeedback, 'Test endpoint in corso...', false);
      try {
        await fetchWorkerIceServers(workerUrl);
        this._showInlineFeedback(this.el.modalTurnFeedback, 'OK — credenziali ricevute', false);
      } catch (err) {
        this._showInlineFeedback(
          this.el.modalTurnFeedback,
          `Errore endpoint Worker (${err?.message || 'rete non disponibile'})`,
          true
        );
      } finally {
        this.el.btnModalTestWorker.disabled = false;
      }
    });

    this.el.btnModalSaveTurn.addEventListener('click', () => {
      const providerId = this.activeModalProvider;
      this.lastWorkerWarning = '';

      if (providerId === 'worker') {
        const workerUrl = this.el.modalWorkerUrl.value.trim();
        if (!/^https?:\/\/.+/i.test(workerUrl)) {
          this._showInlineFeedback(
            this.el.modalTurnFeedback,
            'URL Worker non valido: deve iniziare con https://',
            true
          );
          return;
        }
        saveWorkerUrl(workerUrl, true);
        this.applySettingsToUI(this.settings);
        this._renderTurnModalTab('worker');
        this.connectionManager.reinitializeWithSettings(this.settings);
        this._showInlineFeedback(
          this.el.modalTurnFeedback,
          'Worker URL salvato e attivato.',
          false
        );
        return;
      }

      const url = this.el.modalTurnUrl.value.trim();
      const username = this.el.modalTurnUser.value.trim();
      const credential = this.el.modalTurnPass.value.trim();

      if (!/^turns?:.+/i.test(url)) {
        this._showInlineFeedback(
          this.el.modalTurnFeedback,
          'URL TURN non valido: deve iniziare con turn: o turns:',
          true
        );
        return;
      }

      saveTurnProfile(providerId, { url, username, credential }, true);
      this.applySettingsToUI(this.settings);
      this._renderTurnModalTab(providerId);
      this.connectionManager.reinitializeWithSettings(this.settings);
      this._showInlineFeedback(
        this.el.modalTurnFeedback,
        `Profilo ${TURN_PROVIDERS[providerId].label} salvato e attivato.`,
        false
      );
    });

    this.el.btnModalDeleteTurn.addEventListener('click', () => {
      const providerId = this.activeModalProvider;
      this.lastWorkerWarning = '';
      deleteTurnProfile(providerId);
      this.applySettingsToUI(this.settings);
      this._renderTurnModalTab(providerId);
      this.connectionManager.reinitializeWithSettings(this.settings);
      this._showInlineFeedback(
        this.el.modalTurnFeedback,
        `Dati ${TURN_PROVIDERS[providerId].label} rimossi dal browser.`,
        false
      );
    });
  }

  _renderTurnModalTab(providerId) {
    const turnState = loadTurnState();
    const providerMeta = TURN_PROVIDERS[providerId] || TURN_PROVIDERS.worker;
    const isWorker = providerId === 'worker';

    this.el.turnTabWorker.classList.toggle('active', isWorker);
    this.el.turnTabWorker.setAttribute('aria-selected', String(isWorker));
    this.el.turnTabMetered.classList.toggle('active', providerId === 'metered');
    this.el.turnTabMetered.setAttribute('aria-selected', String(providerId === 'metered'));

    this.el.turnTabBadgeWorker.classList.toggle('hidden', !turnState.configured.worker);
    this.el.turnTabBadgeMetered.classList.toggle('hidden', !turnState.configured.metered);

    this.el.modalWorkerFields.classList.toggle('hidden', !isWorker);
    this.el.modalManualFields.classList.toggle('hidden', isWorker);

    if (isWorker) {
      this.el.modalWorkerUrl.value = turnState.profiles.workerUrl || '';
      this.el.modalWorkerUrl.placeholder = TURN_PROVIDERS.worker.defaultUrl;
    } else {
      const saved = turnState.profiles[providerId] || { url: '', username: '', credential: '' };
      this.el.modalTurnUrl.value = saved.url || providerMeta.defaultUrl;
      this.el.modalTurnUrl.placeholder = providerMeta.defaultUrl;
      this.el.modalTurnUser.value = saved.username || '';
      this.el.modalTurnPass.value = saved.credential || '';
    }

    this.el.modalTurnDocsLink.href = providerMeta.docsUrl;
    this.el.modalTurnDocsLink.textContent = `Apri ${providerMeta.label}`;

    const bothSaved = turnState.configured.worker && turnState.configured.metered;
    this.el.modalTurnSwitcher.classList.toggle('hidden', !bothSaved);
    const modalPills = Array.from(this.el.modalTurnSwitcher.querySelectorAll('.switch-pill'));
    for (const pill of modalPills) {
      pill.classList.toggle('active', pill.dataset.provider === turnState.active);
    }
  }

  renderTurnWorkerStatus({ ok, message }) {
    this.lastWorkerWarning = ok ? '' : (message || '');
    this.applySettingsToUI(this.settings);
  }

  _setOfflineFeedback(message, isError = false) {
    this.el.offlineStatusMsg.classList.toggle('hidden', isError || !message);
    this.el.offlineErrorMsg.classList.toggle('hidden', !isError || !message);
    if (isError) {
      this.el.offlineErrorMsg.textContent = message || '';
    } else {
      this.el.offlineStatusMsg.textContent = message || '';
    }
  }

  _resetOfflinePanelUI() {
    this.el.offlineOfferOutputWrap.classList.add('hidden');
    this.el.offlineOfferQr.textContent = '';
    this.el.offlineOfferText.value = '';
    this.el.offlineAnswerOutputWrap.classList.add('hidden');
    this.el.offlineAnswerQr.textContent = '';
    this.el.offlineAnswerText.value = '';
    this.el.offlineGuestOfferInput.value = '';
    this.el.offlineHostAnswerInput.value = '';
    this.el.btnOfflineAcceptAnswer.disabled = true;
    this._setOfflineFeedback('', false);
  }

  _bindOfflineControls() {
    this.activeOfflinePeer = null;

    this.el.btnOfflineBackOnline.addEventListener('click', () => {
      this.settings = this.onSaveSettings({ connectionMode: 'auto' });
      this.applySettingsToUI(this.settings);
      this._resetOfflinePanelUI();
      this.connectionManager.exitOfflineMode();
    });

    this.el.btnOfflineReset.addEventListener('click', () => {
      if (this.activeOfflinePeer) {
        this.activeOfflinePeer.close();
        this.activeOfflinePeer = null;
      }
      this._resetOfflinePanelUI();
      this.connectionManager.enterOfflineMode();
    });

    this.el.btnOfflineCreateOffer.addEventListener('click', async () => {
      this.el.btnOfflineCreateOffer.disabled = true;
      this._setOfflineFeedback('Raccolta candidati di rete locale (max 3s)...', false);
      try {
        const peer = new OfflinePeer({ logger: this.logger });
        this.activeOfflinePeer = peer;
        this.connectionManager.attachOfflinePeer(peer);
        const { code } = await peer.createOffer();
        this.el.offlineOfferText.value = code;
        this._renderQrInto(this.el.offlineOfferQr, code, 'L');
        this.el.offlineOfferOutputWrap.classList.remove('hidden');
        this.el.btnOfflineAcceptAnswer.disabled = false;
        this._setOfflineFeedback('Offerta pronta! Falla scansionare o copiala sul Dispositivo B.', false);
      } catch (err) {
        this._setOfflineFeedback(err?.message || 'Errore nella creazione dell’Offerta offline.', true);
      } finally {
        this.el.btnOfflineCreateOffer.disabled = false;
      }
    });

    this.el.btnOfflineCopyOffer.addEventListener('click', async () => {
      const code = this.el.offlineOfferText.value;
      if (!code) return;
      try {
        await navigator.clipboard.writeText(code);
        this.el.btnOfflineCopyOffer.textContent = 'Offerta Copiata!';
        setTimeout(() => { this.el.btnOfflineCopyOffer.textContent = 'Copia Offerta'; }, 1600);
      } catch {
        window.prompt('Copia codice Offerta:', code);
      }
    });

    this.el.btnOfflineCreateAnswer.addEventListener('click', async () => {
      const offerCode = this.el.offlineGuestOfferInput.value.trim();
      if (!offerCode) {
        this._setOfflineFeedback('Incolla prima il codice Offer del Dispositivo A.', true);
        return;
      }
      this.el.btnOfflineCreateAnswer.disabled = true;
      this._setOfflineFeedback('Generazione Risposta locale (max 3s)...', false);
      try {
        const peer = new OfflinePeer({ logger: this.logger });
        this.activeOfflinePeer = peer;
        this.connectionManager.attachOfflinePeer(peer);
        const { code } = await peer.acceptOfferAndCreateAnswer(offerCode);
        this.el.offlineAnswerText.value = code;
        this._renderQrInto(this.el.offlineAnswerQr, code, 'L');
        this.el.offlineAnswerOutputWrap.classList.remove('hidden');
        this._setOfflineFeedback('Risposta pronta! Restituiscila al Dispositivo A per aprire la connessione.', false);
      } catch (err) {
        this._setOfflineFeedback(err?.message || 'Errore nella generazione della Risposta offline.', true);
      } finally {
        this.el.btnOfflineCreateAnswer.disabled = false;
      }
    });

    this.el.btnOfflineCopyAnswer.addEventListener('click', async () => {
      const code = this.el.offlineAnswerText.value;
      if (!code) return;
      try {
        await navigator.clipboard.writeText(code);
        this.el.btnOfflineCopyAnswer.textContent = 'Risposta Copiata!';
        setTimeout(() => { this.el.btnOfflineCopyAnswer.textContent = 'Copia Risposta'; }, 1600);
      } catch {
        window.prompt('Copia codice Risposta:', code);
      }
    });

    this.el.btnOfflineAcceptAnswer.addEventListener('click', async () => {
      const answerCode = this.el.offlineHostAnswerInput.value.trim();
      if (!answerCode) {
        this._setOfflineFeedback('Incolla il codice Answer ricevuto dal Dispositivo B.', true);
        return;
      }
      if (!this.activeOfflinePeer) {
        this._setOfflineFeedback('Crea prima un’Offerta offline al Passo 1.', true);
        return;
      }
      this.el.btnOfflineAcceptAnswer.disabled = true;
      this._setOfflineFeedback('Apertura canale P2P locale in corso...', false);
      try {
        await this.activeOfflinePeer.acceptAnswer(answerCode);
        this._setOfflineFeedback('Answer applicata! Attesa apertura DataChannel locale...', false);
      } catch (err) {
        this._setOfflineFeedback(err?.message || 'Risposta offline non valida.', true);
      } finally {
        this.el.btnOfflineAcceptAnswer.disabled = false;
      }
    });
  }

  _bindFileControls() {
    this.el.btnPickFiles.addEventListener('click', (event) => {
      event.stopPropagation();
      this.el.fileInput.click();
    });

    this.el.dropZone.addEventListener('click', () => {
      if (!this.connectionManager.isConnected()) return;
      this.el.fileInput.click();
    });

    this.el.fileInput.addEventListener('change', () => {
      if (this.el.fileInput.files && this.el.fileInput.files.length > 0) {
        this.transferManager.enqueueFiles(this.el.fileInput.files);
        this.el.fileInput.value = '';
      }
    });

    const prevent = (e) => {
      e.preventDefault();
      e.stopPropagation();
    };
    ['dragenter', 'dragover'].forEach((evt) => {
      this.el.dropZone.addEventListener(evt, (e) => {
        prevent(e);
        if (this.connectionManager.isConnected()) {
          this.el.dropZone.classList.add('drag-over');
        }
      });
    });
    ['dragleave', 'drop'].forEach((evt) => {
      this.el.dropZone.addEventListener(evt, (e) => {
        prevent(e);
        this.el.dropZone.classList.remove('drag-over');
      });
    });
    this.el.dropZone.addEventListener('drop', (e) => {
      if (!this.connectionManager.isConnected()) return;
      const files = e.dataTransfer?.files;
      if (files && files.length > 0) {
        this.transferManager.enqueueFiles(files);
      }
    });

    this.el.btnClearTransfers.addEventListener('click', () => {
      this.transferManager.clearCompleted();
    });

    this.el.btnSendClipboard.addEventListener('click', () => {
      const res = this.transferManager.sendClipboardText(this.el.clipboardInput.value);
      if (res.ok) {
        this.el.clipboardInput.value = '';
        this._showInlineFeedback(this.el.clipboardFeedback, 'Testo inviato al dispositivo remoto.', false);
      } else {
        this._showInlineFeedback(this.el.clipboardFeedback, res.error, true);
      }
    });

    this.el.btnPasteClipboard.addEventListener('click', async () => {
      if (navigator.clipboard?.readText) {
        try {
          const text = await navigator.clipboard.readText();
          this.el.clipboardInput.value = text;
          return;
        } catch {
          // Clipboard permission denied
        }
      }
      this.el.clipboardInput.focus();
      this._showInlineFeedback(this.el.clipboardFeedback, 'Incolla manualmente nel campo testo.', true);
    });
  }

  _bindScreenControls() {
    this.el.btnScreenShare.addEventListener('click', () => {
      this.screenManager.startSharing({
        includeAudio: this.el.screenAudioToggle.checked,
        enableVoipMic: this.el.screenVoipMicToggle.checked
      });
    });

    this.el.btnScreenStop.addEventListener('click', () => {
      this.screenManager.stopSharing(true);
    });

    const handleToggleFullscreen = async () => {
      if (!this.screenManager.getSnapshot().remoteStream) return;
      await this.screenManager.toggleFullscreen(this.el.screenPlayerWrap, this.el.screenVideo);
      this._syncFullscreenUI();
    };

    this.el.btnScreenFullscreen.addEventListener('click', handleToggleFullscreen);

    if (this.el.btnScreenFsOverlay) {
      this.el.btnScreenFsOverlay.addEventListener('click', (event) => {
        event.stopPropagation();
        handleToggleFullscreen();
      });
    }

    this.el.screenVideo.addEventListener('click', handleToggleFullscreen);

    document.addEventListener('fullscreenchange', () => this._syncFullscreenUI());
    document.addEventListener('webkitfullscreenchange', () => this._syncFullscreenUI());
    this.el.screenVideo.addEventListener('webkitbeginfullscreen', () => this._syncFullscreenUI());
    this.el.screenVideo.addEventListener('webkitendfullscreen', () => this._syncFullscreenUI());
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && this.el.screenPlayerWrap.classList.contains('is-pseudo-fullscreen')) {
        this.el.screenPlayerWrap.classList.remove('is-pseudo-fullscreen');
        this._syncFullscreenUI();
      }
    });

    this.el.btnScreenPip.addEventListener('click', () => {
      this.screenManager.togglePiP(this.el.screenVideo);
    });

    this.el.btnScreenMute.addEventListener('click', () => {
      const video = this.el.screenVideo;
      video.muted = !video.muted;
      this._updateMuteButton();
    });

    this.el.btnPipKeepAlive.addEventListener('click', () => {
      const res = this.screenManager.togglePipKeepAlive();
      if (!res.ok && res.error) {
        this._showInlineFeedback(this.el.pipKeepAliveFeedback, res.error, true);
      } else if (res.active) {
        this._showInlineFeedback(this.el.pipKeepAliveFeedback, 'PiP Keep-Alive attivo: puoi passare a un’altra app.', false);
      }
    });
  }

  _syncFullscreenUI() {
    const isFs = this.screenManager.isFullscreenActive(this.el.screenPlayerWrap, this.el.screenVideo);
    const updateBtn = (btn, labelEl, expandText, exitText) => {
      if (!btn) return;
      const expandIcon = btn.querySelector('.fs-icon-expand');
      const compressIcon = btn.querySelector('.fs-icon-compress');
      if (expandIcon) expandIcon.classList.toggle('hidden', isFs);
      if (compressIcon) compressIcon.classList.toggle('hidden', !isFs);
      if (labelEl) labelEl.textContent = isFs ? exitText : expandText;
      btn.setAttribute('aria-pressed', String(isFs));
      btn.setAttribute('aria-label', isFs ? 'Esci da tutto schermo' : 'Metti a tutto schermo');
    };

    updateBtn(this.el.btnScreenFsOverlay, this.el.btnScreenFsOverlayLabel, 'Tutto schermo', 'Esci');
    updateBtn(this.el.btnScreenFullscreen, this.el.btnScreenFullscreenLabel, 'Schermo Intero', 'Esci da Schermo Intero');
  }

  _updateMuteButton() {
    const isMuted = Boolean(this.el.screenVideo.muted);
    this.el.btnScreenMuteLabel.textContent = isMuted ? 'Audio: Muto (Attiva)' : 'Audio: Attivo (Silenzia)';
  }

  _bindSettingsControls() {
    this.el.settingSignalingMode.addEventListener('change', () => {
      const isCustom = this.el.settingSignalingMode.value === 'custom';
      this.el.customSignalingFields.classList.toggle('hidden', !isCustom);
    });

    this.el.settingsForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const stunUrls = this.el.settingStunUrls.value
        .split(/[\n,;]+/)
        .map((s) => s.trim())
        .filter(Boolean);

      const partial = {
        deviceName: this.el.settingDeviceName.value.trim(),
        chunkSizeKb: Number(this.el.settingChunkSize.value),
        signalingMode: this.el.settingSignalingMode.value,
        signalingHost: this.el.settingSigHost.value.trim(),
        signalingPort: Number(this.el.settingSigPort.value) || 443,
        signalingPath: this.el.settingSigPath.value.trim() || '/peerjs',
        signalingSecure: this.el.settingSigSecure.checked,
        stunUrls,
        turnUrl: this.el.settingTurnUrl.value.trim(),
        turnUsername: this.el.settingTurnUser.value.trim(),
        turnCredential: this.el.settingTurnPass.value.trim(),
        autoDownload: this.el.settingAutoDownload.checked,
        wakeLockEnabled: this.el.settingWakeLock.checked
      };

      this.settings = this.onSaveSettings(partial);
      this.applySettingsToUI(this.settings);
      await this.wakeLockManager.setEnabled(this.settings.wakeLockEnabled);
      this.connectionManager.reinitializeWithSettings(this.settings);
      this._showInlineFeedback(this.el.settingsFeedback, 'Impostazioni salvate e applicate.', false);
    });

    this.el.btnResetSettings.addEventListener('click', async () => {
      this.settings = this.onResetSettings();
      this.applySettingsToUI(this.settings);
      await this.wakeLockManager.setEnabled(this.settings.wakeLockEnabled);
      this.connectionManager.reinitializeWithSettings(this.settings);
      this._showInlineFeedback(this.el.settingsFeedback, 'Impostazioni ripristinate ai valori predefiniti.', false);
    });
  }

  _bindLogControls() {
    this.el.btnCopyLogs.addEventListener('click', async () => {
      const text = this.logger.exportText() || 'Nessun log registrato.';
      try {
        await navigator.clipboard.writeText(text);
        this.el.btnCopyLogs.textContent = 'Copiato';
        setTimeout(() => {
          this.el.btnCopyLogs.textContent = 'Copia';
        }, 1500);
      } catch {
        window.prompt('Copia i log diagnostici:', text);
      }
    });

    this.el.btnClearLogs.addEventListener('click', () => {
      this.logger.clear();
    });
  }

  _isStandaloneMode() {
    const mediaStandalone = typeof window.matchMedia === 'function'
      && window.matchMedia('(display-mode: standalone)').matches;
    const iosStandalone = window.navigator.standalone === true;
    return Boolean(mediaStandalone || iosStandalone);
  }

  _bindInstallPrompt() {
    if (this._isStandaloneMode()) {
      this.el.installBtn.classList.add('hidden');
      this.el.installGuideBanner.classList.add('hidden');
      return;
    }

    // Keep "Installa App" visible when not yet installed so users never depend on auto-banner
    this.el.installBtn.classList.remove('hidden');

    this.el.btnInstallGuideClose.addEventListener('click', () => {
      this.el.installGuideBanner.classList.add('hidden');
    });

    window.addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault();
      this.deferredInstallPrompt = event;
      if (!this._isStandaloneMode()) {
        this.el.installBtn.classList.remove('hidden');
      }
    });

    this.el.installBtn.addEventListener('click', async () => {
      if (this.deferredInstallPrompt) {
        this.deferredInstallPrompt.prompt();
        try {
          const choice = await this.deferredInstallPrompt.userChoice;
          if (choice && choice.outcome === 'accepted') {
            this.el.installBtn.classList.add('hidden');
            this.el.installGuideBanner.classList.add('hidden');
          }
        } catch {
          // Ignore prompt errors
        }
        this.deferredInstallPrompt = null;
        return;
      }

      // Native prompt unavailable: show explicit platform instructions
      const guideText = this.isAppleMobile
        ? 'Apri in Safari, tocca Condividi → Aggiungi alla schermata Home.'
        : 'Apri il menu del browser (⋮) → Installa app (no incognito).';
      this.el.installGuideText.textContent = guideText;
      this.el.installGuideBanner.classList.remove('hidden');
    });

    window.addEventListener('appinstalled', () => {
      this.deferredInstallPrompt = null;
      this.el.installBtn.classList.add('hidden');
      this.el.installGuideBanner.classList.add('hidden');
      this.logger.info('PWA', 'AirDeck installato come applicazione');
    });
  }

  _bindUpdateControls() {
    this.el.btnApplyUpdate.addEventListener('click', () => {
      this.onApplyUpdate();
    });

    this.el.btnUpdateBannerClose.addEventListener('click', () => {
      this.el.updateBanner.classList.add('hidden');
    });

    this.el.btnCheckUpdates.addEventListener('click', async () => {
      if (!this.onCheckUpdates) return;
      this.el.btnCheckUpdates.disabled = true;
      this.el.updateCheckStatus.className = 'update-check-status';
      this.el.updateCheckStatus.textContent = 'Controllo in corso...';

      const res = await this.onCheckUpdates();
      this.el.btnCheckUpdates.disabled = false;
      this.el.updateCheckStatus.textContent = res.message || '';
      this.el.updateCheckStatus.classList.toggle('is-update', Boolean(res.updateAvailable));
      this.el.updateCheckStatus.classList.toggle('is-error', res.ok === false);

      if (res.updateAvailable) {
        this.showUpdateBanner(res.version);
      }
    });
  }

  _bindDisconnectModal() {
    if (!this.el.disconnectModalBackdrop) return;

    const closeModal = () => this.hideDisconnectModal();
    this.el.btnCloseDisconnectModal.addEventListener('click', closeModal);
    this.el.btnDisconnectModalOk.addEventListener('click', closeModal);
    this.el.disconnectModalBackdrop.addEventListener('click', (event) => {
      if (event.target === this.el.disconnectModalBackdrop) closeModal();
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !this.el.disconnectModalBackdrop.classList.contains('hidden')) {
        closeModal();
      }
    });

    this.el.btnDisconnectModalReconnect.addEventListener('click', () => {
      this.hideDisconnectModal();
      this.hideError();
      this.connectionManager.retry();
    });
  }

  showDisconnectModal({ roomCode = '', role = 'host', reason = '', remoteName = 'Dispositivo remoto' } = {}) {
    if (!this.el.disconnectModalBackdrop) return;
    const isHost = role === 'host';
    const detail = reason || 'Collegamento WebRTC interrotto.';

    if (isHost) {
      this.el.disconnectModalSubtitle.textContent = `${remoteName} si è disconnesso.`;
      this.el.disconnectModalMessage.textContent = `${detail} Il codice stanza ${roomCode || this.connectionManager.getRoomCode()} è rimasto invariato: l'altro dispositivo può riconnettersi subito.`;
      this.el.btnDisconnectModalReconnect.classList.add('hidden');
      this.el.btnDisconnectModalOk.classList.remove('btn-secondary');
      this.el.btnDisconnectModalOk.classList.add('btn-primary', 'span-2');
      this.el.btnDisconnectModalOk.textContent = 'OK, resta in attesa';
    } else {
      this.el.disconnectModalSubtitle.textContent = `Disconnesso da ${remoteName}.`;
      this.el.disconnectModalMessage.textContent = `${detail} Premi "Riconnetti" per rientrare nella stanza ${roomCode || ''}.`;
      this.el.btnDisconnectModalReconnect.classList.remove('hidden');
      this.el.btnDisconnectModalOk.classList.remove('btn-primary', 'span-2');
      this.el.btnDisconnectModalOk.classList.add('btn-secondary');
      this.el.btnDisconnectModalOk.textContent = 'Chiudi';
    }

    this.el.disconnectModalBackdrop.classList.remove('hidden');
  }

  hideDisconnectModal() {
    if (this.el.disconnectModalBackdrop) {
      this.el.disconnectModalBackdrop.classList.add('hidden');
    }
  }

  showUpdateBanner(version = null) {
    this.el.updateBannerTitle.textContent = version
      ? `Nuova versione disponibile (v${version})`
      : 'Nuova versione disponibile';
    this.el.updateBanner.classList.remove('hidden');
  }

  _showInlineFeedback(el, message, isError) {
    el.textContent = message;
    el.classList.toggle('inline-error', Boolean(isError));
    el.classList.toggle('inline-feedback', !isError);
    el.classList.remove('hidden');
    clearTimeout(el.__hideTimer);
    el.__hideTimer = setTimeout(() => {
      el.classList.add('hidden');
    }, 3200);
  }

  applySettingsToUI(settings) {
    this.settings = settings;
    this.el.modePill.textContent = MODE_LABELS[settings.connectionMode] || 'Auto';
    this.el.chunkSizePill.textContent = `Chunk ${settings.chunkSizeKb} KB`;

    const modeCards = Array.from(this.el.modeGrid.querySelectorAll('.select-card'));
    for (const card of modeCards) {
      card.classList.toggle('selected', card.dataset.mode === settings.connectionMode);
    }

    const usesTurn = settings.connectionMode === 'relay' || settings.connectionMode === 'auto';
    const isAuto = settings.connectionMode === 'auto';
    const turnState = loadTurnState();
    const activeTurn = getActiveTurnConfig(settings);
    const hasTurn = Boolean(activeTurn);
    const bothSaved = turnState.configured.worker && turnState.configured.metered;
    const showWarning = usesTurn && (!hasTurn || Boolean(this.lastWorkerWarning));

    this.el.remoteTurnPanel.classList.toggle('hidden', !usesTurn);
    this.el.remoteTurnMissingWarning.classList.toggle('hidden', !showWarning);
    if (showWarning) {
      this.el.remoteTurnWarningText.textContent = !hasTurn
        ? (isAuto
          ? 'Nessun server TURN configurato: Auto proverà solo la rete locale/P2P. Configura un server TURN per abilitare il fallback automatico su reti diverse o 4G/5G.'
          : 'Nessun server TURN configurato: la connessione tenterà il collegamento diretto, ma potrebbe non riuscire tra reti mobili o firewall restrittivi.')
        : this.lastWorkerWarning;
    }

    this.el.remoteTurnStatusPill.textContent = hasTurn
      ? (activeTurn.badgeLabel || `Attivo: ${activeTurn.label}`)
      : 'TURN non configurato';
    this.el.remoteTurnStatusPill.classList.toggle('is-active', hasTurn);
    this.el.remoteTurnStatusPill.classList.toggle('is-none', !hasTurn);

    this.el.homeTurnSwitcher.classList.toggle('hidden', !(usesTurn && bothSaved));
    const homePills = Array.from(this.el.homeTurnSwitcher.querySelectorAll('.switch-pill'));
    for (const pill of homePills) {
      pill.classList.toggle('active', pill.dataset.provider === turnState.active);
    }

    const isOffline = settings.connectionMode === 'offline';
    this.el.onlinePairingLayout.classList.toggle('hidden', isOffline);
    this.el.offlinePairingCard.classList.toggle('hidden', !isOffline);

    this.el.settingDeviceName.value = settings.deviceName;
    this.el.settingChunkSize.value = String(settings.chunkSizeKb);
    this.el.settingSignalingMode.value = settings.signalingMode;
    this.el.customSignalingFields.classList.toggle('hidden', settings.signalingMode !== 'custom');
    this.el.settingSigHost.value = settings.signalingHost;
    this.el.settingSigPort.value = String(settings.signalingPort);
    this.el.settingSigPath.value = settings.signalingPath;
    this.el.settingSigSecure.checked = Boolean(settings.signalingSecure);
    this.el.settingStunUrls.value = (settings.stunUrls || []).join('\n');
    this.el.settingTurnUrl.value = settings.turnUrl;
    this.el.settingTurnUser.value = settings.turnUsername;
    this.el.settingTurnPass.value = settings.turnCredential;
    this.el.settingAutoDownload.checked = Boolean(settings.autoDownload);
    this.el.settingWakeLock.checked = Boolean(settings.wakeLockEnabled);
  }

  renderRoom(roomCode) {
    this.el.roomCodeDisplay.textContent = roomCode || '------';
    this._renderQrCode(roomCode ? buildRoomUrl(roomCode) : '');
  }

  _renderQrCode(url) {
    this._renderQrInto(this.el.qrContainer, url, 'M');
  }

  _renderQrInto(container, text, errorCorrection = 'M') {
    container.textContent = '';
    if (!text || typeof globalThis.qrcode !== 'function') {
      const msg = document.createElement('span');
      msg.className = 'qr-caption';
      msg.textContent = text ? 'QR non disponibile offline' : 'Generazione QR...';
      container.appendChild(msg);
      return;
    }
    try {
      const qr = globalThis.qrcode(0, errorCorrection);
      qr.addData(text);
      qr.make();
      const svgMarkup = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
      const parser = new DOMParser();
      const doc = parser.parseFromString(svgMarkup, 'image/svg+xml');
      const svgEl = doc.documentElement;
      if (svgEl && svgEl.nodeName.toLowerCase() === 'svg') {
        svgEl.setAttribute('aria-label', 'QR Code AirDeck');
        container.appendChild(document.importNode(svgEl, true));
      }
    } catch {
      const msg = document.createElement('span');
      msg.className = 'qr-caption';
      msg.textContent = text.length > 1800
        ? 'SDP troppo lungo per un singolo QR: usa Copia / Incolla.'
        : 'Errore generazione QR';
      container.appendChild(msg);
    }
  }

  renderState(snapshot) {
    const { state, label, context } = snapshot;
    this.el.diagFsmPill.textContent = state;

    const isLoading = [
      ConnectionState.BOOTING,
      ConnectionState.CONNECTING_DIRECT,
      ConnectionState.FALLBACK_RELAY,
      ConnectionState.CONNECTING_RELAY,
      ConnectionState.RECONNECTING
    ].includes(state);
    const isConnected = state === ConnectionState.CONNECTED;
    const isWaiting = state === ConnectionState.HOST_WAITING;
    const isError = state === ConnectionState.ERROR;

    this.el.statusSpinner.classList.toggle('hidden', !isLoading);
    this.el.statusDot.classList.toggle('dot-loading', isLoading);
    this.el.statusDot.classList.toggle('dot-waiting', isWaiting);
    this.el.statusDot.classList.toggle('dot-connected', isConnected);
    this.el.statusDot.classList.toggle('dot-error', isError);

    if (isConnected) {
      const remoteName = this.connectionManager.getRemotePeerInfo()?.deviceName || context.remote?.deviceName || 'Dispositivo remoto';
      this.el.statusLabel.textContent = `Connesso a ${remoteName}`;
      this.el.statusSublabel.textContent = `Stanza ${this.connectionManager.getRoomCode()} • Canale dati sicuro WebRTC`;
      this.hideError();
      this.hideDisconnectModal();
    } else if (isWaiting) {
      this.el.statusLabel.textContent = 'In attesa del secondo dispositivo...';
      this.el.statusSublabel.textContent = context.message || `Scansiona il QR o digita ${this.connectionManager.getRoomCode()} sull'altro dispositivo`;
    } else if (isError) {
      this.el.statusLabel.textContent = context.error?.title || 'Errore di connessione';
      this.el.statusSublabel.textContent = 'Premi "Riprova" o verifica le impostazioni nella scheda Tecnico';
      if (context.error) {
        this.showError(context.error);
      }
    } else {
      this.el.statusLabel.textContent = label;
      this.el.statusSublabel.textContent = context.message || 'Inizializzazione WebRTC...';
    }

    this.el.connectedActions.classList.toggle('hidden', !isConnected);
    this.el.filesOfflineNotice.classList.toggle('hidden', isConnected);
    this.el.btnPickFiles.disabled = !isConnected;
    this.el.btnSendClipboard.disabled = !isConnected;
    this.el.btnJoinRoom.disabled = isLoading;

    this.el.transportBadge.classList.toggle('is-live', isConnected);
    if (!isConnected) {
      this.el.transportBadge.textContent = isError ? 'Errore' : (isWaiting ? 'Pronto' : 'Connessione...');
      this.el.transportBadge.classList.remove('is-relay');
    }

    this.renderScreenState(this.screenManager.getSnapshot());
  }

  showError(errorObj) {
    this.el.errorTitle.textContent = errorObj.title || 'Errore di connessione';
    this.el.errorDetail.textContent = errorObj.detail || '';
    this.el.errorHint.textContent = errorObj.hint || 'Premi "Riprova" per ripetere il tentativo.';
    this.el.errorCard.classList.remove('hidden');
  }

  hideError() {
    this.el.errorCard.classList.add('hidden');
  }

  renderSignalingStatus({ status, message }) {
    const show = status === 'reconnecting' || status === 'degraded';
    this.el.signalingBanner.classList.toggle('hidden', !show);
    if (show) {
      this.el.signalingSpinner.classList.toggle('hidden', status !== 'reconnecting');
      this.el.signalingNoticeText.textContent = message || 'Riconnessione al signaling in corso...';
    } else if (status === 'connected') {
      this.hideError();
    }
  }

  renderDiagnostics(diag) {
    this.el.diagTransport.textContent = diag.transportKind || 'Non connesso';
    this.el.diagIceState.textContent = diag.iceConnectionState || 'new';
    this.el.diagPcState.textContent = diag.peerConnectionState || 'new';
    this.el.diagRtt.textContent = typeof diag.rttMs === 'number' ? `${diag.rttMs} ms` : '-';
    this.el.diagCandidates.textContent = `${diag.localCandidateType || '-'} / ${diag.remoteCandidateType || '-'}`;
    this.el.diagBytes.textContent = `${formatBytes(diag.bytesSent)} / ${formatBytes(diag.bytesReceived)}`;
    this.el.diagSignaling.textContent = diag.signalingServer || 'PeerJS Cloud (default)';

    if (this.connectionManager.isConnected()) {
      this.el.transportBadge.textContent = diag.transportKind || 'Connesso';
      this.el.transportBadge.classList.toggle('is-relay', String(diag.transportKind).includes('Relay'));
    }
  }

  _bindWakeLockToggle() {
    if (!this.el.wakeBadge) return;
    this.el.wakeBadge.addEventListener('click', async () => {
      const nextEnabled = await this.wakeLockManager.toggle();
      this.settings = this.onSaveSettings({ wakeLockEnabled: nextEnabled });
      this.el.settingWakeLock.checked = Boolean(nextEnabled);
    });
  }

  renderWakeLockStatus({ supported, enabled, active }) {
    if (!this.el.wakeBadge) return;
    this.el.wakeBadge.classList.toggle('hidden', !supported);
    const isOn = Boolean(enabled && active);
    this.el.wakeBadge.classList.toggle('is-off', !isOn);
    this.el.wakeBadge.setAttribute('aria-pressed', String(isOn));
    this.el.wakeBadge.title = isOn
      ? 'Schermo sempre acceso attivo (tocca per disattivare)'
      : 'Schermo sempre acceso disattivato (tocca per attivare)';
    if (this.el.wakeBadgeLabel) {
      this.el.wakeBadgeLabel.textContent = isOn ? 'Wake' : 'Wake off';
    }
  }

  renderTransfers(transfers) {
    const activeCount = transfers.filter((t) => t.status === 'queued' || t.status === 'sending' || t.status === 'receiving').length;
    this.el.navFilesBadge.textContent = String(activeCount);
    this.el.navFilesBadge.classList.toggle('hidden', activeCount === 0);

    const list = this.el.transferList;
    list.textContent = '';

    if (transfers.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'empty-state';
      empty.textContent = 'Nessun trasferimento ancora. I file inviati e ricevuti appariranno qui con velocità e avanzamento in tempo reale.';
      list.appendChild(empty);
      return;
    }

    for (const item of transfers) {
      const row = document.createElement('div');
      row.className = 'transfer-item';

      const top = document.createElement('div');
      top.className = 'tx-top';

      const name = document.createElement('div');
      name.className = 'tx-name';
      name.textContent = `${item.direction === 'send' ? '↑ ' : '↓ '}${item.name}`;

      const pct = document.createElement('strong');
      pct.textContent = `${item.progress}%`;

      top.append(name, pct);

      const meta = document.createElement('div');
      meta.className = 'tx-meta';
      const sizeSpan = document.createElement('span');
      sizeSpan.textContent = `${formatBytes(item.transferredBytes)} / ${formatBytes(item.size)}`;
      meta.appendChild(sizeSpan);

      if (item.speedBps > 0 && (item.status === 'sending' || item.status === 'receiving' || item.status === 'completed')) {
        const speedSpan = document.createElement('span');
        speedSpan.textContent = formatSpeed(item.speedBps);
        meta.appendChild(speedSpan);
      }

      const track = document.createElement('div');
      track.className = 'tx-progress-track';
      const fill = document.createElement('div');
      fill.className = 'tx-progress-fill';
      if (item.status === 'completed') fill.classList.add('is-done');
      if (item.status === 'error' || item.status === 'cancelled') fill.classList.add('is-error');
      fill.style.width = `${Math.max(0, Math.min(100, item.progress))}%`;
      track.appendChild(fill);

      const actions = document.createElement('div');
      actions.className = 'tx-actions';

      const status = document.createElement('span');
      status.className = 'tx-status';
      if (item.status === 'completed') status.classList.add('is-done');
      if (item.status === 'error' || item.status === 'cancelled') status.classList.add('is-error');
      status.textContent = item.error ? `${TX_STATUS_LABELS[item.status]}: ${item.error}` : (TX_STATUS_LABELS[item.status] || item.status);
      actions.appendChild(status);

      const rightBtns = document.createElement('div');
      rightBtns.className = 'btn-row';

      if (item.status === 'completed' && item.downloadUrl) {
        const dlBtn = document.createElement('button');
        dlBtn.type = 'button';
        dlBtn.className = 'btn btn-secondary btn-compact';
        dlBtn.textContent = 'Scarica';
        dlBtn.addEventListener('click', () => this.transferManager.triggerDownload(item.id));
        rightBtns.appendChild(dlBtn);
      }

      if (item.status === 'queued' || item.status === 'sending' || item.status === 'receiving') {
        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'btn btn-danger btn-compact';
        cancelBtn.textContent = 'Annulla';
        cancelBtn.addEventListener('click', () => this.transferManager.cancelTransfer(item.id));
        rightBtns.appendChild(cancelBtn);
      }

      actions.appendChild(rightBtns);
      row.append(top, meta, track, actions);
      list.appendChild(row);
    }
  }

  renderClipboard(history) {
    const list = this.el.clipboardList;
    list.textContent = '';

    if (history.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'empty-state';
      empty.textContent = 'Nessun testo condiviso nella sessione corrente.';
      list.appendChild(empty);
      return;
    }

    for (const entry of history) {
      const card = document.createElement('div');
      card.className = 'clip-item';

      const body = document.createElement('div');
      body.className = 'clip-body';

      const dir = document.createElement('div');
      dir.className = 'clip-dir';
      dir.textContent = entry.direction === 'send' ? 'Inviato' : 'Ricevuto';

      const text = document.createElement('div');
      text.className = 'clip-text';
      text.textContent = entry.text;

      body.append(dir, text);

      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'btn btn-secondary btn-compact';
      copyBtn.textContent = 'Copia';
      copyBtn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(entry.text);
          copyBtn.textContent = 'Copiato';
          setTimeout(() => {
            copyBtn.textContent = 'Copia';
          }, 1500);
        } catch {
          window.prompt('Copia testo:', entry.text);
        }
      });

      card.append(body, copyBtn);
      list.appendChild(card);
    }
  }

  renderScreenState(snapshot) {
    const {
      state,
      supported,
      remoteStream,
      localVideoTrackCount = 0,
      voipMicActive = false,
      pipKeepAliveSupported = false,
      pipKeepAliveActive = false,
      pipKeepAliveError = null,
      mediaIceState = 'new',
      errorMessage
    } = snapshot;
    const isConnected = this.connectionManager.isConnected();

    this.el.screenUnsupportedBanner.classList.toggle('hidden', supported);
    this.el.screenErrorBanner.classList.toggle('hidden', !errorMessage);
    if (errorMessage) {
      this.el.screenErrorText.textContent = errorMessage;
    }
    const showIosNote = this.isAppleMobile && (state === 'sharing' || state === 'starting');
    this.el.screenIosBgNotice.classList.toggle('hidden', !showIosNote);
    if (showIosNote) {
      this.el.screenIosBgNoticeText.textContent = voipMicActive
        ? 'Keep-Alive VoIP attivo su iOS (microfono attivo per mantenere la sessione in background; audio muto di default sul PC).'
        : 'Su iOS, attivare il Keep-Alive VoIP via microfono aiuta a evitare la sospensione del flusso video in background.';
    }

    const labels = {
      idle: 'Inattivo',
      starting: 'Avvio...',
      sharing: 'In trasmissione',
      receiving: 'In ricezione',
      error: 'Errore'
    };
    this.el.screenStatePill.textContent = labels[state] || state;

    // Reserve #screen-video strictly for remoteStream (never show localStream here to avoid mirror loop)
    const remoteVideo = this.el.screenVideo;
    if (remoteStream) {
      if (remoteVideo.srcObject !== remoteStream) {
        remoteVideo.autoplay = true;
        remoteVideo.playsInline = true;
        remoteVideo.muted = true;
        remoteVideo.srcObject = remoteStream;
        const playPromise = remoteVideo.play();
        if (playPromise && typeof playPromise.catch === 'function') {
          playPromise.catch((err) => {
            const detail = err?.message || err?.name || String(err);
            console.error('[AirDeck Screen] Errore remoteVideo.play():', err);
            this.logger.error('Screen', 'Errore avvio riproduzione video remoto (remoteVideo.play)', detail);
          });
        }
      }
      this.el.screenPlaceholder.classList.add('hidden');
    } else {
      if (remoteVideo.srcObject !== null) {
        remoteVideo.srcObject = null;
      }
      this.el.screenPlaceholder.classList.remove('hidden');
      if (state === 'sharing') {
        this.el.screenPlaceholderTitle.textContent = 'Stai trasmettendo il tuo schermo';
        this.el.screenPlaceholderDesc.textContent = `Flusso attivo (${localVideoTrackCount} traccia video • ICE: ${mediaIceState}). Anteprima locale disattivata per evitare l'effetto specchio.`;
      } else if (state === 'starting') {
        this.el.screenPlaceholderTitle.textContent = 'Avvio condivisione schermo...';
        this.el.screenPlaceholderDesc.textContent = 'Attesa conferma dal sistema e invio stream al dispositivo remoto.';
      } else {
        this.el.screenPlaceholderTitle.textContent = 'Nessuno stream attivo';
        this.el.screenPlaceholderDesc.textContent = 'Avvia la condivisione dal PC o da questo dispositivo per visualizzare lo schermo in diretta.';
      }
    }

    this.el.btnScreenShare.disabled = !supported || !isConnected || state === 'starting' || state === 'sharing';
    this.el.btnScreenShareLabel.textContent = state === 'receiving'
      ? 'Prendi il Controllo (Condividi)'
      : (state === 'starting' ? 'Avvio...' : 'Condividi Schermo');
    this.el.btnScreenStop.disabled = state !== 'sharing';

    const hasRemoteVideo = Boolean(remoteStream);
    this.el.screenVideo.classList.toggle('is-clickable', hasRemoteVideo);
    if (this.el.btnScreenFsOverlay) {
      this.el.btnScreenFsOverlay.classList.toggle('hidden', !hasRemoteVideo);
    }
    if (!hasRemoteVideo && this.el.screenPlayerWrap.classList.contains('is-pseudo-fullscreen')) {
      this.el.screenPlayerWrap.classList.remove('is-pseudo-fullscreen');
    }
    this.el.btnScreenFullscreen.disabled = !hasRemoteVideo;
    this.el.btnScreenPip.disabled = !(hasRemoteVideo && document.pictureInPictureEnabled);
    this.el.btnScreenMute.disabled = !hasRemoteVideo;
    this._syncFullscreenUI();
    this._updateMuteButton();

    const showPipKeepAlive = state === 'sharing' && (pipKeepAliveSupported || this.isAppleMobile);
    this.el.pipKeepAliveWrap.classList.toggle('hidden', !showPipKeepAlive);
    this.el.btnPipKeepAliveLabel.textContent = pipKeepAliveActive
      ? 'Chiudi PiP Keep-Alive'
      : 'Mantieni attivo in background (PiP)';
    if (pipKeepAliveError && showPipKeepAlive) {
      this._showInlineFeedback(this.el.pipKeepAliveFeedback, pipKeepAliveError, true);
    }
  }

  renderLogs(entries) {
    const logEl = this.el.eventLog;
    logEl.textContent = '';

    if (!entries || entries.length === 0) {
      const line = document.createElement('div');
      line.className = 'log-line';
      line.textContent = 'Nessun evento registrato.';
      logEl.appendChild(line);
      return;
    }

    for (const entry of entries.slice(-120)) {
      const line = document.createElement('div');
      line.className = `log-line log-${entry.level}`;
      const time = entry.ts.slice(11, 19);
      line.textContent = `[${time}] [${entry.category}] ${entry.message}${entry.detail ? ` — ${entry.detail}` : ''}`;
      logEl.appendChild(line);
    }
    logEl.scrollTop = logEl.scrollHeight;
  }
}
