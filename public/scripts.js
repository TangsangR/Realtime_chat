const socket = io();

const NICK_KEY = 'realtime-chat:nickname';
const LEGACY_NICK_KEY = 'nickname';
const RECENT_KEY = 'realtime-chat:recent-rooms';
const THEME_KEY = 'realtime-chat:theme';
const THEMES = ['aurora', 'midnight', 'dusk'];
const MAX_RECENT_ROOMS = 6;
const MAX_NICKNAME_LENGTH = 24;
const MAX_ROOM_LENGTH = 40;
const SCROLL_THRESHOLD = 80;
const TYPING_TIMEOUT = 1000;
const TYPING_DEBOUNCE = 300;

const el = {
  messages: document.getElementById('messages'),
  form: document.getElementById('form'),
  input: document.getElementById('input'),
  typingIndicator: document.getElementById('typing-indicator'),
  jumpBtn: document.getElementById('jump-btn'),
  roomInput: document.getElementById('room-input'),
  joinBtn: document.getElementById('join-room-btn'),
  leaveBtn: document.getElementById('leave-room-btn'),
  changeNameBtn: document.getElementById('change-name-btn'),
  currentRoomSpan: document.getElementById('current-room'),
  recentBlock: document.getElementById('recent-block'),
  suggestions: document.getElementById('room-suggestions'),
  recentList: document.getElementById('recent-rooms-list'),
  chatRoomTitle: document.getElementById('chat-room-title'),
  chatRoomSubtitle: document.getElementById('chat-room-subtitle'),
  statusText: document.getElementById('status-text'),
  timerPill: document.getElementById('timer-pill'),
  roomTimer: document.getElementById('room-timer'),
  sessionTimer: document.getElementById('session-timer'),
  gamesBtn: document.getElementById('games-btn'),
  themeWrap: document.getElementById('theme-wrap'),
  themeBtn: document.getElementById('theme-btn'),
  themeOptions: document.getElementById('theme-options'),
  installBtn: document.getElementById('install-app-btn'),
  installNote: document.getElementById('install-app-note'),
  nicknameModal: document.getElementById('nicknameModal'),
  nicknameForm: document.getElementById('nicknameForm'),
  nicknameInput: document.getElementById('nicknameInput'),
  nicknameTitle: document.getElementById('nicknameTitle'),
  nicknameHelp: document.getElementById('nicknameHelp'),
  saveNameBtn: document.getElementById('save-name-btn'),
  cancelNameBtn: document.getElementById('cancel-name-btn'),
  clearNameBtn: document.getElementById('clear-name-btn'),
};

let currentNickname = '';
let currentRoom = '';
let isJoined = false;
let activeRooms = new Set();
let roomsKnown = false;
let recentRooms = loadRecentRooms();
let pendingAutoJoin = getRoomFromURL();
let isChangingName = false;
let typingTimer;
let typingDebounceTimer;
let noticeTimer;
let lastTypingState = false;
let roomStartedAt = null;
let joinedAt = null;
let timerInterval = null;
const typingUsers = new Set();
let gamesUI = null;

function syncAppHeight() {
  const height = window.visualViewport ? window.visualViewport.height : window.innerHeight;
  document.documentElement.style.setProperty('--app-height', `${Math.round(height)}px`);
}

function handleViewportChange() {
  if (!isJoined) return;
  syncAppHeight();
  // Keep the latest messages visible when the mobile keyboard opens/closes.
  if (isNearBottom()) scrollToBottom(false);
}

function isNearBottom() {
  return el.messages.scrollHeight - el.messages.scrollTop - el.messages.clientHeight < SCROLL_THRESHOLD;
}

function getRoomFromURL() {
  return new URLSearchParams(window.location.search).get('room') || '';
}

function normalizeRoom(value) {
  if (typeof value !== 'string') return '';
  return value.trim().replace(/\s+/g, ' ').slice(0, MAX_ROOM_LENGTH);
}

function normalizeNickname(value) {
  if (typeof value !== 'string') return '';
  return value.trim().replace(/\s+/g, ' ').slice(0, MAX_NICKNAME_LENGTH);
}

function loadStoredNickname() {
  try {
    return normalizeNickname(
      localStorage.getItem(NICK_KEY) ||
      localStorage.getItem(LEGACY_NICK_KEY) ||
      sessionStorage.getItem(LEGACY_NICK_KEY) ||
      ''
    );
  } catch {
    return normalizeNickname(sessionStorage.getItem(LEGACY_NICK_KEY) || '');
  }
}

