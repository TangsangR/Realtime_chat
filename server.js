const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  pingInterval: 25000,
  pingTimeout: 20000,
});

const rooms = Object.create(null);

const MAX_MESSAGES_PER_ROOM = 100;
const HISTORY_LIMIT = 50;
const ROOM_CLEANUP_INTERVAL = 60000;
const MESSAGE_RATE_LIMIT = 20;
const RATE_WINDOW_MS = 10000;
const MAX_MESSAGE_LENGTH = 2000;
const MAX_NICKNAME_LENGTH = 24;
const MAX_ROOM_LENGTH = 40;

const SNAKE_TICK_MS = 110;
const SNAKE_FOOD_MS = 1300;
const MAX_SNAKE_FOOD = 6;
const SNAKE_COLORS = ['#1db8a6', '#f2994a', '#9b6dff', '#eb5757', '#2f80ed', '#27ae60'];
const BOAT_COLORS = ['#f2994a', '#9b6dff', '#4fd1c5', '#eb5757', '#f2c94c', '#56ccf2'];
const TICTACTOE_LINES = [
  [0, 1, 2], [3, 4, 5], [6, 7, 8],
  [0, 3, 6], [1, 4, 7], [2, 5, 8],
  [0, 4, 8], [2, 4, 6],
];

app.use(express.static('public'));
app.use('/img', express.static('img'));

function normalizeRoom(value) {
  if (typeof value !== 'string') return '';
  return value.trim().replace(/\s+/g, ' ').slice(0, MAX_ROOM_LENGTH);
}

function normalizeNickname(value) {
  if (typeof value !== 'string') return '';
  return value.trim().replace(/\s+/g, ' ').slice(0, MAX_NICKNAME_LENGTH);
}

function systemMessage(text) {
  return { type: 'system', text, ts: Date.now() };
}

function chatMessage(user, text) {
  return { type: 'chat', user, text, ts: Date.now() };
}

function createGamesState() {
  return {
    snake: { status: 'idle', size: 16, players: {}, food: [], winner: null, finishOrder: [], interval: null, foodTimer: null },
    tictactoe: { seats: {}, board: Array(9).fill(''), turn: 'X', started: false, winner: null, winningLine: null, starter: null },
    boat: { status: 'idle', boats: [], winner: null, finishOrder: [], countdown: 0, interval: null, timeouts: [] },
    leaderboard: {},
  };
}

function broadcastLeaderboard(room) {
  const board = rooms[room]?.games.leaderboard;
  if (!board) return;
  const list = Object.entries(board)
    .map(([name, points]) => ({ name, points }))
    .sort((a, b) => b.points - a.points || a.name.localeCompare(b.name));
  io.to(room).emit('arcade:leaderboard', list);
}

function awardPoints(room, name, points) {
  if (!name || !points) return;
  const board = initializeRoom(room).games.leaderboard;
  board[name] = (board[name] || 0) + points;
  broadcastLeaderboard(room);
}

function initializeRoom(room) {
  if (!rooms[room]) {
    rooms[room] = { messages: [], createdAt: Date.now(), games: createGamesState() };
  }
  return rooms[room];
}

function pushSystemMessage(room, text) {
  const roomObj = initializeRoom(room);
  roomObj.messages.push(systemMessage(text));
  if (roomObj.messages.length > MAX_MESSAGES_PER_ROOM) {
    roomObj.messages.shift();
  }
  return roomObj;
}

// Store and immediately show game announcements in the room chat.
function announce(room, text) {
  const message = systemMessage(text);
  const roomObj = initializeRoom(room);
  roomObj.messages.push(message);
  if (roomObj.messages.length > MAX_MESSAGES_PER_ROOM) {
    roomObj.messages.shift();
  }
  io.to(room).emit('chat message', message);
}

function getActiveRooms() {
  return Object.keys(rooms).filter((room) => (io.sockets.adapter.rooms.get(room)?.size || 0) > 0);
}

function broadcastRoomList() {
  io.emit('room list', getActiveRooms());
}

function roomSocketIds(room) {
  const ids = io.sockets.adapter.rooms.get(room) || new Set();
  return [...ids].filter((id) => io.sockets.sockets.has(id));
}

// ---------------- Arcade presence ----------------

const ARCADE_GAMES = ['snake', 'tictactoe', 'boat'];

