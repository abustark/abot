/**
 * ABot — dom.js
 * Extracted from index.html inline module (Phase 2 de-monolithization).
 * Logic frozen; only imports/exports/state.* renames were applied.
 */
export const dom = {
    authSection: document.getElementById('auth-section'),
    authSparkles: document.getElementById('auth-sparkles'),
    appContainer: document.getElementById('app-container'),
    loginView: document.getElementById('login-view'),
    signupView: document.getElementById('signup-view'),
    forgotPasswordView: document.getElementById('forgot-password-view'),
    verifyEmailView: document.getElementById('verify-email-view'),
    verifyEmailAddress: document.getElementById('verify-email-address'),
    checkVerificationBtn: document.getElementById('check-verification-btn'),
    resendVerificationBtn: document.getElementById('resend-verification-btn'),
    verifyBackToLogin: document.getElementById('verify-back-to-login'),
    loginForm: document.getElementById('login-form'),
    signupForm: document.getElementById('signup-form'),
    forgotPasswordForm: document.getElementById('forgot-password-form'),
    showSignup: document.getElementById('show-signup'),
    showLogin: document.getElementById('show-login'),
    showForgotPassword: document.getElementById('show-forgot-password'),
    backToLogin: document.getElementById('back-to-login'),
    guestSigninBtn: document.getElementById('guest-signin-btn'),
    signoutBtn: document.getElementById('signoutBtn'),
    errorMessage: document.getElementById('error-message'),
    userAvatar: document.getElementById('userAvatar'),
    userEmailDisplay: document.getElementById('userEmailDisplay'),
    messageInput: document.getElementById('messageInput'),
    sendBtn: document.getElementById('sendBtn'),
    stopBtn: document.getElementById('stopBtn'),
    chatHistoryContainer: document.getElementById('chatHistoryContainer'),
    chatHistory: document.getElementById('chatHistory'),
    sidebar: document.getElementById('sidebar'),
    sidebarToggle: document.getElementById('sidebarToggle'),
    sidebarCloseBtn: document.getElementById('sidebarCloseBtn'),
    sidebarOverlay: document.getElementById('sidebarOverlay'),
    newChatSpinner: document.getElementById('new-chat-spinner'),
    newChatBtn: document.getElementById('newChatBtn'),
    chatList: document.getElementById('chatList'),
    modelSelectorBtn: document.getElementById('modelSelectorBtn'),
    modelSelectorLabel: document.getElementById('modelSelectorLabel'),
    modelSelectorPanel: document.getElementById('modelSelectorPanel'),
    headerChatTitle: document.getElementById('headerChatTitle'),
    headerLogo: document.getElementById('headerLogo'),
    headerSearchBtn: document.getElementById('headerSearchBtn'),
    promptModal: document.getElementById('promptModal'),
    promptOverlay: document.getElementById('promptOverlay'),
    promptPanel: document.getElementById('promptPanel'),
    promptTextarea: document.getElementById('promptTextarea'),
    promptSaveBtn: document.getElementById('promptSaveBtn'),
    promptCancelBtn: document.getElementById('promptCancelBtn'),
    searchChats: document.getElementById('searchChats'),
    importChatBtn: document.getElementById('importChatBtn'),
    importFileInput: document.getElementById('importFileInput'),
    deleteModal: document.getElementById('deleteModal'),
    deleteOverlay: document.getElementById('deleteOverlay'),
    deletePanel: document.getElementById('deletePanel'),
    deleteModalBody: document.getElementById('deleteModalBody'),
    deleteCancelBtn: document.getElementById('deleteCancelBtn'),
    deleteConfirmBtn: document.getElementById('deleteConfirmBtn'),
    guestLimitModal: document.getElementById('guestLimitModal'),
    guestLimitOverlay: document.getElementById('guestLimitOverlay'),
    guestLimitPanel: document.getElementById('guestLimitPanel'),
    guestGoogleLinkBtn: document.getElementById('guestGoogleLinkBtn'),
    guestLimitCancelBtn: document.getElementById('guestLimitCancelBtn'),
    appHeader: document.getElementById('appHeader'),
    composerDock: document.getElementById('composerDock'),
    toastStack: document.getElementById('toast-stack'),
    appLoader: document.getElementById('app-loader'),
    loaderDots: document.getElementById('dot-loader'), // 2.4.3: starting-site dot-matrix loader
};

