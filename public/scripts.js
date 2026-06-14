const socket = io();

const messages = document.getElementById('messages');
const chatPanel = document.querySelector('.chat');
const form = document.getElementById('form');
const input = document.getElementById('input');
const nicknameModal = document.getElementById('nicknameModal');
const nicknameForm = document.getElementById('nicknameForm');
const nicknameInput = document.getElementById('nicknameInput');
const typingIndicator = document.getElementById('typing-indicator');
const roomInput = document.getElementById('room-input');
const joinBtn = document.getElementById('join-room-btn');
const leaveBtn = document.getElementById('leave-room-btn');
const currentRoomSpan = document.getElementById('current-room');

let currentRoom = getRoomFromURL() || 'lobby';
let isJoined = false;
let typingTimer;
const TYPING_TIMEOUT = 1000;
const TYPING_DEBOUNCE = 300; // Debounce typing events
let typingDebounceTimer;
let lastTypingState = false;
const typingUsers = new Set();

function getRoomFromURL() {
  const params = new URLSearchParams(window.location.search);
  return params.get('room');
}

function joinRoom(room) {
  currentRoom = room;
  socket.emit('join room', room);
  currentRoomSpan.textContent = `You are in: ${room}`;
  messages.innerHTML = '';
  const url = new URL(window.location);
  url.searchParams.set('room', room);
  window.history.replaceState({}, '', url);
  setJoinedState(true);
}

function leaveRoom() {
  socket.emit('stop typing');
  clearTimeout(typingTimer);
  socket.emit('leave room', currentRoom);
  currentRoom = '';
  currentRoomSpan.textContent = '';
  roomInput.value = '';
  input.value = '';
  messages.innerHTML = '';

  const url = new URL(window.location);
  url.searchParams.delete('room');
  window.history.replaceState({}, '', url);

  setJoinedState(false);
}

function setJoinedState(joined) {
  isJoined = joined;
  document.body.classList.toggle('joined', joined);
  joinBtn.classList.toggle('hidden', joined);
  roomInput.classList.toggle('hidden', joined);
  leaveBtn.classList.toggle('hidden', !joined);
  currentRoomSpan.classList.toggle('hidden', !joined);
  if (!joined) {
    messages.innerHTML = '';
  }
}

const storedNickname = sessionStorage.getItem('nickname');
if (storedNickname && storedNickname.trim()) {
  nicknameInput.value = storedNickname.trim();
}

nicknameInput.focus();

joinBtn.addEventListener('click', () => {
  const room = roomInput.value.trim();
  if (room) {
    joinRoom(room);
    roomInput.value = '';
  }
});

leaveBtn.addEventListener('click', () => {
  leaveRoom();
});

chatPanel.addEventListener('wheel', (event) => {
  if (event.target.closest('#messages')) {
    return;
  }
  event.preventDefault();
  messages.scrollTop += event.deltaY;
}, { passive: false });

nicknameForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const nickname = nicknameInput.value.trim();

  if (!nickname) {
    nicknameInput.focus();
    return;
  }

  sessionStorage.setItem('nickname', nickname);
  socket.emit('set nickname', nickname);
  nicknameModal.classList.add('hidden');
  input.focus();
});

form.addEventListener('submit', (e) => {
  e.preventDefault();
  if (input.value) {
    socket.emit('chat message', input.value);
    input.value = '';
    socket.emit('stop typing');
    clearTimeout(typingTimer);
    lastTypingState = false;
    input.focus();
  }
});

// Debounced typing indicator - reduces server load
input.addEventListener('input', () => {
  clearTimeout(typingDebounceTimer);

  if (input.value.trim()) {
    if (!lastTypingState) {
      socket.emit('typing');
      lastTypingState = true;
    }
  } else {
    if (lastTypingState) {
      socket.emit('stop typing');
      lastTypingState = false;
    }
  }

  clearTimeout(typingTimer);
  typingTimer = setTimeout(() => {
    socket.emit('stop typing');
    lastTypingState = false;
  }, TYPING_TIMEOUT);
});

input.addEventListener('blur', () => {
  socket.emit('stop typing');
  clearTimeout(typingTimer);
  lastTypingState = false;
});

socket.on('user typing', (nick) => {
  typingUsers.add(nick);
  updateTypingIndicator();
});

socket.on('user stop typing', (nick) => {
  typingUsers.delete(nick);
  updateTypingIndicator();
});

function updateTypingIndicator() {
  if (typingUsers.size === 0) {
    typingIndicator.textContent = '';
  } else {
    const users = Array.from(typingUsers).join(', ');
    typingIndicator.textContent = `${users} ${typingUsers.size === 1 ? 'is' : 'are'} typing...`;
  }
}

function isSystemMessage(msg) {
  return (
    msg.includes('joined the room') ||
    msg.includes('left the room')
  );
}

// Batch DOM rendering with DocumentFragment for better performance
function createMessageElement(msg) {
  const li = document.createElement('li');
  li.textContent = msg;
  if (isSystemMessage(msg)) {
    li.classList.add('system');
  }
  return li;
}

socket.on('chat message', (msg) => {
  const li = createMessageElement(msg);
  messages.appendChild(li);
  // Scroll only once per message
  messages.scrollTop = messages.scrollHeight;
});

socket.on('message history', (historyMessages) => {
  // Use DocumentFragment to batch DOM updates
  const fragment = document.createDocumentFragment();

  historyMessages.forEach((msg) => {
    fragment.appendChild(createMessageElement(msg));
  });

  messages.appendChild(fragment);
  // Single scroll operation after all messages added
  messages.scrollTop = messages.scrollHeight;
});