function arcadePresence(room) {
  const game = rooms[room]?.games;
  const groups = { snake: new Set(), tictactoe: new Set(), boat: new Set(), browsing: new Set() };
  const everyone = new Set();

  if (game) {
    Object.values(game.snake.players).forEach((player) => {
      if (game.snake.status !== 'over' && player.alive && io.sockets.sockets.has(player.id)) {
        groups.snake.add(player.id);
      }
    });
    Object.values(game.tictactoe.seats).forEach((seat) => {
      if (io.sockets.sockets.has(seat.id)) groups.tictactoe.add(seat.id);
    });
  }

  roomSocketIds(room).forEach((id) => {
    const socket = io.sockets.sockets.get(id);
    if (!socket?.arcadeOpen) return;
    if (ARCADE_GAMES.includes(socket.arcadeGame)) groups[socket.arcadeGame].add(id);
    else groups.browsing.add(id);
  });

  const personFor = (id) => ({
    id,
    name: io.sockets.sockets.get(id)?.nickname || 'Anonymous',
  });

  const gamesWithPeople = {};
  ARCADE_GAMES.forEach((name) => {
    gamesWithPeople[name] = [...groups[name]].map(personFor);
    gamesWithPeople[name].forEach((person) => everyone.add(person.id));
  });

  const browsing = [...groups.browsing].map(personFor);
  browsing.forEach((person) => everyone.add(person.id));

  return { games: gamesWithPeople, browsing, total: everyone.size };
}

function broadcastArcade(room) {
  if (!room) return;
  io.to(room).emit('arcade:presence', arcadePresence(room));
  broadcastLeaderboard(room);
}

function clearArcadePresence(socket) {
  socket.arcadeOpen = false;
  socket.arcadeGame = null;
}

// ---------------- Snake ----------------

function gridSizeFor(playerCount) {
  return Math.min(30, Math.max(14, 14 + (playerCount - 1) * 4));
}

function directionVector(dir) {
  return { right: [1, 0], left: [-1, 0], down: [0, 1], up: [0, -1] }[dir] || [1, 0];
}

function oppositeDir(dir) {
  return { right: 'left', left: 'right', down: 'up', up: 'down' }[dir] || 'right';
}

function cellKey(cell) {
  return `${cell.x},${cell.y}`;
}

function occupiedCells(snake, includeFood = false) {
  const set = new Set();
  Object.values(snake.players).forEach((player) => {
    if (player.alive) player.body.forEach((cell) => set.add(cellKey(cell)));
  });
  if (includeFood) snake.food.forEach((cell) => set.add(cellKey(cell)));
  return set;
}

function findFreeCell(snake, preferred, occupied) {
  const size = snake.size;
  const candidates = [];
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const cell = { x, y };
      if (!occupied.has(cellKey(cell))) {
        const distance = Math.abs(x - preferred.x) + Math.abs(y - preferred.y);
        candidates.push({ cell, distance });
      }
    }
  }
  candidates.sort((a, b) => a.distance - b.distance);
  return candidates[0]?.cell || { x: 1, y: 1 };
}

function makeSpawn(snake, index) {
  const size = snake.size;
  const spots = [
    { x: 2, y: 2 }, { x: size - 3, y: 2 },
    { x: 2, y: size - 3 }, { x: size - 3, y: size - 3 },
    { x: Math.floor(size / 2), y: 2 }, { x: Math.floor(size / 2), y: size - 3 },
  ];
  const dirs = ['right', 'down', 'left', 'up'];
  const dir = dirs[index % dirs.length];
  const [dx, dy] = directionVector(oppositeDir(dir));
  const occupied = occupiedCells(snake);
  const head = findFreeCell(snake, spots[index % spots.length], occupied);
  const body = [head, { x: head.x + dx, y: head.y + dy }, { x: head.x + dx * 2, y: head.y + dy * 2 }];
  return { body, dir };
}

function spawnSnakeFood(snake) {
  if (snake.food.length >= MAX_SNAKE_FOOD) return;
  const occupied = occupiedCells(snake, true);
  for (let attempt = 0; attempt < 80; attempt += 1) {
    const cell = {
      x: Math.floor(Math.random() * snake.size),
      y: Math.floor(Math.random() * snake.size),
    };
    if (!occupied.has(cellKey(cell))) {
      const upper = Math.random() < 0.3;
      const letter = String.fromCharCode(65 + Math.floor(Math.random() * 26));
      snake.food.push({ ...cell, letter: upper ? letter : letter.toLowerCase(), upper });
      return;
    }
  }
}