function persistNickname(nickname) {
  try {
    localStorage.setItem(NICK_KEY, nickname);
    localStorage.removeItem(LEGACY_NICK_KEY);
    sessionStorage.removeItem(LEGACY_NICK_KEY);
  } catch {
    // Storage may be disabled; the name still works for this session.
  }
}

function clearStoredNickname() {
  try {
    localStorage.removeItem(NICK_KEY);
    localStorage.removeItem(LEGACY_NICK_KEY);
    sessionStorage.removeItem(LEGACY_NICK_KEY);
  } catch {
    // Nothing to clear if storage is unavailable.
  }
}

function loadRecentRooms() {
  try {
    const parsed = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
    if (!Array.isArray(parsed)) return [];
    return [...new Set(parsed.map(normalizeRoom).filter(Boolean))].slice(0, MAX_RECENT_ROOMS);
  } catch {
    return [];
  }
}

function persistRecentRooms() {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(recentRooms));
  } catch {
    // Suggestions still work for this session.
  }
}

function setJoinedState(joined) {
  isJoined = joined;
  document.documentElement.classList.toggle('chat-open', joined);
  document.body.classList.toggle('joined', joined);
  syncAppHeight();

  el.joinBtn.classList.toggle('hidden', joined);
  el.roomInput.classList.toggle('hidden', joined);
  el.recentBlock.classList.toggle('hidden', joined);
  el.leaveBtn.classList.toggle('hidden', !joined);
  el.changeNameBtn.classList.toggle('hidden', !joined);
  el.currentRoomSpan.classList.toggle('hidden', !joined);
  el.gamesBtn.classList.toggle('hidden', !joined);
  el.themeWrap.classList.toggle('hidden', !joined);
  el.timerPill.classList.toggle('hidden', !joined);

  clearInterval(timerInterval);
  timerInterval = null;

  if (!joined) {
    typingUsers.clear();
    updateTypingIndicator();
    roomStartedAt = null;
    joinedAt = null;
    el.roomTimer.textContent = '00:00';
    el.sessionTimer.textContent = '';
    el.chatRoomTitle.textContent = 'Chat Room';
    el.chatRoomSubtitle.textContent = 'Say hello or just watch the room move.';
    return;
  }

  joinedAt = Date.now();
  el.sessionTimer.textContent = '00:00';
  timerInterval = setInterval(updateTimers, 1000);
  updateTimers();
}

function addRecentRoom(room) {
  recentRooms = [room, ...recentRooms.filter((item) => item !== room)].slice(0, MAX_RECENT_ROOMS);
  persistRecentRooms();
  renderRoomSuggestions();
}

function renderRoomSuggestions() {
  const visible = roomsKnown
    ? recentRooms.filter((room) => activeRooms.has(room) || room === currentRoom)
    : recentRooms;

  el.recentList.replaceChildren(
    ...visible.map((room) => {
      const option = document.createElement('option');
      option.value = room;
      return option;
    })
  );

  el.suggestions.replaceChildren();

  if (!visible.length) {
    const empty = document.createElement('span');
    empty.className = 'recent-empty';
    empty.textContent = 'No active recent rooms yet';
    el.suggestions.appendChild(empty);
    return;
  }

  visible.forEach((room) => {
    const chip = document.createElement('span');
    chip.className = 'room-chip';

    const join = document.createElement('button');
    join.type = 'button';
    join.className = 'room-chip-join';
    join.textContent = `# ${room}`;
    join.addEventListener('click', () => {
      el.roomInput.value = room;
      joinRoom(room);
    });

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'room-chip-remove';
    remove.textContent = '×';
    remove.setAttribute('aria-label', `Remove ${room} from recent rooms`);
    remove.addEventListener('click', () => {
      recentRooms = recentRooms.filter((item) => item !== room);
      persistRecentRooms();
      renderRoomSuggestions();
    });

    chip.append(join, remove);
    el.suggestions.appendChild(chip);
  });
}

