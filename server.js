const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const rooms = {};
const MAX_MESSAGES_PER_ROOM = 100;
const ROOM_CLEANUP_INTERVAL = 60000; // 1 minute
const MESSAGE_RATE_LIMIT = 20; // messages per 10 seconds

app.use(express.static('public'));
app.use('/img', express.static('img'));

// Helper function to initialize room
function initializeRoom(room) {
  if (!rooms[room]) {
    rooms[room] = { messages: [], createdAt: Date.now() };
  }
  return rooms[room];
}

// Cleanup empty rooms periodically
setInterval(() => {
  const now = Date.now();
  for (const room in rooms) {
    const roomObj = rooms[room];
    if (io.sockets.adapter.rooms.get(room)?.size === 0) {
      delete rooms[room];
    }
  }
}, ROOM_CLEANUP_INTERVAL);

io.on('connection', (socket) => {
  socket.messageCount = 0;
  socket.lastMessageTime = Date.now();

  socket.on('set nickname', (nick) => {
    socket.nickname = nick;
  });

  socket.on('join room', (room) => {
    if (!room || typeof room !== 'string') return;

    const roomObj = initializeRoom(room);

    if (socket.currentRoom && socket.currentRoom !== room) {
      socket.leave(socket.currentRoom);
      io.to(socket.currentRoom).emit('chat message', `${socket.nickname || 'Anonymous'} left the room`);
    }

    socket.join(room);
    socket.currentRoom = room;

    // Send limited message history (last 50 messages)
    const historyStart = Math.max(0, roomObj.messages.length - 50);
    socket.emit('message history', roomObj.messages.slice(historyStart));

    io.to(room).emit('chat message', `${socket.nickname || 'Anonymous'} joined the room`);
  });

  socket.on('leave room', (room) => {
    const activeRoom = room || socket.currentRoom;
    if (!activeRoom) return;

    socket.to(activeRoom).emit('user stop typing', socket.nickname || 'Anonymous');
    socket.leave(activeRoom);

    if (socket.nickname) {
      io.to(activeRoom).emit('chat message', `${socket.nickname} left the room`);
    }

    if (socket.currentRoom === activeRoom) {
      socket.currentRoom = null;
    }
  });

  socket.on('chat message', (msg) => {
    const room = socket.currentRoom;
    if (!room) return;

    // Rate limiting: max 20 messages per 10 seconds
    const now = Date.now();
    if (now - socket.lastMessageTime < 10000) {
      socket.messageCount++;
      if (socket.messageCount > MESSAGE_RATE_LIMIT) return;
    } else {
      socket.messageCount = 1;
      socket.lastMessageTime = now;
    }

    const roomObj = initializeRoom(room);
    const fullMessage = `${socket.nickname || 'Anonymous'}: ${msg}`;

    roomObj.messages.push(fullMessage);
    // Keep only last MAX_MESSAGES_PER_ROOM messages
    if (roomObj.messages.length > MAX_MESSAGES_PER_ROOM) {
      roomObj.messages.shift();
    }

    io.to(room).emit('chat message', fullMessage);
  });

  socket.on('typing', () => {
    if (socket.currentRoom) {
      socket.to(socket.currentRoom).emit('user typing', socket.nickname || 'Anonymous');
    }
  });

  socket.on('stop typing', () => {
    if (socket.currentRoom) {
      socket.to(socket.currentRoom).emit('user stop typing', socket.nickname || 'Anonymous');
    }
  });

  socket.on('disconnect', () => {
    if (socket.currentRoom && socket.nickname) {
      socket.to(socket.currentRoom).emit('user stop typing', socket.nickname);
      io.to(socket.currentRoom).emit('chat message', `${socket.nickname} left the room`);
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});