function snakeState(snake) {
  return {
    status: snake.status,
    size: snake.size,
    winner: snake.winner,
    players: Object.values(snake.players).map((player) => ({
      id: player.id,
      name: player.name,
      color: player.color,
      body: player.body,
      dir: player.dir,
      alive: player.alive,
      shield: player.shield,
      score: player.score,
    })),
    food: snake.food,
  };
}

function stopSnakeTimers(snake) {
  if (snake.interval) clearInterval(snake.interval);
  if (snake.foodTimer) clearInterval(snake.foodTimer);
  snake.interval = null;
  snake.foodTimer = null;
}

function broadcastSnake(room) {
  const snake = rooms[room]?.games.snake;
  if (snake) io.to(room).emit('game:snake:state', snakeState(snake));
}

function endSnakeRound(room) {
  const snake = rooms[room]?.games.snake;
  if (!snake || snake.status !== 'running') return;
  stopSnakeTimers(snake);
  snake.status = 'over';
  const alive = Object.values(snake.players).filter((player) => player.alive);
  snake.winner = alive.length === 1 ? alive[0].name : null;

  // Winner first, then players in reverse elimination order.
  const ranking = [
    ...alive.map((player) => player.name),
    ...[...snake.finishOrder].reverse(),
  ];
  ranking.forEach((name, index) => {
    awardPoints(room, name, Math.round(100 * Math.pow(0.9, index)));
  });

  announce(
    room,
    snake.winner ? `🏆 ${snake.winner} wins Snake!` : '🐍 Snake round ended in a draw.'
  );
  broadcastSnake(room);
}

function startSnakeRound(room) {
  const snake = initializeRoom(room).games.snake;
  const players = Object.values(snake.players);
  if (!players.length) return;

  stopSnakeTimers(snake);
  snake.size = gridSizeFor(players.length);
  snake.food = [];
  snake.winner = null;
  snake.finishOrder = [];

  players.forEach((player, index) => {
    const spawn = makeSpawn(snake, index);
    player.body = spawn.body;
    player.dir = spawn.dir;
    player.pendingDir = null;
    player.alive = true;
    player.shield = 0;
    player.score = 0;
    player.invulnUntil = Date.now() + 800;
  });

  for (let i = 0; i < 4; i += 1) spawnSnakeFood(snake);
  snake.status = 'running';
  snake.interval = setInterval(() => tickSnake(room), SNAKE_TICK_MS);
  snake.foodTimer = setInterval(() => {
    spawnSnakeFood(snake);
    broadcastSnake(room);
  }, SNAKE_FOOD_MS);

  announce(room, `🐍 Snake started on a ${snake.size}×${snake.size} grid.`);
  broadcastSnake(room);
}

function tickSnake(room) {
  const snake = rooms[room]?.games.snake;
  if (!snake || snake.status !== 'running') return;

  const alive = Object.values(snake.players).filter((player) => player.alive);
  if (!alive.length) {
    stopSnakeTimers(snake);
    snake.status = 'idle';
    broadcastSnake(room);
    return;
  }

  const now = Date.now();
  const occupied = new Set();
  alive.forEach((player) => {
    player.body.forEach((cell, index) => {
      if (index < player.body.length - 1) occupied.add(cellKey(cell));
    });
  });

  const moves = new Map();
  const headCounts = new Map();
  alive.forEach((player) => {
    let dir = player.pendingDir || player.dir;
    if (dir === oppositeDir(player.dir)) dir = player.dir;
    player.dir = dir;
    player.pendingDir = null;

    const [dx, dy] = directionVector(dir);
    const head = { x: player.body[0].x + dx, y: player.body[0].y + dy };
    const key = cellKey(head);
    headCounts.set(key, (headCounts.get(key) || 0) + 1);
    moves.set(player.id, { player, head, key, dir, skipped: false });
  });

  const deaths = new Set();
  moves.forEach((move) => {
    const outside = move.head.x < 0 || move.head.y < 0 || move.head.x >= snake.size || move.head.y >= snake.size;
    const bodyHit = occupied.has(move.key);
    const headCollision = headCounts.get(move.key) > 1;
    if (!outside && !bodyHit && !headCollision) return;

    if (now < move.player.invulnUntil) {
      move.skipped = true;
      return;
    }
    if (move.player.shield > 0) {
      move.player.shield -= 1;
      move.player.invulnUntil = now + 1500;
      move.skipped = true;
      return;
    }
    deaths.add(move.player.id);
  });

  moves.forEach((move) => {
    if (deaths.has(move.player.id) || move.skipped) return;
    const foodIndex = snake.food.findIndex((item) => item.x === move.head.x && item.y === move.head.y);
    if (foodIndex > -1) {
      const [food] = snake.food.splice(foodIndex, 1);
      move.player.body = [move.head, ...move.player.body];
      move.player.score += 1;
      if (food.upper) move.player.shield += 1;
    } else {
      move.player.body = [move.head, ...move.player.body.slice(0, -1)];
    }
  });

  deaths.forEach((id) => {
    const player = snake.players[id];
    if (!player) return;
    player.alive = false;
    snake.finishOrder.push(player.name);
  });

  const remaining = Object.values(snake.players).filter((player) => player.alive).length;
  if (remaining <= 1) {
    endSnakeRound(room);
    return;
  }
  broadcastSnake(room);
}