function joinRoom(value) {
  const room = normalizeRoom(value);
  if (!room) return;

  currentRoom = room;
  activeRooms.add(room);
  addRecentRoom(room);

  if (currentNickname) socket.emit('set nickname', currentNickname);
  socket.emit('join room', room);

  el.currentRoomSpan.textContent = `You are in: ${room}`;
  el.chatRoomTitle.textContent = `# ${room}`;
  el.chatRoomSubtitle.textContent = `${currentNickname || 'You'} · live room`;
  el.messages.replaceChildren();
  el.jumpBtn.classList.add('hidden');

  const url = new URL(window.location.href);
  url.searchParams.set('room', room);
  window.history.replaceState({}, '', url);

  setJoinedState(true);
  requestAnimationFrame(() => el.input.focus());
}

function leaveRoom() {
  if (!currentRoom) return;

  gamesUI?.close();
  socket.emit('stop typing');
  clearTimeout(typingTimer);
  clearTimeout(typingDebounceTimer);
  lastTypingState = false;
  socket.emit('leave room', currentRoom);

  currentRoom = '';
  el.currentRoomSpan.textContent = '';
  el.roomInput.value = '';
  el.input.value = '';
  el.messages.replaceChildren();
  el.jumpBtn.classList.add('hidden');

  const url = new URL(window.location.href);
  url.searchParams.delete('room');
  window.history.replaceState({}, '', url);

  setJoinedState(false);
  renderRoomSuggestions();
}

function openNameModal(changing) {
  isChangingName = changing;
  el.nicknameTitle.textContent = changing ? 'Change your nickname' : 'Choose your nickname';
  el.nicknameHelp.textContent = changing
    ? 'Your new name is used from now on. Older messages keep the name they were sent with.'
    : "Pick a name — it's saved on this device so you can pick up where you left off.";
  el.cancelNameBtn.classList.toggle('hidden', !changing);
  el.clearNameBtn.textContent = changing ? 'Forget saved name for next time' : 'Forget my saved name';
  el.nicknameInput.value = currentNickname || loadStoredNickname();
  el.nicknameModal.classList.remove('hidden');

  requestAnimationFrame(() => {
    el.nicknameInput.focus();
    el.nicknameInput.select();
  });
}

function closeNameModal() {
  el.nicknameModal.classList.add('hidden');
  isChangingName = false;
}

function showNotice(text) {
  clearTimeout(noticeTimer);
  el.typingIndicator.textContent = text;
  noticeTimer = setTimeout(updateTypingIndicator, 1800);
}

function formatDuration(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const pad = (value) => String(value).padStart(2, '0');
  return hours ? `${pad(hours)}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`;
}

function updateTimers() {
  const now = Date.now();
  if (roomStartedAt) el.roomTimer.textContent = formatDuration(now - roomStartedAt);
  if (joinedAt) el.sessionTimer.textContent = formatDuration(now - joinedAt);
}

function setTheme(theme) {
  const selected = THEMES.includes(theme) ? theme : 'aurora';
  document.documentElement.dataset.theme = selected;
  const themeColors = { aurora: '#16323c', midnight: '#07161d', dusk: '#2c2438' };
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', themeColors[selected]);
  try {
    localStorage.setItem(THEME_KEY, selected);
  } catch {
    // The theme still applies for this session.
  }
  el.themeOptions.querySelectorAll('button').forEach((button) => {
    const active = button.dataset.theme === selected;
    button.classList.toggle('active', active);
    button.setAttribute('aria-checked', String(active));
  });
  window.dispatchEvent(new Event('resize'));
}

