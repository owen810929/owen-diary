(() => {
  const CLIENT_ID_KEY = "owenDiary.googleClientId";
  const DRIVE_FOLDERS_KEY = "owenDiary.driveFolders";
  const DRAFT_PREFIX = "owenDiary.draft.";
  const SCOPES = [
    "https://www.googleapis.com/auth/drive.file",
    "https://www.googleapis.com/auth/drive.metadata.readonly",
    "https://www.googleapis.com/auth/documents.readonly"
  ].join(" ");
  const FOLDER_MIME = "application/vnd.google-apps.folder";
  const JSON_MIME = "application/json";
  const GOOGLE_DOC_MIME = "application/vnd.google-apps.document";
  const CACHE_VERSION = "2026-07-01";
  const GOOGLE_IDENTITY_SCRIPT_SRC = "https://accounts.google.com/gsi/client";
  const GOOGLE_IDENTITY_TIMEOUT_MS = 9000;
  const GOOGLE_READY_POLL_MS = 100;
  const GOOGLE_SCRIPT_RETRY_LIMIT = 1;
  const MAX_EXPORT_DAYS = 366;
  const DEFAULT_MOOD = "neutral";
  const MOOD_LABELS = {
    good: "好",
    neutral: "中性",
    bad: "壞"
  };

  const state = {
    accessToken: "",
    tokenClient: null,
    tokenClientId: "",
    tokenRequestMode: "",
    tokenRequestResolver: null,
    autoRestoreAttempted: false,
    connectionState: "notConfigured",
    googleIdentityScriptStatus: "notStarted",
    googleIdentityScriptPromise: null,
    googleIdentityScriptRetryCount: 0,
    googleIdentityScriptError: "",
    googleOAuthClientStatus: "notStarted",
    googleOAuthClientError: "",
    drive: null,
    currentFile: null,
    currentEntry: null,
    editorDate: "",
    editorDirty: false,
    pendingDraftForRestore: null,
    currentMonthStatus: new Map(),
    draftTimer: 0,
    importPreview: null
  };

  const els = {};

  document.addEventListener("DOMContentLoaded", init);

  function init() {
    bindElements();
    bindEvents();
    setInitialDates();
    loadSettings();
    updateConnectionState(getSavedClientId() ? "configured" : "notConfigured");
    setDriveStatus("Drive 資料夾尚未確認");
    updatePwaStatus();
    loadDate(els.entryDate.value);
    restoreGoogleSessionOnLoad();
    registerServiceWorker();
  }

  function bindElements() {
    [
      "connectionDot", "connectionText", "entryDate", "entryTitle", "entryContent",
      "entryImportant", "entryMeta", "editorMessage", "draftNotice",
      "restoreDraftButton", "deleteDraftButton", "todayButton", "prevDateButton", "nextDateButton", "loadDateButton",
      "saveDraftButton", "saveEntryButton", "calendarMonth", "calendarGrid",
      "calendarMessage", "prevMonthButton", "nextMonthButton", "refreshCalendarButton",
      "docInput", "previewImportButton", "writeImportButton", "importSummary",
      "previewList", "unresolvedList", "importMessage", "exportStartDate",
      "exportEndDate", "exportButton", "exportSummary", "exportResult",
      "exportDocName", "exportDocLink", "exportMessage", "clientIdInput",
      "saveClientButton", "connectButton", "disconnectButton", "driveStatus",
      "draftStatus", "pwaStatus", "googleIdentityStatus", "googleOAuthStatus",
      "pwaGoogleFallback", "settingsMessage"
    ].forEach((id) => {
      els[id] = document.getElementById(id);
    });
  }

  function bindEvents() {
    document.querySelectorAll(".tab-button").forEach((button) => {
      button.addEventListener("click", () => showView(button.dataset.view));
    });

    els.todayButton.addEventListener("click", () => changeEntryDate(todayIso()));
    els.prevDateButton.addEventListener("click", () => shiftEntryDate(-1));
    els.nextDateButton.addEventListener("click", () => shiftEntryDate(1));
    els.loadDateButton.addEventListener("click", () => changeEntryDate(els.entryDate.value));
    els.entryDate.addEventListener("change", () => changeEntryDate(els.entryDate.value));
    els.entryTitle.addEventListener("input", markEditorDirty);
    els.entryContent.addEventListener("input", markEditorDirty);
    document.querySelectorAll("input[name='entryMood']").forEach((input) => {
      input.addEventListener("change", markEditorDirty);
    });
    els.entryImportant.addEventListener("change", markEditorDirty);
    els.restoreDraftButton.addEventListener("click", restoreCurrentDraft);
    els.deleteDraftButton.addEventListener("click", deleteCurrentDraft);
    els.saveDraftButton.addEventListener("click", () => saveDraft(true));
    els.saveEntryButton.addEventListener("click", saveEntry);

    els.calendarMonth.addEventListener("change", () => loadCalendarMonth(els.calendarMonth.value));
    els.prevMonthButton.addEventListener("click", () => shiftMonth(-1));
    els.nextMonthButton.addEventListener("click", () => shiftMonth(1));
    els.refreshCalendarButton.addEventListener("click", () => loadCalendarMonth(els.calendarMonth.value));

    els.saveClientButton.addEventListener("click", saveClientId);
    els.connectButton.addEventListener("click", connectGoogle);
    els.disconnectButton.addEventListener("click", disconnectGoogle);

    els.previewImportButton.addEventListener("click", previewImport);
    els.writeImportButton.addEventListener("click", writeImport);
    els.exportButton.addEventListener("click", exportDiaryRange);
    window.addEventListener("pagehide", () => saveDraft(false));
  }

  function setInitialDates() {
    const today = todayIso();
    els.entryDate.value = today;
    els.calendarMonth.value = today.slice(0, 7);
    els.exportStartDate.value = today;
    els.exportEndDate.value = today;
  }

  function loadSettings() {
    const clientId = getSavedClientId();
    els.clientIdInput.value = clientId;
    setMessage(
      els.settingsMessage,
      clientId ? "Client ID 已儲存，可直接按「連線 Google」。" : "請輸入 Google OAuth Client ID。"
    );
    renderGoogleIdentityState();
    hidePwaGoogleFallback();
  }

  function getSavedClientId() {
    return localStorage.getItem(CLIENT_ID_KEY) || "";
  }

  function showView(viewId) {
    const editorView = document.getElementById("editorView");
    if (editorView && editorView.classList.contains("active") && viewId !== "editorView") {
      saveDraft(false);
    }

    document.querySelectorAll(".view").forEach((view) => view.classList.toggle("active", view.id === viewId));
    document.querySelectorAll(".tab-button").forEach((button) => {
      button.classList.toggle("active", button.dataset.view === viewId);
    });

    if (viewId === "calendarView") {
      loadCalendarMonth(els.calendarMonth.value);
    }
  }

  function todayIso() {
    const now = new Date();
    return formatLocalDate(now);
  }

  function formatLocalDate(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }

  function nowIsoWithOffset() {
    const date = new Date();
    const offsetMinutes = -date.getTimezoneOffset();
    const sign = offsetMinutes >= 0 ? "+" : "-";
    const abs = Math.abs(offsetMinutes);
    const hh = String(Math.floor(abs / 60)).padStart(2, "0");
    const mm = String(abs % 60).padStart(2, "0");
    return `${formatLocalDate(date)}T${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}:${String(date.getSeconds()).padStart(2, "0")}${sign}${hh}:${mm}`;
  }

  function draftKey(date) {
    return `${DRAFT_PREFIX}${date}`;
  }

  function scheduleDraftSave() {
    window.clearTimeout(state.draftTimer);
    state.draftTimer = window.setTimeout(() => saveDraft(false), 7000);
  }

  function markEditorDirty() {
    state.editorDirty = true;
    scheduleDraftSave();
  }

  function saveDraft(showMessage) {
    const date = state.editorDate || els.entryDate.value;
    if (!date) {
      return false;
    }

    window.clearTimeout(state.draftTimer);
    state.draftTimer = 0;

    if (!showMessage && !state.editorDirty) {
      renderDraftNotice();
      return Boolean(readDraft(date));
    }

    const draft = {
      title: els.entryTitle.value,
      content: els.entryContent.value,
      mood: getSelectedMood(),
      isImportant: els.entryImportant.checked,
      savedAt: nowIsoWithOffset()
    };

    if (!hasMeaningfulDraftContent(draft)) {
      if (state.editorDirty) {
        localStorage.removeItem(draftKey(date));
        clearPendingDraftForRestore(date);
      }
      state.editorDirty = false;
      renderDraftNotice();
      if (showMessage) {
        setMessage(els.editorMessage, "沒有內容可儲存為草稿。");
      }
      return false;
    }

    localStorage.setItem(draftKey(date), JSON.stringify(draft));
    state.editorDirty = false;
    clearPendingDraftForRestore(date);
    renderDraftNotice();
    if (showMessage) {
      setMessage(els.editorMessage, "草稿已儲存。", "success");
    }
    return true;
  }

  function readDraft(date) {
    try {
      const raw = localStorage.getItem(draftKey(date));
      if (!raw) {
        return null;
      }

      const draft = JSON.parse(raw);
      if (!hasMeaningfulDraftContent(draft)) {
        localStorage.removeItem(draftKey(date));
        return null;
      }
      return draft;
    } catch {
      return null;
    }
  }

  function normalizeMood(value) {
    return Object.prototype.hasOwnProperty.call(MOOD_LABELS, value) ? value : DEFAULT_MOOD;
  }

  function hasMeaningfulDraftContent(draft) {
    if (!draft || typeof draft !== "object") {
      return false;
    }

    const hasTitle = typeof draft.title === "string" && draft.title.trim() !== "";
    const hasContent = typeof draft.content === "string" && draft.content.trim() !== "";
    const hasNonDefaultMood = normalizeMood(draft.mood) !== DEFAULT_MOOD;
    return hasTitle || hasContent || hasNonDefaultMood || draft.isImportant === true;
  }

  function draftContentSignature(draft) {
    return JSON.stringify({
      title: draft && typeof draft.title === "string" ? draft.title : "",
      content: draft && typeof draft.content === "string" ? draft.content : "",
      mood: normalizeMood(draft && draft.mood),
      isImportant: Boolean(draft && draft.isImportant)
    });
  }

  function currentEditorSignature() {
    return draftContentSignature({
      title: els.entryTitle.value,
      content: els.entryContent.value,
      mood: getSelectedMood(),
      isImportant: els.entryImportant.checked
    });
  }

  function moodLabel(value) {
    return MOOD_LABELS[normalizeMood(value)];
  }

  function getSelectedMood() {
    const selected = document.querySelector("input[name='entryMood']:checked");
    return normalizeMood(selected ? selected.value : DEFAULT_MOOD);
  }

  function setSelectedMood(value) {
    const mood = normalizeMood(value);
    document.querySelectorAll("input[name='entryMood']").forEach((input) => {
      input.checked = input.value === mood;
    });
  }

  function clearDraft(date) {
    localStorage.removeItem(draftKey(date));
    clearPendingDraftForRestore(date);
    if (els.entryDate && els.entryDate.value === date) {
      renderDraftNotice();
    }
  }

  function clearPendingDraftForRestore(date) {
    if (!date || (state.pendingDraftForRestore && state.pendingDraftForRestore.date === date)) {
      state.pendingDraftForRestore = null;
    }
  }

  function setPendingDraftForRestore(date, draft) {
    const signature = draft ? draftContentSignature(draft) : "";
    const shouldRestore = Boolean(
      draft &&
      date === state.editorDate &&
      signature !== currentEditorSignature()
    );

    state.pendingDraftForRestore = shouldRestore ? { date, signature } : null;
    renderDraftNotice();
    return shouldRestore;
  }

  function renderDraftNotice() {
    const pending = state.pendingDraftForRestore;
    let hasPendingDraft = false;

    if (pending && pending.date === state.editorDate) {
      const draft = readDraft(pending.date);
      const signature = draft ? draftContentSignature(draft) : "";
      hasPendingDraft = Boolean(
        draft &&
        signature === pending.signature &&
        signature !== currentEditorSignature()
      );
      if (!hasPendingDraft) {
        state.pendingDraftForRestore = null;
      }
    }

    els.draftNotice.hidden = !hasPendingDraft;
    els.restoreDraftButton.disabled = !hasPendingDraft;
    els.deleteDraftButton.disabled = !hasPendingDraft;
  }

  async function loadDate(date) {
    if (!date) {
      return;
    }

    state.editorDate = date;
    state.editorDirty = false;
    state.pendingDraftForRestore = null;
    els.entryDate.value = date;
    els.calendarMonth.value = date.slice(0, 7);
    state.currentFile = null;
    state.currentEntry = null;
    renderDraftNotice();
    setMessage(els.editorMessage, "讀取中...");

    if (!state.accessToken) {
      applyEntry(newEntry(date), null);
      const hasDraft = showDraftPromptIfNeeded(date);
      if (!hasDraft) {
        setMessage(els.editorMessage, "尚未連線 Google，會先保留本機草稿。");
      }
      return;
    }

    try {
      const result = await getDiary(date);
      state.currentFile = result.file;
      state.currentEntry = result.entry;
      applyEntry(result.entry, result.file);
      const hasDraft = showDraftPromptIfNeeded(date);
      if (!hasDraft) {
        setMessage(els.editorMessage, result.file ? "已讀取 Drive 日記。" : "這天還沒有日記。", "success");
      }
    } catch (error) {
      applyEntry(newEntry(date), null);
      const hasDraft = showDraftPromptIfNeeded(date);
      if (!hasDraft) {
        setMessage(els.editorMessage, friendlyError(error), "error");
      }
    }
  }

  function shiftEntryDate(delta) {
    const currentDate = isValidDateInput(state.editorDate) ? state.editorDate : todayIso();

    const next = parseLocalDate(currentDate);
    next.setDate(next.getDate() + delta);
    changeEntryDate(formatLocalDate(next));
  }

  function changeEntryDate(date) {
    if (!date) {
      return;
    }

    saveDraft(false);
    loadDate(date);
  }

  function newEntry(date) {
    return {
      date,
      sourceDateText: date,
      title: "",
      content: "",
      mood: DEFAULT_MOOD,
      isImportant: false,
      history: [],
      createdAt: `${date}T00:00:00+08:00`,
      updatedAt: ""
    };
  }

  function applyEntry(entry, file) {
    els.entryTitle.value = entry.title || "";
    els.entryContent.value = entry.content || "";
    setSelectedMood(entry.mood);
    els.entryImportant.checked = Boolean(entry.isImportant);
    els.entryMeta.textContent = file
      ? `Drive 檔案：${file.name}，最後更新：${entry.updatedAt || "未知"}`
      : "尚未建立 Drive JSON。";
    state.editorDirty = false;
  }

  function showDraftPromptIfNeeded(date) {
    const draft = readDraft(date);
    const hasPendingDraft = setPendingDraftForRestore(date, draft);
    if (!hasPendingDraft) {
      return false;
    }

    setMessage(els.editorMessage, "這天有本機草稿，可選擇恢復或刪除。", "success");
    return true;
  }

  function restoreCurrentDraft() {
    const date = els.entryDate.value;
    const draft = readDraft(date);
    if (!draft) {
      clearPendingDraftForRestore(date);
      renderDraftNotice();
      setMessage(els.editorMessage, "這天沒有本機草稿。");
      return;
    }

    applyDraft(draft);
    clearPendingDraftForRestore(date);
    renderDraftNotice();
    setMessage(els.editorMessage, "已恢復本機草稿。", "success");
  }

  function applyDraft(draft) {
    els.entryTitle.value = draft.title || "";
    els.entryContent.value = draft.content || "";
    setSelectedMood(draft.mood);
    els.entryImportant.checked = Boolean(draft.isImportant);
    state.editorDirty = false;
  }

  function deleteCurrentDraft() {
    const date = els.entryDate.value;
    if (!date) {
      return;
    }

    window.clearTimeout(state.draftTimer);
    state.draftTimer = 0;

    if (!readDraft(date)) {
      clearPendingDraftForRestore(date);
      renderDraftNotice();
      setMessage(els.editorMessage, "這天沒有本機草稿。");
      return;
    }

    clearDraft(date);
    setMessage(els.editorMessage, "已刪除本機草稿。Google Drive 日記不會被刪除。", "success");
  }

  async function saveEntry() {
    const date = els.entryDate.value;
    if (!date) {
      setMessage(els.editorMessage, "請先選擇日期。", "error");
      return;
    }

    if (!state.accessToken) {
      const draftSaved = saveDraft(false);
      setMessage(
        els.editorMessage,
        draftSaved ? "尚未連線 Google，已保留本機草稿。" : "尚未連線 Google，且目前沒有內容可儲存為草稿。",
        "error"
      );
      return;
    }

    els.saveEntryButton.disabled = true;
    setMessage(els.editorMessage, "儲存中...");

    try {
      const existing = await getDiary(date);
      const payload = buildDiaryPayload(date, existing.entry, Boolean(existing.file));
      const file = await upsertDiaryFile(date, payload, existing.file);
      state.currentFile = file;
      state.currentEntry = payload;
      clearDraft(date);
      applyEntry(payload, file);
      setMessage(els.editorMessage, "已儲存到 Google Drive。", "success");
      if (els.calendarMonth.value === date.slice(0, 7)) {
        loadCalendarMonth(els.calendarMonth.value);
      }
    } catch (error) {
      const draftSaved = saveDraft(false);
      const draftMessage = draftSaved ? "草稿已保留。" : "目前沒有內容可儲存為草稿。";
      setMessage(els.editorMessage, `${friendlyError(error)} ${draftMessage}`, "error");
    } finally {
      els.saveEntryButton.disabled = false;
    }
  }

  function buildDiaryPayload(date, previous, hasExistingFile) {
    const title = els.entryTitle.value.trim();
    const content = els.entryContent.value;
    const mood = getSelectedMood();
    const isImportant = els.entryImportant.checked;
    const history = Array.isArray(previous.history) ? [...previous.history] : [];

    if (hasExistingFile) {
      const changed = previous.content !== content ||
        (previous.title || "") !== title ||
        normalizeMood(previous.mood) !== mood ||
        Boolean(previous.isImportant) !== isImportant;

      if (changed) {
        history.unshift({
          title: previous.title || "",
          content: previous.content || "",
          mood: normalizeMood(previous.mood),
          isImportant: Boolean(previous.isImportant),
          updatedAt: previous.updatedAt || ""
        });
      }
    }

    return {
      date,
      sourceDateText: previous.sourceDateText || date,
      title,
      content,
      mood,
      isImportant,
      history: history.slice(0, 3),
      createdAt: previous.createdAt || `${date}T00:00:00+08:00`,
      updatedAt: nowIsoWithOffset()
    };
  }

  function saveClientId() {
    const clientId = els.clientIdInput.value.trim();
    if (!clientId) {
      localStorage.removeItem(CLIENT_ID_KEY);
      state.accessToken = "";
      els.clientIdInput.value = "";
      setMessage(els.settingsMessage, "已清除 Client ID。");
      resetGoogleConnectionState("notConfigured");
      return;
    }

    persistClientId(clientId);
    els.clientIdInput.value = clientId;
    initializeTokenClientIfReady(clientId);
    setMessage(els.settingsMessage, "Client ID 已儲存，可直接按「連線 Google」。", "success");
  }

  function persistClientId(clientId) {
    if (getSavedClientId() === clientId) {
      updateConnectionState(state.accessToken ? "connected" : "configured");
      return false;
    }

    localStorage.setItem(CLIENT_ID_KEY, clientId);
    resetGoogleConnectionState("configured");
    return true;
  }

  async function connectGoogle() {
    const inputClientId = els.clientIdInput.value.trim();
    const clientId = inputClientId || getSavedClientId();
    if (!clientId) {
      setMessage(els.settingsMessage, "請先填入 Google OAuth Client ID。", "error");
      updateConnectionState("notConfigured");
      showView("settingsView");
      return;
    }

    hidePwaGoogleFallback();
    if (inputClientId) {
      persistClientId(inputClientId);
    } else {
      els.clientIdInput.value = clientId;
    }

    updateConnectionState("preparing");
    setMessage(els.settingsMessage, "正在載入 Google 登入程式。");
    const ready = await ensureGoogleIdentityReady({ allowRetry: true });
    if (!ready) {
      updateConnectionState("needsReconnect");
      showPwaGoogleFallbackIfNeeded();
      setMessage(els.settingsMessage, googleIdentityFailureMessage(), "error");
      return;
    }

    setMessage(els.settingsMessage, "正在準備 Google 連線。");
    if (!initializeTokenClient(clientId)) {
      updateConnectionState("needsReconnect");
      showPwaGoogleFallbackIfNeeded();
      setMessage(els.settingsMessage, googleOAuthClientFailureMessage(), "error");
      return;
    }

    requestGoogleAccessToken("", "manual");
  }

  function disconnectGoogle() {
    if (state.accessToken && window.google && window.google.accounts) {
      window.google.accounts.oauth2.revoke(state.accessToken);
    }
    state.accessToken = "";
    state.drive = null;
    state.currentFile = null;
    updateConnectionState(getSavedClientId() ? "configured" : "notConfigured");
    setDriveStatus("Drive 資料夾尚未確認");
    setMessage(els.settingsMessage, "已中斷 Google 連線。");
  }

  function resetGoogleConnectionState(nextState) {
    state.tokenClient = null;
    state.tokenClientId = "";
    state.tokenRequestMode = "";
    state.tokenRequestResolver = null;
    state.autoRestoreAttempted = false;
    setGoogleOAuthClientStatus("notStarted");
    hidePwaGoogleFallback();
    state.drive = null;
    state.currentFile = null;
    updateConnectionState(nextState);
    setDriveStatus("Drive 資料夾尚未確認");
  }

  function updateConnectionState(nextState) {
    state.connectionState = nextState;
    renderConnectionState();
  }

  function renderConnectionState() {
    const connected = Boolean(state.accessToken);
    els.connectionDot.classList.toggle("connected", connected);
    els.connectionDot.classList.toggle("warning", !connected);
    const labels = {
      notConfigured: "請輸入 Client ID",
      configured: "Client ID 已儲存",
      googleLoading: "正在載入 Google 登入程式",
      googleLoadFailed: "Google 登入程式無法載入",
      preparing: "正在準備 Google 連線",
      restoring: "正在恢復 Google 連線",
      connected: "Google 已連線",
      needsReconnect: "需要重新連接 Google",
      pwaFallback: "請用 Safari 開啟"
    };
    els.connectionText.textContent = connected ? "已連線" : labels[state.connectionState] || "未連線";
    if (els.connectButton) {
      els.connectButton.disabled = state.googleIdentityScriptStatus === "loading" || Boolean(state.tokenRequestResolver);
    }
  }

  async function restoreGoogleSessionOnLoad() {
    const clientId = getSavedClientId();
    if (!clientId || state.autoRestoreAttempted) {
      return;
    }

    state.autoRestoreAttempted = true;
    updateConnectionState("preparing");
    setDriveStatus("Drive 資料夾尚未確認");
    setMessage(els.settingsMessage, "Client ID 已儲存，正在載入 Google 登入程式。");
    const ready = await ensureGoogleIdentityReady({ allowRetry: false });
    if (!ready) {
      updateConnectionState("needsReconnect");
      showPwaGoogleFallbackIfNeeded();
      setMessage(els.settingsMessage, "Client ID 已儲存；Google 登入程式無法載入，需要重新連接 Google。", "error");
      return;
    }

    if (!initializeTokenClient(clientId)) {
      updateConnectionState("needsReconnect");
      showPwaGoogleFallbackIfNeeded();
      setMessage(els.settingsMessage, googleOAuthClientFailureMessage(), "error");
      return;
    }

    updateConnectionState("restoring");
    requestGoogleAccessToken("", "restore");
  }

  function googleIdentityReady() {
    return Boolean(window.google && window.google.accounts && window.google.accounts.oauth2);
  }

  async function ensureGoogleIdentityReady({ allowRetry }) {
    if (googleIdentityReady()) {
      setGoogleIdentityScriptStatus("loaded");
      return true;
    }

    if (state.googleIdentityScriptStatus === "failed") {
      if (!allowRetry || state.googleIdentityScriptRetryCount >= GOOGLE_SCRIPT_RETRY_LIMIT) {
        return false;
      }
      setMessage(els.settingsMessage, "正在重新載入 Google 登入程式。");
      return loadGoogleIdentityScript({ retry: true });
    }

    const loaded = await loadGoogleIdentityScript();
    if (loaded) {
      return true;
    }

    if (!allowRetry || state.googleIdentityScriptRetryCount >= GOOGLE_SCRIPT_RETRY_LIMIT) {
      return false;
    }

    setMessage(els.settingsMessage, "正在重新載入 Google 登入程式。");
    return loadGoogleIdentityScript({ retry: true });
  }

  function loadGoogleIdentityScript({ retry = false } = {}) {
    if (googleIdentityReady()) {
      setGoogleIdentityScriptStatus("loaded");
      return Promise.resolve(true);
    }
    if (state.googleIdentityScriptPromise && !retry) {
      return state.googleIdentityScriptPromise;
    }
    if (retry && state.googleIdentityScriptRetryCount >= GOOGLE_SCRIPT_RETRY_LIMIT) {
      return Promise.resolve(false);
    }

    if (retry) {
      state.googleIdentityScriptRetryCount += 1;
      removeGoogleIdentityScriptTag();
    }

    setGoogleIdentityScriptStatus("loading");

    const script = findGoogleIdentityScript() || createGoogleIdentityScriptTag();
    state.googleIdentityScriptPromise = new Promise((resolve) => {
      let settled = false;
      const startedAt = Date.now();
      let readyTimer = 0;
      let timeoutTimer = 0;

      const finish = (loaded, errorMessage = "") => {
        if (settled) {
          return;
        }
        settled = true;
        script.removeEventListener("load", onLoad);
        script.removeEventListener("error", onError);
        window.clearInterval(readyTimer);
        window.clearTimeout(timeoutTimer);
        if (loaded) {
          script.dataset.owenGsiStatus = "loaded";
          state.googleIdentityScriptPromise = Promise.resolve(true);
          setGoogleIdentityScriptStatus("loaded");
          resolve(true);
          return;
        }

        script.dataset.owenGsiStatus = "failed";
        state.googleIdentityScriptPromise = null;
        setGoogleIdentityScriptStatus("failed", errorMessage || "Google 登入程式無法載入。");
        resolve(false);
      };

      const onLoad = () => {
        if (googleIdentityReady()) {
          finish(true);
        }
      };

      const onError = () => finish(false, "Google 登入程式無法載入。");

      script.addEventListener("load", onLoad);
      script.addEventListener("error", onError);

      readyTimer = window.setInterval(() => {
        if (googleIdentityReady()) {
          finish(true);
          return;
        }

        if (Date.now() - startedAt >= GOOGLE_IDENTITY_TIMEOUT_MS) {
          finish(false, "Google 登入程式載入逾時。");
        }
      }, GOOGLE_READY_POLL_MS);

      timeoutTimer = window.setTimeout(() => {
        finish(false, "Google 登入程式載入逾時。");
      }, GOOGLE_IDENTITY_TIMEOUT_MS + GOOGLE_READY_POLL_MS);

      if (!script.parentNode) {
        document.head.appendChild(script);
      }
    });

    return state.googleIdentityScriptPromise;
  }

  function findGoogleIdentityScript() {
    return Array.from(document.getElementsByTagName("script")).find((script) => (
      normalizeScriptSrc(script.src) === GOOGLE_IDENTITY_SCRIPT_SRC
    ));
  }

  function createGoogleIdentityScriptTag() {
    const script = document.createElement("script");
    script.src = GOOGLE_IDENTITY_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.dataset.owenGsiStatus = "loading";
    return script;
  }

  function removeGoogleIdentityScriptTag() {
    const script = findGoogleIdentityScript();
    if (script && !googleIdentityReady()) {
      script.remove();
    }
  }

  function normalizeScriptSrc(src) {
    try {
      return new URL(src, window.location.href).href;
    } catch {
      return src;
    }
  }

  function initializeTokenClientIfReady(clientId) {
    if (!clientId || !googleIdentityReady()) {
      return false;
    }
    return initializeTokenClient(clientId);
  }

  function initializeTokenClient(clientId) {
    if (!clientId || !googleIdentityReady()) {
      return false;
    }
    if (state.tokenClient && state.tokenClientId === clientId) {
      setGoogleOAuthClientStatus("initialized");
      return true;
    }

    setGoogleOAuthClientStatus("initializing");
    try {
      state.tokenClient = window.google.accounts.oauth2.initTokenClient({
        client_id: clientId,
        scope: SCOPES,
        callback: handleTokenResponse
      });
      state.tokenClientId = clientId;
      setGoogleOAuthClientStatus("initialized");
      return true;
    } catch (error) {
      state.tokenClient = null;
      state.tokenClientId = "";
      setGoogleOAuthClientStatus("failed", friendlyError(error));
      return false;
    }
  }

  function requestGoogleAccessToken(prompt, mode) {
    if (!state.tokenClient || state.tokenRequestResolver) {
      return Promise.resolve(false);
    }

    updateConnectionState(mode === "restore" ? "restoring" : "preparing");
    return new Promise((resolve) => {
      state.tokenRequestMode = mode;
      state.tokenRequestResolver = resolve;
      renderConnectionState();
      try {
        state.tokenClient.requestAccessToken({ prompt });
      } catch {
        finishTokenRequest(false);
        updateConnectionState("needsReconnect");
        showPwaGoogleFallbackIfNeeded();
        setMessage(
          els.settingsMessage,
          mode === "restore"
            ? "需要重新連接 Google。Client ID 與本機草稿已保留。"
            : isStandalonePwa()
            ? pwaGoogleFallbackMessage()
            : "Google 連線視窗無法開啟，請稍後再試；Safari / mobile 可能需要手動完成 Google 授權。",
          mode === "restore" ? undefined : "error"
        );
      }
    });
  }

  async function handleTokenResponse(response) {
    const mode = state.tokenRequestMode;
    if (response.error || !response.access_token) {
      finishTokenRequest(false);
      updateConnectionState("needsReconnect");
      setDriveStatus("Drive 資料夾尚未確認");
      if (mode !== "restore") {
        showPwaGoogleFallbackIfNeeded();
      }
      setMessage(
        els.settingsMessage,
        mode !== "restore" && isStandalonePwa()
          ? pwaGoogleFallbackMessage()
          : mode === "restore"
          ? "需要重新連接 Google。Client ID 與本機草稿已保留。"
          : "Google 連線失敗；Safari / mobile 可能需要手動完成 Google 授權。",
        mode === "restore" ? undefined : "error"
      );
      return;
    }

    state.accessToken = response.access_token;
    hidePwaGoogleFallback();
    updateConnectionState("connected");
    setMessage(els.settingsMessage, mode === "restore" ? "已恢復 Google 連線。" : "Google 已連線。", "success");

    try {
      await ensureBaseFolders();
      await loadDate(els.entryDate.value);
      finishTokenRequest(true);
    } catch (error) {
      finishTokenRequest(false);
      setMessage(els.settingsMessage, friendlyError(error), "error");
    }
  }

  function finishTokenRequest(result) {
    const resolver = state.tokenRequestResolver;
    state.tokenRequestMode = "";
    state.tokenRequestResolver = null;
    renderConnectionState();
    if (resolver) {
      resolver(result);
    }
  }

  async function ensureBaseFolders() {
    setDriveStatus("Drive 資料夾檢查中");
    const root = await ensureDriveFolder("root", "Owen Diary", null);
    const data = await ensureDriveFolder("data", "data", root.id);
    const exportsFolder = await ensureDriveFolder("exports", "exports", root.id);
    const settings = await ensureDriveFolder("settings", "settings", root.id);
    state.drive = { root, data, exports: exportsFolder, settings };
    writeDriveFolderCache(state.drive);
    setDriveStatus("Drive 資料夾已就緒");
    return state.drive;
  }

  async function ensureMonthFolder(date) {
    if (!state.drive) {
      await ensureBaseFolders();
    }
    const year = date.slice(0, 4);
    const month = date.slice(0, 7);
    const yearFolder = await ensureFolder(year, state.drive.data.id);
    const monthFolder = await ensureFolder(month, yearFolder.id);
    return monthFolder;
  }

  async function findMonthFolder(date) {
    const data = state.drive && state.drive.data
      ? state.drive.data
      : await findBaseDataFolder();
    if (!data) return null;
    const year = await findFolder(date.slice(0, 4), data.id);
    if (!year) return null;
    return findFolder(date.slice(0, 7), year.id);
  }

  async function findBaseDataFolder() {
    const root = await validateCachedFolder("root", "Owen Diary", null) || await findFolder("Owen Diary", null);
    if (!root) return null;
    cacheDriveFolder("root", root);
    const data = await validateCachedFolder("data", "data", root.id) || await findFolder("data", root.id);
    if (data) {
      cacheDriveFolder("data", data);
    }
    return data || null;
  }

  async function ensureDriveFolder(cacheKey, name, parentId) {
    const cached = await validateCachedFolder(cacheKey, name, parentId);
    if (cached) {
      return cached;
    }

    const folder = await ensureFolder(name, parentId);
    cacheDriveFolder(cacheKey, folder);
    return folder;
  }

  async function validateCachedFolder(cacheKey, name, parentId) {
    const cached = readDriveFolderCache()[cacheKey];
    if (!cached || !cached.id) {
      return null;
    }

    try {
      const folder = await driveFetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(cached.id)}?fields=id,name,mimeType,trashed,parents`
      );
      if (!folder || folder.trashed || folder.mimeType !== FOLDER_MIME || folder.name !== name) {
        return null;
      }
      if (parentId && (!Array.isArray(folder.parents) || !folder.parents.includes(parentId))) {
        return null;
      }
      return folder;
    } catch {
      return null;
    }
  }

  function readDriveFolderCache() {
    try {
      const raw = localStorage.getItem(DRIVE_FOLDERS_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  }

  function writeDriveFolderCache(drive) {
    const cache = {
      root: compactFolder(drive.root),
      data: compactFolder(drive.data),
      exports: compactFolder(drive.exports),
      settings: compactFolder(drive.settings)
    };
    localStorage.setItem(DRIVE_FOLDERS_KEY, JSON.stringify(cache));
  }

  function cacheDriveFolder(cacheKey, folder) {
    const cache = readDriveFolderCache();
    cache[cacheKey] = compactFolder(folder);
    localStorage.setItem(DRIVE_FOLDERS_KEY, JSON.stringify(cache));
  }

  function compactFolder(folder) {
    return {
      id: folder.id,
      name: folder.name
    };
  }

  async function ensureFolder(name, parentId) {
    const existing = await findFolder(name, parentId);
    if (existing) {
      return existing;
    }

    const metadata = {
      name,
      mimeType: FOLDER_MIME
    };
    if (parentId) {
      metadata.parents = [parentId];
    }

    return driveFetch("https://www.googleapis.com/drive/v3/files?fields=id,name,mimeType", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(metadata)
    });
  }

  async function findFolder(name, parentId) {
    const parentClause = parentId ? `'${parentId}' in parents and ` : "";
    const q = `${parentClause}mimeType='${FOLDER_MIME}' and name='${escapeDriveQuery(name)}' and trashed=false`;
    const results = await driveList(q, "files(id,name,mimeType)");
    return results[0] || null;
  }

  async function findDiaryFile(date, createFolders) {
    const folder = createFolders ? await ensureMonthFolder(date) : await findMonthFolder(date);
    if (!folder) {
      return null;
    }
    const name = `${date}.json`;
    const q = `'${folder.id}' in parents and name='${name}' and mimeType='${JSON_MIME}' and trashed=false`;
    const results = await driveList(q, "files(id,name,mimeType,modifiedTime)");
    return results[0] || null;
  }

  async function getDiary(date) {
    const file = await findDiaryFile(date, false);
    if (!file) {
      return { file: null, entry: newEntry(date) };
    }

    const entry = await driveFetch(`https://www.googleapis.com/drive/v3/files/${file.id}?alt=media`);
    return {
      file,
      entry: normalizeDiaryEntry(date, entry)
    };
  }

  function normalizeDiaryEntry(date, entry) {
    return {
      ...newEntry(date),
      ...entry,
      date,
      mood: normalizeMood(entry && entry.mood),
      history: Array.isArray(entry.history) ? entry.history.slice(0, 3) : []
    };
  }

  async function upsertDiaryFile(date, payload, existingFile) {
    const folder = await ensureMonthFolder(date);
    const metadata = {
      name: `${date}.json`,
      mimeType: JSON_MIME
    };
    if (!existingFile) {
      metadata.parents = [folder.id];
    }

    const url = existingFile
      ? `https://www.googleapis.com/upload/drive/v3/files/${existingFile.id}?uploadType=multipart&fields=id,name,mimeType,modifiedTime`
      : "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,modifiedTime";

    return driveFetch(url, {
      method: existingFile ? "PATCH" : "POST",
      body: multipartBody(metadata, JSON.stringify(payload, null, 2)),
      headers: {
        "Content-Type": `multipart/related; boundary=${CACHE_VERSION}`
      }
    });
  }

  function multipartBody(metadata, content) {
    return [
      `--${CACHE_VERSION}`,
      "Content-Type: application/json; charset=UTF-8",
      "",
      JSON.stringify(metadata),
      `--${CACHE_VERSION}`,
      "Content-Type: application/json; charset=UTF-8",
      "",
      content,
      `--${CACHE_VERSION}--`
    ].join("\r\n");
  }

  async function previewImport() {
    const docId = extractDocId(els.docInput.value);
    if (!docId) {
      setMessage(els.importMessage, "請填入 Google Doc 連結或 ID。", "error");
      return;
    }
    if (!state.accessToken) {
      setMessage(els.importMessage, "請先連線 Google。", "error");
      return;
    }

    els.previewImportButton.disabled = true;
    els.writeImportButton.disabled = true;
    clearImportPreview();
    setMessage(els.importMessage, "讀取 Google Doc 中...");

    try {
      const doc = await driveFetch(`https://docs.googleapis.com/v1/documents/${encodeURIComponent(docId)}`);
      const sections = extractDocSections(doc);
      const parsed = window.OwenDiaryParser.parseSections(sections);
      const entries = [];

      for (const entry of parsed.entries) {
        const conflict = await findDiaryFile(entry.date, false);
        entries.push({
          ...entry,
          conflict: Boolean(conflict),
          conflictFileId: conflict ? conflict.id : ""
        });
      }

      state.importPreview = {
        entries,
        unresolved: parsed.unresolved
      };
      renderImportPreview();
      const writableCount = entries.filter((entry) => !entry.conflict).length;
      els.writeImportButton.disabled = writableCount === 0;
      setMessage(els.importMessage, "預覽完成，請確認後再寫入。", "success");
    } catch (error) {
      setMessage(els.importMessage, friendlyError(error), "error");
    } finally {
      els.previewImportButton.disabled = false;
    }
  }

  function extractDocId(input) {
    const clean = String(input || "").trim();
    const match = clean.match(/\/document\/d\/([a-zA-Z0-9_-]+)/);
    return match ? match[1] : clean.match(/^[a-zA-Z0-9_-]+$/) ? clean : "";
  }

  function extractDocSections(doc) {
    const sections = [];
    let current = [];
    const content = doc && doc.body && Array.isArray(doc.body.content) ? doc.body.content : [];

    content.forEach((structuralElement) => {
      const paragraph = structuralElement.paragraph;
      if (!paragraph || !Array.isArray(paragraph.elements)) {
        return;
      }

      let text = "";
      let hasHorizontalRule = false;

      paragraph.elements.forEach((element) => {
        if (element.horizontalRule) {
          hasHorizontalRule = true;
        }
        if (element.textRun && element.textRun.content) {
          text += element.textRun.content;
        }
      });

      if (hasHorizontalRule) {
        if (current.join("").trim()) {
          sections.push(current.join(""));
        }
        current = [];
        return;
      }

      current.push(text);
    });

    if (current.join("").trim()) {
      sections.push(current.join(""));
    }

    return sections;
  }

  function renderImportPreview() {
    const preview = state.importPreview || { entries: [], unresolved: [] };
    const conflicts = preview.entries.filter((entry) => entry.conflict).length;
    const writable = preview.entries.length - conflicts;

    els.importSummary.innerHTML = [
      summaryBox("可寫入", writable),
      summaryBox("衝突", conflicts),
      summaryBox("未解析", preview.unresolved.length),
      summaryBox("總段落", preview.entries.length + preview.unresolved.length)
    ].join("");

    els.previewList.innerHTML = preview.entries.map((entry) => {
      const previewText = escapeHtml(entry.content.slice(0, 64));
      const badge = entry.conflict
        ? '<span class="badge conflict">衝突</span>'
        : '<span class="badge">可寫入</span>';
      return `
        <article class="preview-item ${entry.conflict ? "conflict" : ""}">
          <div class="preview-head">
            <span>${escapeHtml(entry.date)} / ${escapeHtml(entry.sourceDateText)}</span>
            ${badge}
          </div>
          <p>${escapeHtml(entry.fileName)}</p>
          <p>${previewText || "空白內容"}</p>
        </article>
      `;
    }).join("");

    els.unresolvedList.innerHTML = preview.unresolved.map((item) => `
      <article class="unresolved-item">
        <div class="preview-head">
          <span>未解析：${escapeHtml(item.sourceDateText || "空白")}</span>
          <span class="badge conflict">略過</span>
        </div>
        <p>${escapeHtml(item.preview || "")}</p>
      </article>
    `).join("");
  }

  function summaryBox(label, value) {
    return `<div><span>${label}</span><strong>${value}</strong></div>`;
  }

  function clearImportPreview() {
    state.importPreview = null;
    els.importSummary.innerHTML = "";
    els.previewList.innerHTML = "";
    els.unresolvedList.innerHTML = "";
  }

  async function writeImport() {
    if (!state.importPreview) {
      return;
    }

    els.writeImportButton.disabled = true;
    let success = 0;
    let failed = 0;
    let conflicts = 0;

    for (const entry of state.importPreview.entries) {
      try {
        const existing = await findDiaryFile(entry.date, true);
        if (existing) {
          conflicts += 1;
          continue;
        }
        const payload = {
          date: entry.date,
          sourceDateText: entry.sourceDateText,
          title: "",
          content: entry.content,
          mood: DEFAULT_MOOD,
          isImportant: false,
          history: [],
          createdAt: `${entry.date}T00:00:00+08:00`,
          updatedAt: nowIsoWithOffset()
        };
        await upsertDiaryFile(entry.date, payload, null);
        success += 1;
      } catch {
        failed += 1;
      }
    }

    setMessage(
      els.importMessage,
      `寫入完成：成功 ${success}，失敗 ${failed}，衝突 ${conflicts}，未解析 ${state.importPreview.unresolved.length}。`,
      failed ? "error" : "success"
    );
    loadCalendarMonth(els.calendarMonth.value);
  }

  async function exportDiaryRange() {
    const range = validateExportRange(els.exportStartDate.value, els.exportEndDate.value);
    clearExportResult();

    if (range.error) {
      renderExportSummary(0, 0, 0);
      setMessage(els.exportMessage, range.error, "error");
      return;
    }

    if (!state.accessToken) {
      renderExportSummary(0, 0, 0);
      setMessage(els.exportMessage, "Google 尚未連線，請先到設定連接 Google。", "error");
      return;
    }

    els.exportButton.disabled = true;
    renderExportSummary(0, range.totalDays, 0);
    setMessage(els.exportMessage, "正在讀取日記...");

    try {
      const result = await readEntriesForExport(range);
      renderExportSummary(result.entries.length, result.skipped, result.failures.length);

      if (!result.entries.length) {
        const warning = result.failures.length ? `部分日期讀取失敗：${result.failures.join("、")}。` : "";
        setMessage(els.exportMessage, `此日期範圍沒有可匯出的日記。${warning}`, result.failures.length ? "error" : undefined);
        return;
      }

      setMessage(els.exportMessage, "正在建立 Google Doc...");
      const exportTime = nowLocalMinuteText();
      const title = exportDocumentTitle(range.startDate, range.endDate, exportTime);
      const content = buildExportDocumentText(result.entries, range, exportTime);
      const doc = await createExportGoogleDoc(title, content);

      renderExportSummary(result.entries.length, result.skipped, result.failures.length);
      showExportResult(doc);
      const warning = result.failures.length ? `部分日期讀取失敗：${result.failures.join("、")}。` : "";
      setMessage(els.exportMessage, `匯出完成，共 ${result.entries.length} 篇。${warning}`, "success");
    } catch (error) {
      setMessage(els.exportMessage, exportFriendlyError(error), "error");
    } finally {
      els.exportButton.disabled = false;
    }
  }

  function validateExportRange(startDate, endDate) {
    if (!startDate || !endDate) {
      return { error: "起始日期與結束日期都必填。" };
    }
    if (!isValidDateInput(startDate) || !isValidDateInput(endDate)) {
      return { error: "日期格式不正確。" };
    }
    if (endDate < startDate) {
      return { error: "結束日期不得早於起始日期。" };
    }

    const totalDays = daysBetweenInclusive(startDate, endDate);
    if (totalDays > MAX_EXPORT_DAYS) {
      return { error: `日期範圍最多 ${MAX_EXPORT_DAYS} 天。` };
    }

    return { startDate, endDate, totalDays };
  }

  function isValidDateInput(value) {
    return /^\d{4}-\d{2}-\d{2}$/.test(value);
  }

  function daysBetweenInclusive(startDate, endDate) {
    const start = parseLocalDate(startDate);
    const end = parseLocalDate(endDate);
    return Math.floor((end - start) / 86400000) + 1;
  }

  function parseLocalDate(value) {
    const [year, month, day] = value.split("-").map(Number);
    return new Date(year, month - 1, day);
  }

  function nextDateIso(value) {
    const next = parseLocalDate(value);
    next.setDate(next.getDate() + 1);
    return formatLocalDate(next);
  }

  async function readEntriesForExport(range) {
    const entries = [];
    const failures = [];
    let skipped = 0;

    for (let date = range.startDate; date <= range.endDate; date = nextDateIso(date)) {
      try {
        const file = await findDiaryFile(date, false);
        if (!file) {
          skipped += 1;
          continue;
        }

        try {
          const entry = await driveFetch(`https://www.googleapis.com/drive/v3/files/${file.id}?alt=media`);
          entries.push(normalizeDiaryEntry(date, entry));
        } catch {
          failures.push(date);
        }
      } catch {
        failures.push(date);
      }
    }

    entries.sort((a, b) => a.date.localeCompare(b.date));
    return { entries, skipped, failures };
  }

  function buildExportDocumentText(entries, range, exportTime) {
    const lines = [
      "Owen Diary",
      `期間：${range.startDate} ～ ${range.endDate}`,
      `匯出時間：${exportTime.display}`,
      ""
    ];

    entries.forEach((entry, index) => {
      lines.push(exportEntryTitle(entry));
      if (entry.sourceDateText) {
        lines.push(`原始日期：${entry.sourceDateText}`);
      }
      lines.push(`心情：${moodLabel(entry.mood)}`);
      lines.push(`重要：${entry.isImportant ? "是" : "否"}`);
      lines.push("");
      lines.push(entry.content || "");
      if (index < entries.length - 1) {
        lines.push("");
        lines.push("---");
        lines.push("");
      }
    });

    return `${lines.join("\n")}\n`;
  }

  function exportEntryTitle(entry) {
    const title = entry.title ? ` - ${entry.title}` : "";
    const important = entry.isImportant ? " ★" : "";
    return `## ${entry.date}${title}${important}`;
  }

  function nowLocalMinuteText() {
    const date = new Date();
    const stamp = [
      date.getFullYear(),
      String(date.getMonth() + 1).padStart(2, "0"),
      String(date.getDate()).padStart(2, "0"),
      "-",
      String(date.getHours()).padStart(2, "0"),
      String(date.getMinutes()).padStart(2, "0"),
      String(date.getSeconds()).padStart(2, "0")
    ].join("");
    return {
      stamp,
      display: `${formatLocalDate(date).replace(/-/g, "/")} ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`
    };
  }

  function exportDocumentTitle(startDate, endDate, exportTime) {
    return `Owen Diary ${startDate} to ${endDate} ${exportTime.stamp}`;
  }

  async function createExportGoogleDoc(title, content) {
    const drive = await ensureBaseFolders();
    const doc = await createGoogleDocFile(title, drive.exports.id);

    await driveFetch(`https://docs.googleapis.com/v1/documents/${encodeURIComponent(doc.id)}:batchUpdate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        requests: [
          {
            insertText: {
              location: { index: 1 },
              text: content
            }
          }
        ]
      })
    });

    return {
      id: doc.id,
      name: doc.name || title,
      url: doc.webViewLink || `https://docs.google.com/document/d/${doc.id}/edit`
    };
  }

  async function createGoogleDocFile(title, folderId) {
    return driveFetch("https://www.googleapis.com/drive/v3/files?fields=id,name,webViewLink,parents", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: title,
        mimeType: GOOGLE_DOC_MIME,
        parents: [folderId]
      })
    });
  }

  function renderExportSummary(exported, skipped, failed) {
    els.exportSummary.innerHTML = [
      summaryBox("匯出篇數", exported),
      summaryBox("略過日期", skipped),
      summaryBox("讀取失敗", failed)
    ].join("");
  }

  function clearExportResult() {
    els.exportResult.hidden = true;
    els.exportDocName.textContent = "";
    els.exportDocLink.href = "#";
  }

  function showExportResult(doc) {
    els.exportResult.hidden = false;
    els.exportDocName.textContent = doc.name;
    els.exportDocLink.href = doc.url;
  }

  function exportFriendlyError(error) {
    const message = friendlyError(error);
    if (/permission|insufficient|forbidden|403/i.test(message)) {
      return "Drive / Docs 權限不足，請重新連接 Google 並確認授權。";
    }
    return message;
  }

  async function loadCalendarMonth(month) {
    if (!month) {
      return;
    }

    renderCalendar(month, new Map());
    if (!state.accessToken) {
      setMessage(els.calendarMessage, "尚未連線 Google。");
      return;
    }

    setMessage(els.calendarMessage, "讀取月曆中...");
    const statusMap = new Map();

    try {
      const folder = await findMonthFolder(`${month}-01`);
      if (!folder) {
        renderCalendar(month, statusMap);
        setMessage(els.calendarMessage, "這個月份尚未建立資料夾。");
        return;
      }

      const q = `'${folder.id}' in parents and mimeType='${JSON_MIME}' and name contains '.json' and trashed=false`;
      const files = await driveList(q, "files(id,name,mimeType)");
      for (const file of files) {
        const match = file.name.match(/^(\d{4}-\d{2}-\d{2})\.json$/);
        if (!match || !match[1].startsWith(month)) {
          continue;
        }
        try {
          const entry = await driveFetch(`https://www.googleapis.com/drive/v3/files/${file.id}?alt=media`);
          statusMap.set(match[1], { hasEntry: true, isImportant: Boolean(entry.isImportant) });
        } catch {
          statusMap.set(match[1], { hasEntry: true, isImportant: false });
        }
      }
      state.currentMonthStatus = statusMap;
      renderCalendar(month, statusMap);
      setMessage(els.calendarMessage, "月曆已更新。", "success");
    } catch (error) {
      setMessage(els.calendarMessage, friendlyError(error), "error");
    }
  }

  function renderCalendar(month, statusMap) {
    const [year, monthNumber] = month.split("-").map(Number);
    const first = new Date(year, monthNumber - 1, 1);
    const daysInMonth = new Date(year, monthNumber, 0).getDate();
    const blanks = first.getDay();
    const today = todayIso();
    const cells = [];

    for (let i = 0; i < blanks; i += 1) {
      cells.push('<button class="day-cell blank" type="button" tabindex="-1"></button>');
    }

    for (let day = 1; day <= daysInMonth; day += 1) {
      const date = `${month}-${String(day).padStart(2, "0")}`;
      const status = statusMap.get(date);
      const classes = [
        "day-cell",
        date === today ? "today" : "",
        status && status.hasEntry ? "has-entry" : "",
        status && status.isImportant ? "important" : ""
      ].filter(Boolean).join(" ");
      cells.push(`<button class="${classes}" type="button" data-date="${date}" aria-label="${date}">${day}</button>`);
    }

    els.calendarGrid.innerHTML = cells.join("");
    els.calendarGrid.querySelectorAll("[data-date]").forEach((button) => {
      button.addEventListener("click", () => {
        showView("editorView");
        loadDate(button.dataset.date);
      });
    });
  }

  function shiftMonth(delta) {
    const [year, month] = els.calendarMonth.value.split("-").map(Number);
    const next = new Date(year, month - 1 + delta, 1);
    els.calendarMonth.value = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}`;
    loadCalendarMonth(els.calendarMonth.value);
  }

  async function driveList(q, fields) {
    const files = [];
    let pageToken = "";
    do {
      const params = new URLSearchParams({
        q,
        fields: `nextPageToken,${fields}`,
        pageSize: "100"
      });
      if (pageToken) {
        params.set("pageToken", pageToken);
      }
      const result = await driveFetch(`https://www.googleapis.com/drive/v3/files?${params.toString()}`);
      files.push(...(result.files || []));
      pageToken = result.nextPageToken || "";
    } while (pageToken);
    return files;
  }

  async function driveFetch(url, options = {}) {
    if (!state.accessToken) {
      throw new Error("尚未連線 Google。");
    }

    const headers = new Headers(options.headers || {});
    headers.set("Authorization", `Bearer ${state.accessToken}`);

    const response = await fetch(url, {
      ...options,
      headers
    });

    if (!response.ok) {
      const message = await extractErrorMessage(response);
      throw new Error(message);
    }

    if (response.status === 204) {
      return null;
    }

    const contentType = response.headers.get("Content-Type") || "";
    if (contentType.includes("application/json")) {
      return response.json();
    }
    return response.text();
  }

  async function extractErrorMessage(response) {
    try {
      const data = await response.json();
      if (data.error && data.error.message) {
        return data.error.message;
      }
    } catch {
      return `Google API 錯誤：${response.status}`;
    }
    return `Google API 錯誤：${response.status}`;
  }

  function escapeDriveQuery(value) {
    return String(value).replace(/\\/g, "\\\\").replace(/'/g, "\\'");
  }

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  function setMessage(element, message, type) {
    element.textContent = message || "";
    element.classList.toggle("error", type === "error");
    element.classList.toggle("success", type === "success");
  }

  function setDriveStatus(text) {
    els.driveStatus.textContent = text;
  }

  function friendlyError(error) {
    return error && error.message ? error.message : "操作失敗，請稍後再試。";
  }

  function setGoogleIdentityScriptStatus(status, errorMessage = "") {
    state.googleIdentityScriptStatus = status;
    state.googleIdentityScriptError = errorMessage;
    renderGoogleIdentityState();
    renderConnectionState();
  }

  function setGoogleOAuthClientStatus(status, errorMessage = "") {
    state.googleOAuthClientStatus = status;
    state.googleOAuthClientError = errorMessage;
    renderGoogleIdentityState();
  }

  function renderGoogleIdentityState() {
    if (!els.googleIdentityStatus || !els.googleOAuthStatus) {
      return;
    }

    const scriptLabels = {
      notStarted: "尚未開始載入",
      loading: "正在載入 Google 登入程式",
      loaded: "Google 登入程式已載入",
      failed: "Google 登入程式無法載入"
    };
    const oauthLabels = {
      notStarted: "尚未初始化",
      initializing: "正在準備 Google 連線",
      initialized: "Google 連線已準備",
      failed: "Google 連線初始化失敗"
    };

    els.googleIdentityStatus.textContent = scriptLabels[state.googleIdentityScriptStatus] || "尚未開始載入";
    els.googleOAuthStatus.textContent = oauthLabels[state.googleOAuthClientStatus] || "尚未初始化";
  }

  function isStandalonePwa() {
    return Boolean(
      (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches)
        || window.navigator.standalone === true
    );
  }

  function pwaGoogleFallbackMessage() {
    return "目前 iPhone 主畫面 App 可能無法完成 Google 登入。請用 Safari 開啟 Owen Diary 後連線 Google。";
  }

  function googleIdentityFailureMessage() {
    return isStandalonePwa()
      ? pwaGoogleFallbackMessage()
      : "Google 登入程式無法載入，請確認網路後再試一次。Client ID、本機草稿與 Drive 資料夾快取都已保留。";
  }

  function googleOAuthClientFailureMessage() {
    return isStandalonePwa()
      ? pwaGoogleFallbackMessage()
      : "Google 連線初始化失敗，請稍後再試。Client ID 與本機草稿已保留。";
  }

  function showPwaGoogleFallbackIfNeeded() {
    if (!els.pwaGoogleFallback || !isStandalonePwa()) {
      return false;
    }

    els.pwaGoogleFallback.hidden = false;
    updateConnectionState("pwaFallback");
    return true;
  }

  function hidePwaGoogleFallback() {
    if (els.pwaGoogleFallback) {
      els.pwaGoogleFallback.hidden = true;
    }
  }

  function updatePwaStatus() {
    if (isStandalonePwa()) {
      els.pwaStatus.textContent = "主畫面 App 模式";
      return;
    }
    els.pwaStatus.textContent = "serviceWorker" in navigator ? "可用" : "不支援";
  }

  function registerServiceWorker() {
    if (!("serviceWorker" in navigator)) {
      return;
    }
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("service-worker.js").catch(() => {
        els.pwaStatus.textContent = "註冊失敗";
      });
    });
  }
})();