// ---------------- Tic-Tac-Toe ----------------

function tictactoeState(game) {
  return {
    seats: game.seats,
    board: game.board,
    turn: game.turn,
    started: game.started,
    winner: game.winner,
    winningLine: game.winningLine,
    starter: game.starter,
  };
}

function broadcastTictactoe(room) {
  const game = rooms[room]?.games.tictactoe;
  if (game) io.to(room).emit('game:tictactoe:state', tictactoeState(game));
}

function resetTictactoe(game) {
  game.board = Array(9).fill('');
  game.turn = 'X';
  game.started = false;
  game.winner = null;
  game.winningLine = null;
  game.starter = null;
}

function winningLineFor(board) {
  for (const line of TICTACTOE_LINES) {
    const [a, b, c] = line;
    if (board[a] && board[a] === board[b] && board[a] === board[c]) return line;
  }
  return null;
}

// ---------------- Boat race ----------------

function boatState(game) {
  return {
    status: game.status,
    boats: game.boats,
    winner: game.winner,
    finishOrder: game.finishOrder,
    countdown: game.countdown,
  };
}

function stopBoatTimers(game) {
  game.timeouts.forEach(clearTimeout);
  game.timeouts = [];
  if (game.interval) clearInterval(game.interval);
  game.interval = null;
}

function broadcastBoat(room) {
  const game = rooms[room]?.games.boat;
  if (game) io.to(room).emit('game:boat:state', boatState(game));
}

function makeRaceBoats(room) {
  const names = [...new Set(
    roomSocketIds(room)
      .map((id) => io.sockets.sockets.get(id)?.nickname)
      .filter(Boolean)
  )];
  const filler = ['Pixel', 'Nori', 'Bolt', 'Comet'];
  // Keep filler boats only while the room is quiet; once 2+ real players are
  // present, race only the actual room members.
  const allNames = names.length >= 2 ? names : [...names, ...filler];
  return allNames.slice(0, 6).map((name, index) => ({
    id: `boat-${index}`,
    name,
    progress: 0,
    finished: false,
    color: BOAT_COLORS[index % BOAT_COLORS.length],
    lane: index,
  }));
}

function startBoatRace(room) {
  const game = initializeRoom(room).games.boat;
  stopBoatTimers(game);
  game.boats = makeRaceBoats(room);
  game.winner = null;
  game.finishOrder = [];
  game.countdown = 3;
  game.status = 'countdown';

  let count = 3;
  const advance = () => {
    if (!rooms[room]) return;
    game.countdown = count;
    broadcastBoat(room);
    count -= 1;
    if (count > 0) {
      game.timeouts.push(setTimeout(advance, 700));
      return;
    }
    game.countdown = 0;
    game.status = 'racing';
    broadcastBoat(room);
    game.interval = setInterval(() => tickBoatRace(room), 120);
  };
  advance();
}