function formatTime(timestamp) {
  return new Date(timestamp || Date.now()).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function isSystemText(text) {
  return text.includes('joined the room') || text.includes('left the room') || text.includes(' is now ');
}

function createMessageElement(data) {
  const li = document.createElement('li');

  // Legacy plain-string messages from an older server.
  if (typeof data === 'string') {
    if (isSystemText(data)) {
      li.className = 'system';
      li.textContent = data;
      return li;
    }
    const separator = data.indexOf(': ');
    const user = separator > -1 ? data.slice(0, separator) : 'Anonymous';
    const text = separator > -1 ? data.slice(separator + 2) : data;
    return createMessageElement({ type: 'chat', user, text, ts: Date.now() });
  }

  if (!data || data.type === 'system') {
    li.className = 'system';
    li.textContent = data?.text || '';
    return li;
  }

  const own = data.user === currentNickname;
  li.className = `message${own ? ' own' : ''}`;

  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  bubble.textContent = data.text || '';

  const meta = document.createElement('span');
  meta.className = 'meta';
  meta.textContent = `${own ? 'You' : data.user || 'Anonymous'} · ${formatTime(data.ts)}`;

  li.append(bubble, meta);
  return li;
}

function scrollToBottom(smooth = false) {
  el.messages.scrollTo({
    top: el.messages.scrollHeight,
    behavior: smooth ? 'smooth' : 'auto',
  });
  el.jumpBtn.classList.add('hidden');
}

function appendMessages(items, forceScroll = false) {
  const nearBottom = isNearBottom();
  const fragment = document.createDocumentFragment();

  items.forEach((item) => fragment.appendChild(createMessageElement(item)));
  el.messages.appendChild(fragment);

  if (forceScroll || nearBottom) {
    scrollToBottom();
  } else {
    el.jumpBtn.classList.remove('hidden');
  }
}

function updateTypingIndicator() {
  if (typingUsers.size === 0) {
    el.typingIndicator.textContent = '';
    return;
  }
  const users = [...typingUsers].join(', ');
  el.typingIndicator.textContent = `${users} ${typingUsers.size === 1 ? 'is' : 'are'} typing...`;
}

// ---- Wire up the UI ----

el.roomInput.value = pendingAutoJoin;
setJoinedState(false);
renderRoomSuggestions();

const storedNickname = loadStoredNickname();
if (storedNickname) {
  currentNickname = storedNickname;
  socket.emit('set nickname', storedNickname);
  el.nicknameModal.classList.add('hidden');
  if (pendingAutoJoin) {
    joinRoom(pendingAutoJoin);
    pendingAutoJoin = '';
  }
} else {
  openNameModal(false);
}

el.joinBtn.addEventListener('click', () => {
  const room = el.roomInput.value;
  if (normalizeRoom(room)) joinRoom(room);
});

el.roomInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    el.joinBtn.click();
  }
});

el.leaveBtn.addEventListener('click', leaveRoom);
el.changeNameBtn.addEventListener('click', () => openNameModal(true));
el.cancelNameBtn.addEventListener('click', closeNameModal);
el.jumpBtn.addEventListener('click', () => scrollToBottom(true));

window.addEventListener('resize', handleViewportChange);
window.addEventListener('orientationchange', handleViewportChange);
window.visualViewport?.addEventListener('resize', handleViewportChange);
window.visualViewport?.addEventListener('scroll', handleViewportChange);
syncAppHeight();

el.input.addEventListener('focus', () => {
  if (!isJoined) return;
  requestAnimationFrame(() => {
    syncAppHeight();
    scrollToBottom(false);
  });
  // Some mobile browsers resize the visual viewport slightly after focus.
  setTimeout(() => {
    syncAppHeight();
    if (isNearBottom()) scrollToBottom(false);
  }, 120);
  setTimeout(() => {
    syncAppHeight();
    if (isNearBottom()) scrollToBottom(false);
  }, 300);
});

setTheme(document.documentElement.dataset.theme || THEMES[0]);

el.themeBtn.addEventListener('click', (event) => {
  event.stopPropagation();
  const showing = el.themeOptions.classList.toggle('hidden') === false;
  el.themeBtn.setAttribute('aria-expanded', String(showing));
});

el.themeOptions.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-theme]');
  if (!button) return;
  setTheme(button.dataset.theme);
  el.themeOptions.classList.add('hidden');
  el.themeBtn.setAttribute('aria-expanded', 'false');
});

document.addEventListener('click', (event) => {
  if (el.themeOptions.classList.contains('hidden')) return;
  if (!el.themeWrap.contains(event.target)) {
    el.themeOptions.classList.add('hidden');
    el.themeBtn.setAttribute('aria-expanded', 'false');
  }
});

el.timerPill.addEventListener('click', () => {
  showNotice(`Room ${el.roomTimer.textContent} · you ${el.sessionTimer.textContent || '00:00'}`);
});

el.nicknameForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const nickname = normalizeNickname(el.nicknameInput.value);
  if (!nickname) {
    el.nicknameInput.focus();
    return;
  }

  currentNickname = nickname;
  persistNickname(nickname);
  socket.emit('set nickname', nickname);
  closeNameModal();

  if (isJoined) {
    el.chatRoomSubtitle.textContent = `${nickname} · live room`;
  }

  if (pendingAutoJoin && !isJoined) {
    const room = pendingAutoJoin;
    pendingAutoJoin = '';
    joinRoom(room);
  }
});

el.clearNameBtn.addEventListener('click', () => {
  clearStoredNickname();
  el.nicknameInput.value = '';
  if (isChangingName) {
    showNotice('Saved name cleared. Type a new one or cancel to decide later.');
  }
  el.nicknameInput.focus();
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !el.nicknameModal.classList.contains('hidden')) {
    if (isChangingName) closeNameModal();
  }
});

