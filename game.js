(() => {
  'use strict';

  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');
  const menu = document.getElementById('menu');
  const nickInput = document.getElementById('nickInput');
  const startBtn = document.getElementById('startBtn');
  const leaderboardBtn = document.getElementById('leaderboardBtn');

  const endOverlay = document.getElementById('endOverlay');
  const endTimeText = document.getElementById('endTimeText');
  const restartBtn = document.getElementById('restartBtn');
  const leaderboardBtnEnd = document.getElementById('leaderboardBtnEnd');
  const exitBtn = document.getElementById('exitBtn');

  const leaderOverlay = document.getElementById('leaderOverlay');
  const leaderList = document.getElementById('leaderList');
  const closeLeaderBtn = document.getElementById('closeLeaderBtn');

  const leaderboardKey = 'parkour_master_leaderboard_v1';
  const maxLeaderboardEntries = 20;

  const state = {
    mode: 'menu', // 'menu' | 'playing' | 'won'
    endMenuOpen: false,
    dpr: 1,
    width: 960,
    height: 640,
    keys: {
      left: false,
      right: false,
    },
    nickname: 'Player',
    timer: {
      elapsedMs: 0,
      running: false,
      finishedMs: null,
    },
    recordSavedForRun: false,
    // World
    worldWidth: 3200,
    groundY: 310,
    groundHeight: 70,
    blocks: [],
    finish: null, // {x,y,w,h}
    won: false,
    clouds: [],
    player: {
      x: 80,
      y: 0, // set after init
      w: 28,
      h: 40,
      vx: 0,
      vy: 0,
      onGround: false,
      jumpsLeft: 0,
    },
    camera: {
      x: 0, // current camera X in world coords
    },
    meta: {
      lastTimeMs: 0,
    },
    tuning: {
      moveSpeed: 260, // px/s
      gravity: 1200, // px/s^2
      jumpSpeed: 520, // px/s (negative vy for jump)
      maxJumps: 2, // double jump
      camLerp: 10, // higher = snappier
      maxDt: 1 / 30,
    },
  };

  function clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
  }

  function formatTime(ms) {
    if (ms === null || ms === undefined || !Number.isFinite(ms)) return '--:--.--';
    const totalSeconds = ms / 1000;
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    const centis = Math.floor((ms % 1000) / 10);
    return `${String(minutes).padStart(2, '0')}:${String(Math.floor(seconds)).padStart(2, '0')}.${String(centis).padStart(2, '0')}`;
  }

  function rectsOverlapOnY(aY, aH, bY, bH) {
    // Overlap condition for AABB along Y axis.
    return aY < bY + bH && aY + aH > bY;
  }

  function rectsOverlap(ax, ay, aw, ah, bx, by, bw, bh) {
    return ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;
  }

  function resize() {
    state.dpr = window.devicePixelRatio || 1;
    state.width = window.innerWidth;
    state.height = window.innerHeight;
    canvas.width = Math.floor(state.width * state.dpr);
    canvas.height = Math.floor(state.height * state.dpr);
  }

  function initWorld() {
    // World + static objects that don't change between runs.
    state.player.x = 80;
    state.player.y = state.groundY - state.player.h;
    state.player.vy = 0;
    state.player.vx = 0;
    state.player.onGround = true;
    state.player.jumpsLeft = state.tuning.maxJumps;
    state.player.onGround = true;
    state.camera.x = 0;

    // Finish zone (non-solid): just detect overlap and show victory.
    const finishH = 80;
    const finishW = 55;
    const finishX = 3125;
    state.finish = {
      x: finishX,
      y: state.groundY - finishH,
      w: finishW,
      h: finishH,
    };
    state.won = false;
    state.endMenuOpen = false;

    // Timer.
    state.timer.elapsedMs = 0;
    state.timer.running = false;
    state.timer.finishedMs = null;
    state.recordSavedForRun = false;
    state.mode = 'menu';

    // Clouds (simple rectangles/circles drawn on canvas).
    state.clouds = [];
    const cloudCount = 18;
    for (let i = 0; i < cloudCount; i++) {
      state.clouds.push({
        x: i * (state.worldWidth / cloudCount) + (Math.random() * 220 - 110),
        y: 60 + Math.random() * 120,
        s: 0.7 + Math.random() * 1.4,
        parallax: 0.12 + Math.random() * 0.18,
      });
    }

    // Static blocks placed on the ground.
    state.blocks = [
      { x: 420, y: state.groundY - 90, w: 70, h: 90 },
      { x: 620, y: state.groundY - 50, w: 40, h: 50 },
      { x: 900, y: state.groundY - 140, w: 90, h: 140 },
      { x: 1160, y: state.groundY - 70, w: 50, h: 70 },
      { x: 1500, y: state.groundY - 110, w: 80, h: 110 },
      { x: 1780, y: state.groundY - 60, w: 45, h: 60 },
      { x: 2140, y: state.groundY - 95, w: 70, h: 95 },
      { x: 2500, y: state.groundY - 160, w: 110, h: 160 },
      { x: 2760, y: state.groundY - 75, w: 55, h: 75 },
    ];
  }

  function setupInput() {
    window.addEventListener('keydown', (e) => {
      const code = e.code;

      // R handling:
      // - during playing: restart run
      // - during won state: open end menu (and save to leaderboard)
      if (code === 'KeyR') {
        if (state.mode === 'playing') {
          startGame({ restart: true });
        } else if (state.mode === 'won') {
          openEndMenuIfNeeded();
        }
        e.preventDefault();
        return;
      }

      if (state.mode !== 'playing') return;

      // Use e.code for better compatibility with non-US keyboard layouts.
      if (code === 'ArrowLeft' || code === 'KeyA') state.keys.left = true;
      if (code === 'ArrowRight' || code === 'KeyD') state.keys.right = true;

      // Jump: allow Space/ArrowUp/W. Double jump supported via `jumpsLeft`.
      if (code === 'Space' || code === 'ArrowUp' || code === 'KeyW') {
        if (state.player.jumpsLeft > 0) {
          state.player.vy = -state.tuning.jumpSpeed;
          state.player.onGround = false;
          state.player.jumpsLeft -= 1;
        }
        e.preventDefault();
      }

      // Prevent accidental scrolling on some browsers.
      if (code.startsWith('Arrow') || code === 'Space') e.preventDefault();
    });

    window.addEventListener('keyup', (e) => {
      const code = e.code;
      if (code === 'ArrowLeft' || code === 'KeyA') state.keys.left = false;
      if (code === 'ArrowRight' || code === 'KeyD') state.keys.right = false;
    });
  }

  function resetPlayer() {
    state.player.x = 80;
    state.player.y = state.groundY - state.player.h;
    state.player.vx = 0;
    state.player.vy = 0;
    state.player.onGround = true;
    state.player.jumpsLeft = state.tuning.maxJumps;
    state.camera.x = 0;
  }

  function update(dt) {
    if (state.mode !== 'playing') {
      // Freeze physics, but keep timer running until the player presses `R`.
      if (state.mode === 'won' && state.timer.running) {
        state.timer.elapsedMs += dt * 1000;
      }
      state.player.vx = 0;
      state.player.vy = 0;
      return;
    }

    if (state.timer.running) state.timer.elapsedMs += dt * 1000;

    const player = state.player;
    const inputDir = (state.keys.right ? 1 : 0) - (state.keys.left ? 1 : 0);

    player.vx = inputDir * state.tuning.moveSpeed;
    player.vy += state.tuning.gravity * dt;

    // Horizontal move + resolve against block AABBs.
    let nextX = player.x + player.vx * dt;
    // Hard world bounds.
    nextX = clamp(nextX, 0, state.worldWidth - player.w);

    // Horizontal collision with static blocks (walk + mid-air side bumps).
    if (inputDir !== 0) {
      const movingRight = inputDir > 0;
      const movingLeft = inputDir < 0;

      // Only blocks that overlap on Y can collide.
      for (const b of state.blocks) {
        if (!rectsOverlapOnY(player.y, player.h, b.y, b.h)) continue;

        const overlapsOnX = nextX < b.x + b.w && nextX + player.w > b.x;
        if (!overlapsOnX) continue;

        if (movingRight) {
          nextX = Math.min(nextX, b.x - player.w);
        } else if (movingLeft) {
          nextX = Math.max(nextX, b.x + b.w);
        }
      }
    }

    player.x = nextX;

    // Vertical move + resolve against ground + block tops.
    const prevY = player.y;
    let nextY = player.y + player.vy * dt;
    let onGround = false;

    // Collide with floor.
    if (nextY + player.h > state.groundY) {
      nextY = state.groundY - player.h;
      player.vy = 0;
      onGround = true;
    }

    const movingDown = player.vy > 0;
    const movingUp = player.vy < 0;

    for (const b of state.blocks) {
      const xOverlap = player.x < b.x + b.w && player.x + player.w > b.x;
      if (!xOverlap) continue;

      if (movingDown) {
        // Landing on top: player's bottom crosses block top.
        if (prevY + player.h <= b.y && nextY + player.h >= b.y) {
          nextY = b.y - player.h;
          player.vy = 0;
          onGround = true;
        }
      } else if (movingUp) {
        // Hitting from below: player's top crosses block bottom.
        if (prevY >= b.y + b.h && nextY <= b.y + b.h) {
          nextY = b.y + b.h;
          player.vy = 0;
        }
      }
    }

    player.y = nextY;
    player.onGround = onGround;
    if (player.onGround) player.jumpsLeft = state.tuning.maxJumps;

    // Finish check (AABB overlap).
    if (state.finish) {
      const f = state.finish;
      if (rectsOverlap(player.x, player.y, player.w, player.h, f.x, f.y, f.w, f.h)) {
        state.won = true;
        state.mode = 'won';
        state.player.vx = 0;
        state.player.vy = 0;
        state.recordSavedForRun = false;
        state.endMenuOpen = false;
      }
    }

    // Camera follows player on X.
    const targetCamX = clamp(
      player.x + player.w / 2 - state.width / 2,
      0,
      Math.max(0, state.worldWidth - state.width)
    );

    // Exponential lerp for frame-rate independence.
    const camLerpAlpha = 1 - Math.exp(-state.tuning.camLerp * dt);
    state.camera.x = state.camera.x + (targetCamX - state.camera.x) * camLerpAlpha;
  }

  function draw() {
    const dpr = state.dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, state.width, state.height);

    const camX = state.camera.x;

    // Background.
    const sky = ctx.createLinearGradient(0, 0, 0, state.height);
    sky.addColorStop(0, '#7ec8ff');
    sky.addColorStop(1, '#0b1020');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, state.width, state.height);

    // Clouds.
    for (const c of state.clouds) {
      const x = c.x - camX * c.parallax;
      if (x + 220 < -60 || x - 120 > state.width + 60) continue;
      const y = c.y;
      const s = c.s;

      const alpha = 0.55 + Math.min(0.25, (c.y / 220) * 0.25);
      ctx.fillStyle = `rgba(255,255,255,${alpha})`;

      // Simple multi-circle cloud shape.
      ctx.beginPath();
      ctx.arc(x - 34 * s, y, 22 * s, 0, Math.PI * 2);
      ctx.arc(x + 8 * s, y - 8 * s, 26 * s, 0, Math.PI * 2);
      ctx.arc(x + 42 * s, y, 20 * s, 0, Math.PI * 2);
      ctx.arc(x + 18 * s, y + 14 * s, 26 * s, 0, Math.PI * 2);
      ctx.fill();
    }

    // Ground.
    const groundScreenX = -camX;
    const grassH = 22;
    const soilH = Math.max(8, state.groundHeight - grassH);
    ctx.fillStyle = '#1f8b4c'; // green grass
    ctx.fillRect(groundScreenX, state.groundY, state.worldWidth, grassH);
    ctx.fillStyle = '#6b4a2b'; // brown soil
    ctx.fillRect(groundScreenX, state.groundY + grassH, state.worldWidth, soilH);

    // Top line.
    ctx.strokeStyle = 'rgba(255,255,255,0.18)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-camX, state.groundY);
    ctx.lineTo(state.worldWidth - camX, state.groundY);
    ctx.stroke();

    // Blocks.
    for (const b of state.blocks) {
      const x = b.x - camX;
      if (x + b.w < -50 || x > state.width + 50) continue;

      ctx.fillStyle = '#5b677a';
      ctx.fillRect(x, b.y, b.w, b.h);
      ctx.fillStyle = 'rgba(0,0,0,0.18)';
      ctx.fillRect(x + 3, b.y + 3, b.w - 3, b.h - 3);
    }

    // Finish (draw on top of ground, but behind player if overlap).
    if (state.finish) {
      const f = state.finish;
      const fx = f.x - camX;
      // Pole
      ctx.fillStyle = '#c9d3ff';
      ctx.fillRect(fx + f.w * 0.6, f.y - 18, 6, 18);
      ctx.fillRect(fx + f.w * 0.6, f.y, 6, f.h);
      // Flag
      ctx.fillStyle = '#3ddc97';
      ctx.fillRect(fx + f.w * 0.6, f.y + 10, f.w * 0.45, 22);
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      ctx.fillRect(fx + f.w * 0.6 + 2, f.y + 12, f.w * 0.45 - 4, 18);
    }

    // Player.
    const px = state.player.x - camX;
    ctx.fillStyle = '#ff4d4d';
    ctx.fillRect(px, state.player.y, state.player.w, state.player.h);
    ctx.fillStyle = 'rgba(255,255,255,0.25)';
    ctx.fillRect(px + 6, state.player.y + 6, state.player.w - 10, 10);

    // HUD.
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    ctx.font = '16px ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Arial';
    if (state.mode === 'playing' || state.mode === 'won') {
      ctx.fillText(`Час: ${formatTime(state.timer.elapsedMs)}`, 16, 28);
    }
    ctx.fillStyle = 'rgba(255,255,255,0.65)';
    if (state.mode === 'playing') {
      ctx.fillText('Ходи: ←/→ або A/D', 16, 50);
      ctx.fillText('Стрибок: Space/↑ або W (двійний). R - рестарт', 16, 70);
    } else if (state.mode === 'won' && !state.endMenuOpen) {
      ctx.fillStyle = 'rgba(255,255,255,0.92)';
      ctx.font = 'bold 28px ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Arial';
      ctx.fillText('ФІНІШ!', state.width / 2 - 76, state.height / 2 - 24);
      ctx.font = '16px ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Arial';
      ctx.fillStyle = 'rgba(255,255,255,0.7)';
      ctx.fillText('Натисни R щоб відкрити меню', state.width / 2 - 140, state.height / 2 + 18);
    }
  }

  function frame(tMs) {
    const last = state.meta.lastTimeMs || tMs;
    state.meta.lastTimeMs = tMs;

    // Clamp dt to avoid big jumps when tab is inactive.
    const rawDt = (tMs - last) / 1000;
    const dt = Math.min(state.tuning.maxDt, rawDt);

    update(dt);
    draw();

    requestAnimationFrame(frame);
  }

  function openMenu() {
    if (menu) menu.style.display = 'flex';
  }

  function closeMenu() {
    if (menu) menu.style.display = 'none';
  }

  function openLeaderboard(from) {
    state.leaderboardFrom = from;
    if (leaderOverlay) leaderOverlay.style.display = 'flex';
    if (from === 'end') {
      state.endMenuOpen = state.endMenuOpen; // keep value
      if (endOverlay) endOverlay.style.display = 'none';
    } else {
      closeMenu();
    }
    renderLeaderboard();
  }

  function closeLeaderboard() {
    if (leaderOverlay) leaderOverlay.style.display = 'none';
    if (state.leaderboardFrom === 'end') {
      if (state.endMenuOpen && endOverlay) endOverlay.style.display = 'flex';
    } else {
      openMenu();
    }
  }

  function formatNick(nick) {
    const raw = String(nick ?? '').trim();
    if (!raw) return 'Player';
    return raw.slice(0, 20);
  }

  function loadLeaderboard() {
    try {
      const raw = localStorage.getItem(leaderboardKey);
      const parsed = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(parsed)) return [];
      return parsed
        .map((x) => ({
          nick: formatNick(x.nick),
          timeMs: Number(x.timeMs),
          when: Number(x.when),
        }))
        .filter((x) => Number.isFinite(x.timeMs) && x.timeMs >= 0)
        .sort((a, b) => a.timeMs - b.timeMs);
    } catch {
      return [];
    }
  }

  function saveRecord(nick, timeMs) {
    const arr = loadLeaderboard();
    arr.push({ nick: formatNick(nick), timeMs: Number(timeMs), when: Date.now() });
    arr.sort((a, b) => a.timeMs - b.timeMs);
    const trimmed = arr.slice(0, maxLeaderboardEntries);
    localStorage.setItem(leaderboardKey, JSON.stringify(trimmed));
  }

  function renderLeaderboard() {
    if (!leaderList) return;
    const arr = loadLeaderboard();
    leaderList.innerHTML = '';

    if (arr.length === 0) {
      const li = document.createElement('li');
      li.textContent = 'Поки немає рекордів.';
      leaderList.appendChild(li);
      return;
    }

    for (let i = 0; i < arr.length; i++) {
      const item = arr[i];
      const li = document.createElement('li');
      li.textContent = `${i + 1}. ${item.nick} — ${formatTime(item.timeMs)}`;
      leaderList.appendChild(li);
    }
  }

  function resetToStartPose() {
    state.won = false;
    state.endMenuOpen = false;
    closeLeaderboard();
    if (endOverlay) endOverlay.style.display = 'none';
    if (leaderOverlay) leaderOverlay.style.display = 'none';
    state.player.jumpsLeft = state.tuning.maxJumps;
    resetPlayer();
    state.camera.x = 0;
  }

  function startGame({ restart } = { restart: false }) {
    if (!restart) {
      state.nickname = formatNick(nickInput?.value);
    }

    state.mode = 'playing';
    state.won = false;
    state.endMenuOpen = false;
    state.timer.elapsedMs = 0;
    state.timer.finishedMs = null;
    state.timer.running = true;
    state.recordSavedForRun = false;

    // Close UI overlays.
    if (leaderOverlay) leaderOverlay.style.display = 'none';
    if (endOverlay) endOverlay.style.display = 'none';
    closeMenu();

    resetPlayer();
  }

  function openEndMenuIfNeeded() {
    if (state.endMenuOpen) return;
    if (state.mode !== 'won') return;

    state.endMenuOpen = true;
    state.timer.running = false;

    // Ensure end overlay is visible.
    if (menu) menu.style.display = 'none';
    if (leaderOverlay) leaderOverlay.style.display = 'none';
    if (endOverlay) endOverlay.style.display = 'flex';

    const finishedMs = state.timer.elapsedMs;
    state.timer.finishedMs = finishedMs;
    if (endTimeText) endTimeText.textContent = `Час: ${formatTime(finishedMs)}`;

    if (!state.recordSavedForRun) {
      saveRecord(state.nickname, finishedMs);
      state.recordSavedForRun = true;
    }
    renderLeaderboard();
  }

  function start() {
    resize();
    initWorld();
    setupInput();
    renderLeaderboard();

    window.addEventListener('resize', () => resize());

    // Main menu buttons.
    if (startBtn) {
      startBtn.addEventListener('click', () => startGame({ restart: false }));
    }
    if (leaderboardBtn) {
      leaderboardBtn.addEventListener('click', () => openLeaderboard('menu'));
    }

    // End menu buttons.
    if (restartBtn) {
      restartBtn.addEventListener('click', () => startGame({ restart: true }));
    }
    if (leaderboardBtnEnd) {
      leaderboardBtnEnd.addEventListener('click', () => openLeaderboard('end'));
    }
    if (exitBtn) {
      exitBtn.addEventListener('click', () => {
        // Back to main menu.
        state.mode = 'menu';
        state.won = false;
        state.endMenuOpen = false;
        state.timer.elapsedMs = 0;
        state.timer.running = false;
        state.timer.finishedMs = null;
        state.recordSavedForRun = false;
        if (endOverlay) endOverlay.style.display = 'none';
        if (leaderOverlay) leaderOverlay.style.display = 'none';
        openMenu();
        resetPlayer();
      });
    }

    // Leaderboard overlay buttons.
    if (closeLeaderBtn) {
      closeLeaderBtn.addEventListener('click', () => closeLeaderboard());
    }

    openMenu();
    // Start render loop immediately (state.mode gates physics).
    requestAnimationFrame(frame);
  }

  start();
})();