function tickBoatRace(room) {
  const game = rooms[room]?.games.boat;
  if (!game || game.status !== 'racing') return;

  const podium = Math.min(3, game.boats.length);
  for (const boat of game.boats) {
    if (boat.finished || boat.progress >= 100) continue;
    if (Math.random() < 0.04) continue; // brief stall keeps it suspenseful
    const surge = Math.random() < 0.08 ? 2 : 1;
    boat.progress = Math.min(100, boat.progress + (0.3 + Math.random() * 0.9) * surge);
    if (boat.progress >= 100) {
      boat.finished = true;
      game.finishOrder.push(boat.name);
      if (!game.winner) game.winner = boat.name;
    }
  }

  if (game.finishOrder.length >= podium) {
    game.status = 'finished';
    stopBoatTimers(game);
    const points = [300, 100, 50];
    game.finishOrder.slice(0, 3).forEach((name, index) => awardPoints(room, name, points[index]));
    const results = game.finishOrder.slice(0, 3)
      .map((name, index) => `${index + 1}. ${name}`)
      .join(' · ');
    announce(room, `🏁 Boat race results: ${results} (+300 / +100 / +50)`);
  }

  broadcastBoat(room);
}

// ---------------- Shared helpers ----------------

function emitGameStates(socket, room) {
  if (!room || !rooms[room]) return;
  const games = rooms[room].games;
  socket.emit('game:snake:state', snakeState(games.snake));
  socket.emit('game:tictactoe:state', tictactoeState(games.tictactoe));
  socket.emit('game:boat:state', boatState(games.boat));
}

function removePlayerFromGames(socket, room) {
  if (!room || !rooms[room]) return;
  const games = rooms[room].games;
  const id = socket.id;

  if (games.snake.players[id]) {
    delete games.snake.players[id];
    if (games.snake.status === 'running') {
      const alive = Object.values(games.snake.players).filter((player) => player.alive).length;
      if (alive <= 1) endSnakeRound(room);
    }
    broadcastSnake(room);
  }

  for (const mark of ['X', 'O']) {
    if (games.tictactoe.seats[mark]?.id === id) {
      delete games.tictactoe.seats[mark];
      resetTictactoe(games.tictactoe);
      broadcastTictactoe(room);
    }
  }
}

function destroyRoomGames(roomObj) {
  stopSnakeTimers(roomObj.games.snake);
  stopBoatTimers(roomObj.games.boat);
}

setInterval(() => {
  let removed = false;
  for (const room of Object.keys(rooms)) {
    if (!io.sockets.adapter.rooms.get(room)?.size) {
      destroyRoomGames(rooms[room]);
      delete rooms[room];
      removed = true;
    }
  }
  if (removed) broadcastRoomList();
}, ROOM_CLEANUP_INTERVAL);

