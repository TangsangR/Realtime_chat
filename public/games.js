// Room arcade: game list, online presence, leaderboard, Snake, Tic-Tac-Toe and boat race.
// All game state is authoritative on the server; this file only renders it.
function initGames({ socket, getNickname, getRoom }) {
  const ARCADE_GAMES = ['snake', 'tictactoe', 'boat'];
  const GAME_TITLES = { snake: 'Snake', tictactoe: 'Tic-Tac-Toe', boat: 'Boat Race' };

  const el = {
    gamesBtn: document.getElementById('games-btn'),
    badge: document.getElementById('arcade-badge'),
    modal: document.getElementById('gameModal'),
    close: document.getElementById('game-close'),
    back: document.getElementById('game-back'),
    notice: document.getElementById('game-notice'),
    home: document.getElementById('arcade-home'),
    gamePanel: document.getElementById('arcade-game'),
    gameCards: [...document.querySelectorAll('.arcade-game-card')],
    counts: {
      snake: document.querySelector('[data-count="snake"]'),
      tictactoe: document.querySelector('[data-count="tictactoe"]'),
      boat: document.querySelector('[data-count="boat"]'),
    },
    onlineCount: document.getElementById('arcade-online-count'),
    leaderboard: document.getElementById('leaderboard-list'),
    playersTitle: document.getElementById('game-players-title'),
    playersList: document.getElementById('game-players-list'),
    views: {
      snake: document.getElementById('view-snake'),
      tictactoe: document.getElementById('view-tictactoe'),
      boat: document.getElementById('view-boat'),
    },
    snakeMeta: document.getElementById('snake-meta'),
    snakeStart: document.getElementById('snake-start'),
    snakeLeave: document.getElementById('snake-leave'),
    snakeOverlay: document.getElementById('snake-overlay'),
    canvas: document.getElementById('snake-canvas'),
    tttMeta: document.getElementById('ttt-meta'),
    tttJoin: document.getElementById('ttt-join'),
    tttStart: document.getElementById('ttt-start'),
    tttStatus: document.getElementById('ttt-status'),
    tttCells: [...document.querySelectorAll('#ttt-board button')],
    boatMeta: document.getElementById('boat-meta'),
    boatStart: document.getElementById('boat-start'),
    boatStatus: document.getElementById('boat-status'),
    raceTrack: document.getElementById('race-track'),
    finishLine: document.querySelector('.finish-line'),
  };

  const ctx = el.canvas.getContext('2d');
  const boatNodes = new Map();
  let activeGame = null;
  let snakeState = null;
  let tttState = null;
  let boatState = null;
  let presence = null;
  let noticeTimer;

  const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const isOpen = () => !el.modal.classList.contains('hidden');

  function showNotice(text) {
    el.notice.textContent = text;
    el.notice.classList.remove('hidden');
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => el.notice.classList.add('hidden'), 2600);
  }

  function openGames() {
    if (!getRoom()) return;
    el.modal.classList.remove('hidden');
    socket.emit('arcade:enter');
    socket.emit('game:sync');
    showHome(false);
  }

  function closeGames() {
    if (!isOpen()) return;
    socket.emit('arcade:leave');
    el.modal.classList.add('hidden');
    el.notice.classList.add('hidden');
    activeGame = null;
  }

  function showHome(emit = true) {
    activeGame = null;
    if (emit) socket.emit('arcade:view', null);
    el.home.classList.remove('hidden');
    el.gamePanel.classList.add('hidden');
    el.back.classList.add('hidden');
    renderPresence();
  }

  function selectGame(name) {
    if (!ARCADE_GAMES.includes(name)) return;
    activeGame = name;
    socket.emit('arcade:view', name);
    el.home.classList.add('hidden');
    el.gamePanel.classList.remove('hidden');
    el.back.classList.remove('hidden');
    Object.entries(el.views).forEach(([key, view]) => {
      view.hidden = key !== name;
      view.classList.toggle('active', key === name);
    });
    renderPresence();
    if (name === 'snake') drawSnake();
    if (name === 'tictactoe') renderTictactoe();
    if (name === 'boat') renderBoat();
  }

  // ---------- Presence & leaderboard ----------

  function renderPresence() {
    const games = presence?.games || {};
    const total = presence?.total || 0;
    el.badge.textContent = total;
    el.badge.classList.toggle('hidden', total === 0);
    el.onlineCount.textContent = total;

    ARCADE_GAMES.forEach((game) => {
      const count = (games[game] || []).length;
      if (el.counts[game]) el.counts[game].textContent = count;
    });

    if (!activeGame) return;
    const players = games[activeGame] || [];
    el.playersTitle.textContent = `${GAME_TITLES[activeGame]} · ${players.length} online`;
    const items = players.map((person) => {
      const li = document.createElement('li');
      li.textContent = person.id === socket.id ? `${person.name} (you)` : person.name;
      return li;
    });
    if (!items.length) {
      const li = document.createElement('li');
      li.textContent = 'Nobody here yet';
      li.classList.add('game-players-empty');
      items.push(li);
    }
    el.playersList.replaceChildren(...items);
  }

  function renderLeaderboard(list) {
    if (!Array.isArray(list) || !list.length) {
      const li = document.createElement('li');
      li.className = 'leaderboard-empty';
      li.textContent = 'No points yet — play a round.';
      el.leaderboard.replaceChildren(li);
      return;
    }
    const items = list.slice(0, 10).map((entry, index) => {
      const li = document.createElement('li');

      const rank = document.createElement('span');
      rank.className = 'leaderboard-rank';
      rank.textContent = `${index + 1}.`;

      const name = document.createElement('span');
      name.className = 'leaderboard-name';
      name.textContent = entry.name;

      const points = document.createElement('span');
      points.className = 'leaderboard-points';
      points.textContent = `${entry.points} pts`;

      li.append(rank, name, points);
      return li;
    });
    el.leaderboard.replaceChildren(...items);
  }

  socket.on('arcade:presence', (data) => {
    presence = data;
    renderPresence();
  });

  socket.on('arcade:leaderboard', renderLeaderboard);

  // ---------- Snake rendering ----------

  function drawSnake() {
    if (!snakeState || !ctx) return;
    const size = snakeState.size;
    const cellSize = el.canvas.width / size;
    const boardColor = cssVar('--game-board') || 'rgba(255,255,255,.55)';
    const ink = cssVar('--ink') || '#16323c';

    ctx.clearRect(0, 0, el.canvas.width, el.canvas.height);
    ctx.fillStyle = boardColor;
    ctx.fillRect(0, 0, el.canvas.width, el.canvas.height);

    ctx.strokeStyle = 'rgba(127, 160, 165, 0.16)';
    ctx.lineWidth = 1;
    for (let i = 1; i < size; i += 1) {
      const pos = i * cellSize;
      ctx.beginPath();
      ctx.moveTo(pos, 0);
      ctx.lineTo(pos, el.canvas.height);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, pos);
      ctx.lineTo(el.canvas.width, pos);
      ctx.stroke();
    }

    snakeState.food.forEach((item) => {
      const x = item.x * cellSize;
      const y = item.y * cellSize;
      ctx.fillStyle = item.upper ? '#f2c94c' : (cssVar('--accent-3') || '#d6f6ef');
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(x + 2, y + 2, cellSize - 4, cellSize - 4, cellSize * 0.25);
      else ctx.rect(x + 2, y + 2, cellSize - 4, cellSize - 4);
      ctx.fill();
      ctx.fillStyle = item.upper ? '#5a4300' : ink;
      ctx.font = `700 ${Math.max(10, cellSize * 0.55)}px Manrope, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(item.letter, x + cellSize / 2, y + cellSize / 2 + 1);
    });

    let ownPlayer = null;
    snakeState.players.forEach((player) => {
      if (player.id === socket.id) ownPlayer = player;
      if (!player.alive) return;
      player.body.forEach((segment, index) => {
        const x = segment.x * cellSize;
        const y = segment.y * cellSize;
        const pad = index === 0 ? 1.5 : 2.5;
        ctx.fillStyle = player.color;
        ctx.globalAlpha = index === 0 ? 1 : Math.max(0.55, 1 - index * 0.035);
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(x + pad, y + pad, cellSize - pad * 2, cellSize - pad * 2, cellSize * 0.28);
        else ctx.rect(x + pad, y + pad, cellSize - pad * 2, cellSize - pad * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      });

      if (player.alive && player.body.length) {
        const head = player.body[0];
        ctx.strokeStyle = player.id === socket.id ? '#ffffff' : 'rgba(255,255,255,.6)';
        ctx.lineWidth = player.id === socket.id ? 2.5 : 1.5;
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(head.x * cellSize + 1, head.y * cellSize + 1, cellSize - 2, cellSize - 2, cellSize * 0.28);
        else ctx.rect(head.x * cellSize + 1, head.y * cellSize + 1, cellSize - 2, cellSize - 2);
        ctx.stroke();

        if (player.shield > 0) {
          ctx.strokeStyle = '#f2c94c';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.arc(
            head.x * cellSize + cellSize / 2,
            head.y * cellSize + cellSize / 2,
            cellSize * 0.48,
            0,
            Math.PI * 2
          );
          ctx.stroke();
        }
      }
    });

    const players = snakeState.players || [];
    el.snakeMeta.textContent = players.length
      ? `${players.filter((p) => p.alive).length}/${players.length} alive · ${snakeState.size}×${snakeState.size} grid`
      : `No players yet · ${snakeState.size}×${snakeState.size} grid`;

    if (ownPlayer) {
      el.snakeMeta.textContent += ` · you ${ownPlayer.score} pts${ownPlayer.shield ? ` · 🛡${ownPlayer.shield}` : ''}`;
    }

    const youAlive = Boolean(ownPlayer?.alive);
    el.snakeLeave.textContent = youAlive ? 'Leave' : 'Join game';
    el.snakeLeave.dataset.action = youAlive ? 'leave' : 'join';
    el.snakeStart.hidden = snakeState.status === 'running';

    let overlay = '';
    if (snakeState.status === 'waiting') overlay = 'Ready when you are — press Start round.';
    if (snakeState.status === 'over') overlay = snakeState.winner ? `${snakeState.winner} wins!` : 'Round over — draw.';
    if (!players.length) overlay = 'Join to start a snake round.';
    el.snakeOverlay.textContent = overlay;
    el.snakeOverlay.classList.toggle('hidden', !overlay);
  }

  socket.on('game:snake:state', (state) => {
    snakeState = state;
    if (isOpen() && activeGame === 'snake') drawSnake();
  });

  el.snakeLeave.addEventListener('click', () => {
    if (!getRoom()) return;
    socket.emit(el.snakeLeave.dataset.action === 'leave' ? 'game:snake:leave' : 'game:snake:join');
  });

  el.snakeStart.addEventListener('click', () => {
    if (getRoom()) socket.emit('game:snake:start');
  });

  document.querySelectorAll('.snake-controls button').forEach((button) => {
    button.addEventListener('click', () => socket.emit('game:snake:dir', button.dataset.dir));
  });

  // ---------- Tic-Tac-Toe rendering ----------

  function seatMark() {
    if (!tttState) return null;
    for (const mark of ['X', 'O']) {
      if (tttState.seats?.[mark]?.id === socket.id) return mark;
    }
    return null;
  }

  function renderTictactoe() {
    if (!tttState) return;
    const mark = seatMark();
    const seats = tttState.seats || {};
    el.tttMeta.textContent = `X: ${seats.X?.name || 'open'} · O: ${seats.O?.name || 'open'}`;

    const yourTurn = Boolean(mark && tttState.started && !tttState.winner && tttState.turn === mark);
    el.tttCells.forEach((button, index) => {
      const value = tttState.board[index] || '';
      button.textContent = value;
      button.classList.toggle('x', value === 'X');
      button.classList.toggle('o', value === 'O');
      button.classList.toggle('win', (tttState.winningLine || []).includes(index));
      button.disabled = Boolean(value) || !yourTurn;
      button.setAttribute('aria-label', value ? `Cell ${index + 1}: ${value}` : `Cell ${index + 1}: empty`);
    });

    if (!tttState.started) {
      el.tttStatus.textContent = seats.X && seats.O ? 'Both seats filled — start the round.' : 'Waiting for two players.';
    } else if (tttState.winner === 'draw') {
      el.tttStatus.textContent = "It's a draw. +25 pts each.";
    } else if (tttState.winner) {
      el.tttStatus.textContent = `${seats[tttState.winner]?.name || tttState.winner} wins! +50 pts`;
    } else {
      const turnName = seats[tttState.turn]?.name || tttState.turn;
      el.tttStatus.textContent = `${turnName}'s turn (${tttState.turn})${yourTurn ? ' — you!' : ''}`;
    }

    el.tttJoin.textContent = mark ? `You are ${mark}` : 'Take a seat';
    el.tttJoin.disabled = Boolean(mark);
    el.tttStart.disabled = Boolean(tttState.started && !tttState.winner);
  }

  socket.on('game:tictactoe:state', (state) => {
    tttState = state;
    if (isOpen() && activeGame === 'tictactoe') renderTictactoe();
  });

  el.tttJoin.addEventListener('click', () => {
    if (getRoom()) socket.emit('game:tictactoe:join');
  });

  el.tttStart.addEventListener('click', () => {
    if (getRoom()) socket.emit('game:tictactoe:start');
  });

  el.tttCells.forEach((button) => {
    button.addEventListener('click', () => {
      if (getRoom()) socket.emit('game:tictactoe:move', button.dataset.cell);
    });
  });

  // ---------- Boat race rendering ----------

  function renderBoat() {
    if (!boatState) return;
    const boats = boatState.boats || [];
    const finishes = boatState.finishOrder || [];
    el.boatMeta.textContent = boats.length ? `${boats.length} boats on the water` : 'Boats are ready at the dock.';

    if (boatState.status === 'countdown') el.boatStatus.textContent = `${boatState.countdown}…`;
    else if (boatState.status === 'racing') {
      el.boatStatus.textContent = finishes.length
        ? `🏁 ${finishes[0]} took 1st — racing on for 2nd and 3rd!`
        : 'They’re off! Anything can happen.';
    } else if (boatState.status === 'finished') {
      const podium = finishes.slice(0, 3).map((name, index) => `${index + 1}. ${name}`).join('  ·  ');
      el.boatStatus.textContent = `🏁 ${podium}`;
    } else {
      el.boatStatus.textContent = 'Nobody plays this one — pure luck, pure chaos.';
    }

    el.boatStart.hidden = boatState.status === 'racing' || boatState.status === 'countdown';
    el.boatStart.textContent = boatState.status === 'finished' ? 'Race again' : 'Start race';

    const activeIds = new Set(boats.map((boat) => boat.id));
    boatNodes.forEach((node, id) => {
      if (!activeIds.has(id)) {
        node.remove();
        boatNodes.delete(id);
      }
    });

    boats.forEach((boat) => {
      let node = boatNodes.get(boat.id);
      if (!node) {
        node = document.createElement('div');
        node.className = 'boat-lane';
        node.innerHTML = `
          <span class="boat-name"></span>
          <span class="boat-water"><span class="boat"></span></span>
        `;
        el.raceTrack.insertBefore(node, el.finishLine);
        boatNodes.set(boat.id, node);
      }
      node.querySelector('.boat-name').textContent = boat.name;
      node.querySelector('.boat-name').style.color = boat.color;
      const boatEl = node.querySelector('.boat');
      boatEl.textContent = '⛵';
      boatEl.style.color = boat.color;
      boatEl.style.left = `${Math.min(boat.progress, 97)}%`;
      node.classList.toggle('finished', Boolean(boat.finished));
    });
  }

  socket.on('game:boat:state', (state) => {
    boatState = state;
    if (isOpen() && activeGame === 'boat') renderBoat();
  });

  el.boatStart.addEventListener('click', () => {
    if (getRoom()) socket.emit('game:boat:start');
  });

  // ---------- Panel wiring ----------

  el.gamesBtn.addEventListener('click', openGames);
  el.close.addEventListener('click', closeGames);
  el.back.addEventListener('click', () => showHome());
  el.gameCards.forEach((card) => card.addEventListener('click', () => selectGame(card.dataset.game)));

  document.addEventListener('keydown', (event) => {
    if (!isOpen()) return;
    if (event.key === 'Escape') {
      closeGames();
      return;
    }
    if (activeGame !== 'snake') return;
    const key = event.key.toLowerCase();
    const dirs = { arrowup: 'up', w: 'up', arrowdown: 'down', s: 'down', arrowleft: 'left', a: 'left', arrowright: 'right', d: 'right' };
    const dir = dirs[key];
    if (dir) {
      event.preventDefault();
      socket.emit('game:snake:dir', dir);
    }
  });

  socket.on('game:notice', showNotice);

  window.addEventListener('resize', () => {
    if (isOpen() && activeGame === 'snake') drawSnake();
  });

  return { close: closeGames };
}