// --- Phase 3 additions (search + settings) ---
dom.commandPalette = document.getElementById('commandPalette');
dom.commandPaletteOverlay = document.getElementById('commandPaletteOverlay');
dom.commandPalettePanel = document.getElementById('commandPalettePanel');
dom.commandPaletteInput = document.getElementById('commandPaletteInput');
dom.commandPaletteList = document.getElementById('commandPaletteList');
dom.searchPanel = document.getElementById('searchPanel');
dom.messageSearchInput = document.getElementById('messageSearchInput');
dom.searchResults = document.getElementById('searchResults');
// v1.0.7: the settings panel became the account menu behind the profile row.
dom.profileMenuBtn = document.getElementById('profileMenuBtn');
dom.profileMenu = document.getElementById('profileMenu');
dom.timestampsToggle = document.getElementById('timestampsToggle');
dom.ttsToggle = document.getElementById('ttsToggle');
dom.hapticsToggle = document.getElementById('hapticsToggle');
dom.webSearchChip = document.getElementById('webSearchChip');
dom.thinkingChip = document.getElementById('thinkingChip');
dom.jumpToLatest = document.getElementById('jumpToLatest');
dom.sidebarThemeSwitch = document.getElementById('sidebarThemeSwitch');
dom.sidebarPromptBtn = document.getElementById('sidebarPromptBtn');
// 2.3.4: composerHint removed with the under-composer shortcut row (only the
// disclaimer stays there); message search moved to the header.
dom.searchCloseBtn = document.getElementById('searchCloseBtn');
// v1.0.6 new-chat landing (empty state centres the composer).
dom.emptyWelcome = document.getElementById('emptyWelcome');
dom.emptySuggestions = document.getElementById('emptySuggestions');
dom.composerToolbar = document.getElementById('composerToolbar');
dom.composerMeta = document.getElementById('composerMeta');
dom.contextWindowHint = document.getElementById('contextWindowHint');
dom.composerPersonaGroup = document.getElementById('composerPersonaGroup');
dom.composerPersonaChip = document.getElementById('composerPersonaChip');
dom.composerPersonaLabel = document.getElementById('composerPersonaLabel');
dom.composerPersonaClearBtn = document.getElementById('composerPersonaClearBtn');
dom.compareToggleBtn = document.getElementById('compareToggleBtn');
dom.compareBar = document.getElementById('compareBar');
dom.compareModelSelect = document.getElementById('compareModelSelect');
dom.compareCloseBtn = document.getElementById('compareCloseBtn');
dom.modelParamsBtn = document.getElementById('modelParamsBtn');
dom.modelParamsModal = document.getElementById('modelParamsModal');
dom.modelParamsOverlay = document.getElementById('modelParamsOverlay');
dom.modelParamsCloseBtn = document.getElementById('modelParamsCloseBtn');
dom.modelParamsForm = document.getElementById('modelParamsForm');
dom.modelParamsResetBtn = document.getElementById('modelParamsResetBtn');
dom.paramTempInput = document.getElementById('paramTempInput');
dom.paramTopPInput = document.getElementById('paramTopPInput');
dom.paramMaxTokensInput = document.getElementById('paramMaxTokensInput');
dom.paramEffortSelect = document.getElementById('paramEffortSelect');
dom.responseStatsToggle = document.getElementById('responseStatsToggle');
dom.scrollProgressBar = document.getElementById('scrollProgressBar');
dom.focusModeToggle = document.getElementById('focusModeToggle');
dom.readingWidthGroup = document.getElementById('readingWidthGroup');
dom.fontSizeGroup = document.getElementById('fontSizeGroup');
dom.artifactDrawer = document.getElementById('artifactDrawer');
dom.artifactTitle = document.getElementById('artifactTitle');
dom.artifactLang = document.getElementById('artifactLang');
dom.artifactTabCode = document.getElementById('artifactTabCode');
dom.artifactTabPreview = document.getElementById('artifactTabPreview');
dom.artifactCopyBtn = document.getElementById('artifactCopyBtn');
dom.artifactSaveBtn = document.getElementById('artifactSaveBtn');
dom.artifactCloseBtn = document.getElementById('artifactCloseBtn');
dom.artifactCodePane = document.getElementById('artifactCodePane');
dom.artifactPreviewPane = document.getElementById('artifactPreviewPane');
dom.byokFetchOrModelsBtn = document.getElementById('byokFetchOrModelsBtn');
dom.byokOrFetchedWrap = document.getElementById('byokOrFetchedWrap');
dom.composerCharCount = document.getElementById('composerCharCount');
dom.exportAllVaultBtn = document.getElementById('exportAllVaultBtn');
dom.shortcutsBtn = document.getElementById('shortcutsBtn');
dom.diagnosticsBtn = document.getElementById('diagnosticsBtn');
dom.settingsBtn = document.getElementById('settingsBtn');
dom.settingsModal = document.getElementById('settingsModal');
dom.settingsOverlay = document.getElementById('settingsOverlay');
dom.settingsCloseBtn = document.getElementById('settingsCloseBtn');
dom.byokBtn = document.getElementById('byokBtn');
dom.byokStatusBadge = document.getElementById('byokStatusBadge');
dom.byokModal = document.getElementById('byokModal');
dom.byokOverlay = document.getElementById('byokOverlay');
dom.byokCloseBtn = document.getElementById('byokCloseBtn');
dom.byokDoneBtn = document.getElementById('byokDoneBtn');
dom.byokOnlyToggle = document.getElementById('byokOnlyToggle');
dom.byokRememberToggle = document.getElementById('byokRememberToggle');
dom.byokClearOnSignOutToggle = document.getElementById('byokClearOnSignOutToggle');
dom.byokProviderList = document.getElementById('byokProviderList');
dom.byokCustomProviderBox = document.getElementById('byokCustomProviderBox');
dom.byokCustomModelForm = document.getElementById('byokCustomModelForm');
dom.byokCustomModelInput = document.getElementById('byokCustomModelInput');
dom.byokAddModelBtn = document.getElementById('byokAddModelBtn');
dom.byokCustomModelList = document.getElementById('byokCustomModelList');
dom.byokCustomModelStatus = document.getElementById('byokCustomModelStatus');
dom.byokClearAllBtn = document.getElementById('byokClearAllBtn');
dom.vaultModal = document.getElementById('vaultModal');
dom.vaultOverlay = document.getElementById('vaultOverlay');
dom.vaultForm = document.getElementById('vaultForm');
dom.vaultModalTitle = document.getElementById('vault-modal-title');
dom.vaultModalDesc = document.getElementById('vaultModalDesc');
dom.vaultPassphraseInput = document.getElementById('vaultPassphraseInput');
dom.vaultConfirmWrap = document.getElementById('vaultConfirmWrap');
dom.vaultConfirmInput = document.getElementById('vaultConfirmInput');
dom.vaultStrengthHint = document.getElementById('vaultStrengthHint');
dom.vaultErrorMsg = document.getElementById('vaultErrorMsg');
dom.vaultCancelBtn = document.getElementById('vaultCancelBtn');
dom.vaultSubmitBtn = document.getElementById('vaultSubmitBtn');
dom.shortcutsModal = document.getElementById('shortcutsModal');
dom.shortcutsOverlay = document.getElementById('shortcutsOverlay');
dom.shortcutsCloseBtn = document.getElementById('shortcutsCloseBtn');
dom.diagModal = document.getElementById('diagModal');
dom.diagOverlay = document.getElementById('diagOverlay');
dom.diagCloseBtn = document.getElementById('diagCloseBtn');
dom.diagDoneBtn = document.getElementById('diagDoneBtn');
dom.diagResetCacheBtn = document.getElementById('diagResetCacheBtn');
dom.diagStats = document.getElementById('diagStats');
dom.feedbackBtn = document.getElementById('feedbackBtn');
dom.feedbackModal = document.getElementById('feedbackModal');
dom.feedbackOverlay = document.getElementById('feedbackOverlay');
dom.feedbackCloseBtn = document.getElementById('feedbackCloseBtn');
dom.feedbackTypeGroup = document.getElementById('feedbackTypeGroup');
dom.feedbackInput = document.getElementById('feedbackInput');
dom.feedbackIncludeDiag = document.getElementById('feedbackIncludeDiag');
dom.feedbackErrorMeta = document.getElementById('feedbackErrorMeta');
dom.feedbackClearErrorsBtn = document.getElementById('feedbackClearErrorsBtn');
dom.feedbackPreview = document.getElementById('feedbackPreview');
dom.feedbackStatus = document.getElementById('feedbackStatus');
dom.feedbackDownloadBtn = document.getElementById('feedbackDownloadBtn');
dom.feedbackShareBtn = document.getElementById('feedbackShareBtn');
dom.feedbackCopyBtn = document.getElementById('feedbackCopyBtn');
dom.feedbackSubmitBtn = document.getElementById('feedbackSubmitBtn');
dom.voiceInputBtn = document.getElementById('voiceInputBtn');
dom.attachBtn = document.getElementById('attachBtn');
dom.attachInput = document.getElementById('attachInput');
dom.attachmentStrip = document.getElementById('attachmentStrip');
dom.slashMenu = document.getElementById('slashMenu');
dom.promptNavWrap = document.getElementById('promptNavWrap');
dom.promptNavBtn = document.getElementById('promptNavBtn');
dom.promptNavPanel = document.getElementById('promptNavPanel');
dom.folderModal = document.getElementById('folderModal');
dom.folderOverlay = document.getElementById('folderOverlay');
dom.folderForm = document.getElementById('folderForm');
dom.folderInput = document.getElementById('folderInput');
dom.folderCancelBtn = document.getElementById('folderCancelBtn');
dom.bulkSelectBtn = document.getElementById('bulkSelectBtn');
dom.bulkActionBar = document.getElementById('bulkActionBar');
dom.bulkExportVaultBtn = document.getElementById('bulkExportVaultBtn');
dom.bulkDeleteBtn = document.getElementById('bulkDeleteBtn');
dom.bulkDoneBtn = document.getElementById('bulkDoneBtn');
dom.customPresetName = document.getElementById('customPresetName');
dom.saveCustomPresetBtn = document.getElementById('saveCustomPresetBtn');

export function initDomExtras() {
dom.promptLibrary = document.getElementById('promptLibrary');

// Wait until Firebase / DOM ready — Google Sign-In button stays inside card.
dom.googleSigninBtn = document.getElementById('google-signin-btn');
}