io.on('connection', (socket) => {
  socket.messageCount = 0;
  socket.lastMessageTime = Date.now();
  socket.arcadeOpen = false;
  socket.arcadeGame = null;

  broadcastRoomList();

  socket.on('set nickname', (value) => {
    const nickname = normalizeNickname(value);
    if (!nickname || socket.nickname === nickname) return;

    const previous = socket.nickname;
    socket.nickname = nickname;

    if (previous && socket.currentRoom) {
      const message = systemMessage(`${previous} is now ${nickname}`);
      pushSystemMessage(socket.currentRoom, message.text);
      io.to(socket.currentRoom).emit('chat message', message);

      const games = rooms[socket.currentRoom]?.games;
      if (games?.snake.players[socket.id]) games.snake.players[socket.id].name = nickname;
      for (const mark of ['X', 'O']) {
        if (games?.tictactoe.seats[mark]?.id === socket.id) games.tictactoe.seats[mark].name = nickname;
      }
      broadcastSnake(socket.currentRoom);
      broadcastTictactoe(socket.currentRoom);
      broadcastArcade(socket.currentRoom);
    }
  });

  socket.on('join room', (value) => {
    const room = normalizeRoom(value);
    if (!room) return;

    const nickname = socket.nickname || 'Anonymous';
    const switched = socket.currentRoom !== room;

    if (switched) {
      if (socket.currentRoom) {
        const oldRoom = socket.currentRoom;
        socket.leave(oldRoom);
        removePlayerFromGames(socket, oldRoom);
        const leaveMsg = systemMessage(`${nickname} left the room`);
        pushSystemMessage(oldRoom, leaveMsg.text);
        io.to(oldRoom).emit('chat message', leaveMsg);
      }
      socket.join(room);
      socket.currentRoom = room;
      clearArcadePresence(socket);
      const joinMsg = systemMessage(`${nickname} joined the room`);
      pushSystemMessage(room, joinMsg.text);
      io.to(room).emit('chat message', joinMsg);
    }

    const roomObj = initializeRoom(room);
    const historyStart = Math.max(0, roomObj.messages.length - HISTORY_LIMIT);
    socket.emit('message history', roomObj.messages.slice(historyStart));
    socket.emit('room info', { room, createdAt: roomObj.createdAt });
    emitGameStates(socket, room);
    broadcastArcade(room);
    broadcastRoomList();
  });

  socket.on('leave room', (value) => {
    const activeRoom = normalizeRoom(value) || socket.currentRoom;
    if (!activeRoom) return;

    const nickname = socket.nickname || 'Anonymous';
    socket.to(activeRoom).emit('user stop typing', nickname);
    socket.leave(activeRoom);
    removePlayerFromGames(socket, activeRoom);
    const leaveMsg = systemMessage(`${nickname} left the room`);
    pushSystemMessage(activeRoom, leaveMsg.text);
    io.to(activeRoom).emit('chat message', leaveMsg);

    clearArcadePresence(socket);
    if (socket.currentRoom === activeRoom) socket.currentRoom = null;
    broadcastArcade(activeRoom);
    broadcastRoomList();
  });

  socket.on('chat message', (value) => {
    const room = socket.currentRoom;
    if (!room || typeof value !== 'string') return;

    const text = value.trim().slice(0, MAX_MESSAGE_LENGTH);
    if (!text) return;

    const now = Date.now();
    if (now - socket.lastMessageTime < RATE_WINDOW_MS) {
      socket.messageCount += 1;
      if (socket.messageCount > MESSAGE_RATE_LIMIT) {
        socket.emit('rate limited', RATE_WINDOW_MS);
        return;
      }
    } else {
      socket.messageCount = 1;
      socket.lastMessageTime = now;
    }

    const message = chatMessage(socket.nickname || 'Anonymous', text);
    const roomObj = initializeRoom(room);
    roomObj.messages.push(message);
    if (roomObj.messages.length > MAX_MESSAGES_PER_ROOM) roomObj.messages.shift();
    io.to(room).emit('chat message', message);
  });

  socket.on('typing', () => {
    if (socket.currentRoom) socket.to(socket.currentRoom).emit('user typing', socket.nickname || 'Anonymous');
  });

  socket.on('stop typing', () => {
    if (socket.currentRoom) socket.to(socket.currentRoom).emit('user stop typing', socket.nickname || 'Anonymous');
  });

  // ---- Arcade presence ----

  socket.on('arcade:enter', () => {
    if (!socket.currentRoom) return;
    socket.arcadeOpen = true;
    socket.arcadeGame = null;
    broadcastArcade(socket.currentRoom);
  });

  socket.on('arcade:view', (game) => {
    if (!socket.currentRoom || !socket.arcadeOpen) return;
    socket.arcadeGame = ARCADE_GAMES.includes(game) ? game : null;
    broadcastArcade(socket.currentRoom);
  });

  socket.on('arcade:leave', () => {
    const room = socket.currentRoom;
    if (!room) return;
    clearArcadePresence(socket);
    broadcastArcade(room);
  });

  // ---- Game events ----

  socket.on('game:sync', () => {
    emitGameStates(socket, socket.currentRoom);
    if (socket.currentRoom) {
      socket.emit('arcade:presence', arcadePresence(socket.currentRoom));
      broadcastLeaderboard(socket.currentRoom);
    }
  });

  socket.on('game:snake:join', () => {
    const room = socket.currentRoom;
    if (!room) return;
    const snake = initializeRoom(room).games.snake;
    if (snake.players[socket.id]?.alive) {
      broadcastSnake(room);
      return;
    }

    const index = Object.keys(snake.players).length;
    if (snake.status !== 'running') {
      snake.size = gridSizeFor(Object.values(snake.players).filter((p) => p.alive).length + 1);
    }
    const spawn = makeSpawn(snake, index);
    snake.players[socket.id] = {
      id: socket.id,
      name: socket.nickname || 'Anonymous',
      color: SNAKE_COLORS[index % SNAKE_COLORS.length],
      body: spawn.body,
      dir: spawn.dir,
      pendingDir: null,
      alive: true,
      shield: 0,
      score: 0,
      invulnUntil: 0,
    };
    if (snake.status === 'idle' || snake.status === 'over') snake.status = 'waiting';
    broadcastSnake(room);
    broadcastArcade(room);
  });

  socket.on('game:snake:leave', () => {
    const room = socket.currentRoom;
    if (!room) return;
    removePlayerFromGames(socket, room);
    broadcastArcade(room);
  });

  socket.on('game:snake:dir', (dir) => {
    const room = socket.currentRoom;
    if (!room || !['up', 'down', 'left', 'right'].includes(dir)) return;
    const player = rooms[room]?.games.snake.players[socket.id];
    if (!player?.alive || dir === oppositeDir(player.dir)) return;
    player.pendingDir = dir;
  });

  socket.on('game:snake:start', () => {
    const room = socket.currentRoom;
    if (!room) return;
    startSnakeRound(room);
  });

  socket.on('game:tictactoe:join', () => {
    const room = socket.currentRoom;
    if (!room) return;
    const game = initializeRoom(room).games.tictactoe;
    if (game.seats.X?.id === socket.id || game.seats.O?.id === socket.id) {
      broadcastTictactoe(room);
      return;
    }
    const mark = !game.seats.X ? 'X' : !game.seats.O ? 'O' : null;
    if (!mark) {
      socket.emit('game:notice', 'Both seats are taken. You can watch this round.');
      broadcastTictactoe(room);
      return;
    }
    game.seats[mark] = { id: socket.id, name: socket.nickname || 'Anonymous' };
    broadcastTictactoe(room);
    broadcastArcade(room);
  });

  socket.on('game:tictactoe:start', () => {
    const room = socket.currentRoom;
    if (!room) return;
    const game = initializeRoom(room).games.tictactoe;
    if (!game.seats.X || !game.seats.O) {
      socket.emit('game:notice', 'Two players are needed to start Tic-Tac-Toe.');
      return;
    }
    resetTictactoe(game);
    const starter = Math.random() < 0.5 ? 'X' : 'O';
    game.started = true;
    game.starter = starter;
    game.turn = starter;
    announce(room, `🎲 ${game.seats[starter].name} (${starter}) starts Tic-Tac-Toe.`);
    broadcastTictactoe(room);
  });

  socket.on('game:tictactoe:move', (value) => {
    const room = socket.currentRoom;
    if (!room) return;
    const game = initializeRoom(room).games.tictactoe;
    if (!game.started || game.winner) return;

    const mark = game.seats.X?.id === socket.id ? 'X' : game.seats.O?.id === socket.id ? 'O' : null;
    if (!mark || mark !== game.turn) return;

    const index = Number(value);
    if (!Number.isInteger(index) || index < 0 || index > 8 || game.board[index]) return;

    game.board[index] = mark;
    const line = winningLineFor(game.board);
    if (line) {
      game.winner = mark;
      game.winningLine = line;
      awardPoints(room, game.seats[mark].name, 50);
      announce(room, `🏆 ${game.seats[mark].name} wins Tic-Tac-Toe! +50 pts`);
    } else if (game.board.every(Boolean)) {
      game.winner = 'draw';
      awardPoints(room, game.seats.X.name, 25);
      awardPoints(room, game.seats.O.name, 25);
      announce(room, '🤝 Tic-Tac-Toe ended in a draw. +25 pts each.');
    } else {
      game.turn = mark === 'X' ? 'O' : 'X';
    }
    broadcastTictactoe(room);
  });

  socket.on('game:boat:start', () => {
    if (!socket.currentRoom) return;
    startBoatRace(socket.currentRoom);
    broadcastArcade(socket.currentRoom);
  });

  socket.on('disconnect', () => {
    if (socket.currentRoom && socket.nickname) {
      const room = socket.currentRoom;
      socket.to(room).emit('user stop typing', socket.nickname);
      removePlayerFromGames(socket, room);
      clearArcadePresence(socket);
      const leaveMsg = systemMessage(`${socket.nickname} left the room`);
      pushSystemMessage(room, leaveMsg.text);
      io.to(room).emit('chat message', leaveMsg);
      broadcastArcade(room);
    }
    process.nextTick(broadcastRoomList);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