el.form.addEventListener('submit', (event) => {
  event.preventDefault();
  const text = el.input.value.trim();
  if (!text) return;

  socket.emit('chat message', text);
  el.input.value = '';
  socket.emit('stop typing');
  clearTimeout(typingTimer);
  lastTypingState = false;
  el.input.focus();
});

el.input.addEventListener('input', () => {
  clearTimeout(typingDebounceTimer);

  typingDebounceTimer = setTimeout(() => {
    if (el.input.value.trim()) {
      if (!lastTypingState) {
        socket.emit('typing');
        lastTypingState = true;
      }
    } else if (lastTypingState) {
      socket.emit('stop typing');
      lastTypingState = false;
    }
  }, TYPING_DEBOUNCE);

  clearTimeout(typingTimer);
  typingTimer = setTimeout(() => {
    if (lastTypingState) {
      socket.emit('stop typing');
      lastTypingState = false;
    }
  }, TYPING_TIMEOUT + TYPING_DEBOUNCE);
});

el.input.addEventListener('blur', () => {
  socket.emit('stop typing');
  clearTimeout(typingTimer);
  lastTypingState = false;
});

el.messages.addEventListener('scroll', () => {
  const distance = el.messages.scrollHeight - el.messages.scrollTop - el.messages.clientHeight;
  el.jumpBtn.classList.toggle('hidden', distance < SCROLL_THRESHOLD);
}, { passive: true });

// ---- PWA install ----

let deferredInstallPrompt = null;

function isStandaloneApp() {
  return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
}

function isIosDevice() {
  return /iphone|ipad|ipod/i.test(window.navigator.userAgent);
}

function showIosInstallNote() {
  if (!el.installNote || isStandaloneApp() || !isIosDevice()) return;
  el.installNote.textContent = 'On iPhone/iPad: open this site in Safari, tap Share, then “Add to Home Screen”.';
  el.installNote.classList.remove('hidden');
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      // App still works normally without offline/install support.
    });
    showIosInstallNote();
  });
} else {
  showIosInstallNote();
}

window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  deferredInstallPrompt = event;
  if (isStandaloneApp()) return;
  el.installBtn?.classList.remove('hidden');
  el.installNote?.classList.add('hidden');
});

el.installBtn?.addEventListener('click', async () => {
  if (!deferredInstallPrompt) {
    showIosInstallNote();
    return;
  }
  el.installBtn.disabled = true;
  try {
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
  } catch {
    // Ignore prompt errors; the site remains usable as a normal web page.
  } finally {
    deferredInstallPrompt = null;
    el.installBtn.classList.add('hidden');
    el.installBtn.disabled = false;
  }
});

window.addEventListener('appinstalled', () => {
  deferredInstallPrompt = null;
  el.installBtn?.classList.add('hidden');
  el.installNote?.classList.add('hidden');
});

// ---- Socket events ----

socket.on('connect', () => {
  el.statusText.textContent = 'Connected';
  if (currentNickname) socket.emit('set nickname', currentNickname);
});

socket.on('disconnect', () => {
  el.statusText.textContent = 'Reconnecting…';
});

socket.on('user typing', (nickname) => {
  typingUsers.add(nickname);
  updateTypingIndicator();
});

socket.on('user stop typing', (nickname) => {
  typingUsers.delete(nickname);
  updateTypingIndicator();
});

socket.on('chat message', (message) => {
  appendMessages([message]);
});

socket.on('message history', (history) => {
  el.messages.replaceChildren();
  appendMessages(Array.isArray(history) ? history : [], true);
});

socket.on('room list', (list) => {
  activeRooms = new Set(Array.isArray(list) ? list.filter(Boolean) : []);
  roomsKnown = true;

  const before = recentRooms.length;
  recentRooms = recentRooms.filter((room) => activeRooms.has(room) || room === currentRoom);
  if (recentRooms.length !== before) persistRecentRooms();

  renderRoomSuggestions();
});

socket.on('room info', (info) => {
  roomStartedAt = info?.createdAt || Date.now();
  updateTimers();
});

socket.on('rate limited', () => {
  showNotice('Slow down a little — too many messages at once.');
});

gamesUI = initGames({ socket, getNickname: () => currentNickname, getRoom: () => currentRoom });
