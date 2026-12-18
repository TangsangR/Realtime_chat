# 💬 Real-Time Chat App

**Version:** v2.0.0

A full-stack real-time chat application built with Node.js, Express, and Socket.io.  
Users can join rooms, chat instantly, switch themes, and play built-in room games - all in the browser.

🌐 **Live Demo:** [https://realtime-chat-hylx.onrender.com](https://realtime-chat-hylx.onrender.com)  
*(The free Render instance sleeps after 15 minutes of inactivity - give it a few seconds to wake up.)*

---

## 🆕 What's New in v2.0.0

- ⏱️ **Room + session timer** - See how long the room has been running and how long you've been in it.
- 🎨 **Themes** - Pick from Aurora, Midnight (dark), or Dusk. Your choice is saved on your device.
- 🎮 **Arcade panel** - A game hub inside each room with live online counts, player lists, and a room leaderboard.
- 🕹️ **New games** - Multiplayer Snake, Tic-Tac-Toe, and a spectator Boat Race.
- 📱 **Smoother chat UX** - Better mobile layout, clearer message alignment (you on the right, others on the left), saved nickname, and recent-room suggestions.

---

## ✨ Features

- ⚡ **Instant messaging** - Messages appear in real time using WebSockets (Socket.io).
- 🏠 **Multiple chat rooms** - Join or switch rooms to talk with different groups.
- 🕘 **Recent rooms** - Recently joined rooms are suggested until the room is no longer active.
- ✍️ **Typing indicators** - See who's currently typing in your room.
- 👤 **Nicknames** - Choose a display name, save it on your device, change it, or forget it anytime.
- ⏱️ **Room timer** - Shows how long the current room has been active, plus your own session time.
- 🎨 **Themes** - Aurora, Midnight, and Dusk palettes with saved preference.
- 🎮 **Arcade games** - Open the game panel to browse games, see who's in each game, and play together.
- 🏆 **Leaderboard** - Room points are tracked and shown in the arcade.
- 📱 **Responsive UI** - Comfortable on desktop and mobile browsers, with touch-friendly chat scrolling.
- 💾 **In-memory history** - New joins receive recent messages (until the server restarts).
- 🚀 **Deployed & live** - Hosted for free on Render.

---

## 🕹️ Arcade Games

| Game | How it works | Points |
|------|--------------|--------|
| 🐍 Snake | Multiplayer snake in a shared grid. Eat letters to grow; capital letters give a shield. Touching another snake (or your own tail/wall) knocks you out. | 1st: 100, then each next place gets 10% less (90, 81, 73...) |
| ❌ Tic-Tac-Toe | Two players take seats, random player starts, classic 3x3 rules. | Winner: 50, loser: 0, draw: 25 each |
| ⛵ Boat Race | Spectator race with room members (solo rooms get filler boats until 2+ people join). Pure luck. | 1st: 300, 2nd: 100, 3rd: 50 |

---

## 🛠️ Tech Stack

| Layer      | Technology                        |
|------------|-----------------------------------|
| Backend    | Node.js, Express                  |
| Real-time  | Socket.io                         |
| Frontend   | HTML5, CSS3, JavaScript (vanilla) |
| Deployment | Render (free web service)         |

---

## 🚦 How to Run Locally

1. **Clone the repository**
   ```bash
   git clone https://github.com/TangsangR/Realtime_chat.git
   cd Realtime_chat
   ```

2. **Install dependencies**
   ```bash
   npm install
   ```

3. **Start the server**
   ```bash
   npm start
   ```

4. **Open the app**
   Visit [http://localhost:3000](http://localhost:3000) in your browser.

For development with auto-restart:

```bash
npm run dev
```
