// Blob Rogue - squish blobs, slurp juice, get big.
(() => {
  const canvas = document.getElementById("game");
  const ctx = canvas.getContext("2d");
  const $ = (id) => document.getElementById(id);

  const WORLD = { w: 3000, h: 3000 };
  const rand = (a, b) => a + Math.random() * (b - a);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

  // ---------- Input ----------
  const keys = {};
  const mouse = { x: 0, y: 0, down: false };
  addEventListener("keydown", (e) => {
    keys[e.key.toLowerCase()] = true;
    if (state.mode === "levelup" && ["1", "2", "3"].includes(e.key)) pickUpgrade(+e.key - 1);
    if (e.key.toLowerCase() === "p" && (state.mode === "play" || state.mode === "paused")) {
      state.mode = state.mode === "play" ? "paused" : "play";
    }
    if (e.key === " ") e.preventDefault();
  });
  addEventListener("keyup", (e) => (keys[e.key.toLowerCase()] = false));
  canvas.addEventListener("mousemove", (e) => { mouse.x = e.clientX; mouse.y = e.clientY; });
  canvas.addEventListener("mousedown", () => (mouse.down = true));
  addEventListener("mouseup", () => (mouse.down = false));

  function resize() { canvas.width = innerWidth; canvas.height = innerHeight; }
  addEventListener("resize", resize);
  resize();

  // ---------- Upgrades ----------
  const UPGRADES = [
    { id: "hp", name: "Thicker Goo", desc: "+25 max HP and heal 25", max: 10, apply: (p) => { p.maxHp += 25; p.hp += 25; } },
    { id: "dmg", name: "Acidic Spit", desc: "+25% goo damage", max: 10, apply: (p) => (p.dmgMult += 0.25) },
    { id: "rate", name: "Rapid Squirt", desc: "Shoot 18% faster", max: 8, apply: (p) => (p.fireDelay *= 0.82) },
    { id: "speed", name: "Slippery", desc: "+12% move speed", max: 6, apply: (p) => (p.speedMult += 0.12) },
    { id: "multi", name: "Split Spit", desc: "+1 goo projectile", max: 5, apply: (p) => (p.shots += 1) },
    { id: "pierce", name: "Piercing Glob", desc: "Goo passes through +1 blob", max: 4, apply: (p) => (p.pierce += 1) },
    { id: "magnet", name: "Juice Magnet", desc: "+60% juice pickup range", max: 5, apply: (p) => (p.magnet *= 1.6) },
    { id: "gulp", name: "Big Gulp", desc: "+25% juice from each drop", max: 5, apply: (p) => (p.juiceMult += 0.25) },
    { id: "regen", name: "Regrowth", desc: "Regenerate +1.5 HP/sec", max: 5, apply: (p) => (p.regen += 1.5) },
    { id: "acid", name: "Acid Skin", desc: "Damage blobs touching you (+10 DPS)", max: 6, apply: (p) => (p.aura += 10) },
    { id: "splash", name: "Splash Goo", desc: "Goo explodes on hit (+30% splash)", max: 4, apply: (p) => (p.splash += 0.3) },
    { id: "vamp", name: "Slurp Heal", desc: "Heal 2 HP per juice drop absorbed", max: 4, apply: (p) => (p.vamp += 2) },
  ];

  // ---------- Enemy types ----------
  const ENEMIES = {
    slime:    { color: "#ff6b6b", r: 16, hp: 20, speed: 95,  dmg: 10, juice: 3,  minWave: 1 },
    zippy:    { color: "#ffd93d", r: 11, hp: 10, speed: 170, dmg: 6,  juice: 2,  minWave: 2 },
    spitter:  { color: "#b07dff", r: 18, hp: 30, speed: 60,  dmg: 8,  juice: 5,  minWave: 3, ranged: true },
    splitter: { color: "#4dd2ff", r: 24, hp: 50, speed: 70,  dmg: 12, juice: 6,  minWave: 4, splits: true },
    brute:    { color: "#ff8c42", r: 40, hp: 180, speed: 45, dmg: 25, juice: 18, minWave: 6 },
  };

  // ---------- State ----------
  let state, player;

  function newPlayer() {
    return {
      x: WORLD.w / 2, y: WORLD.h / 2, baseR: 18, r: 18,
      hp: 100, maxHp: 100, speed: 200, speedMult: 1,
      fireDelay: 0.45, fireTimer: 0, dmg: 10, dmgMult: 1, shots: 1, pierce: 0,
      magnet: 90, juiceMult: 1, regen: 0, aura: 0, splash: 0, vamp: 0,
      juice: 0, totalJuice: 0, level: 1, xpNeeded: 10, invuln: 0,
      upgrades: {}, wobble: 0,
    };
  }

  function reset() {
    player = newPlayer();
    state = {
      mode: "play", time: 0, wave: 1, waveTimer: 0, spawnTimer: 0, kills: 0,
      enemies: [], bullets: [], enemyBullets: [], drops: [], particles: [], pendingLevels: 0,
      cam: { x: player.x, y: player.y }, shake: 0,
    };
  }

  // ---------- Spawning ----------
  function spawnEnemy(type, x, y, scale = 1) {
    const t = ENEMIES[type];
    const hpScale = 1 + (state.wave - 1) * 0.18;
    if (x === undefined) {
      const ang = rand(0, Math.PI * 2);
      const d = Math.max(canvas.width, canvas.height) * 0.6 + rand(0, 200);
      x = clamp(player.x + Math.cos(ang) * d, 20, WORLD.w - 20);
      y = clamp(player.y + Math.sin(ang) * d, 20, WORLD.h - 20);
    }
    const hp = t.hp * hpScale * scale;
    state.enemies.push({
      type, x, y, r: t.r * Math.sqrt(scale), hp, maxHp: hp, speed: t.speed * rand(0.9, 1.1),
      dmg: t.dmg * (1 + (state.wave - 1) * 0.08), juice: t.juice * scale, color: t.color,
      ranged: t.ranged, splits: t.splits && scale >= 1, shootTimer: rand(1, 3), wobble: rand(0, 6), flash: 0,
    });
  }

  function pickEnemyType() {
    const avail = Object.keys(ENEMIES).filter((k) => ENEMIES[k].minWave <= state.wave);
    const weights = avail.map((k) => (k === "slime" ? 4 : k === "brute" ? 0.6 : 1.5));
    let r = rand(0, weights.reduce((a, b) => a + b, 0));
    for (let i = 0; i < avail.length; i++) { if ((r -= weights[i]) <= 0) return avail[i]; }
    return "slime";
  }

  // ---------- Combat ----------
  function shoot() {
    const sx = mouse.x - canvas.width / 2 + state.cam.x;
    const sy = mouse.y - canvas.height / 2 + state.cam.y;
    const base = Math.atan2(sy - player.y, sx - player.x);
    const spread = 0.18;
    for (let i = 0; i < player.shots; i++) {
      const a = base + (i - (player.shots - 1) / 2) * spread;
      const speed = 520;
      state.bullets.push({
        x: player.x + Math.cos(a) * player.r, y: player.y + Math.sin(a) * player.r,
        vx: Math.cos(a) * speed, vy: Math.sin(a) * speed,
        r: 5 + player.r * 0.12, dmg: player.dmg * player.dmgMult * (player.r / player.baseR) ** 0.5,
        pierce: player.pierce, life: 1.4, hit: new Set(),
      });
    }
  }

  function damageEnemy(e, amount) {
    e.hp -= amount;
    e.flash = 0.1;
    if (e.hp <= 0 && !e.dead) killEnemy(e);
  }

  function killEnemy(e) {
    e.dead = true;
    state.kills++;
    splat(e.x, e.y, e.color, 14);
    const drops = Math.max(1, Math.round(e.juice));
    for (let i = 0; i < drops; i++) {
      const a = rand(0, Math.PI * 2), s = rand(40, 160);
      state.drops.push({ x: e.x, y: e.y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, color: e.color, value: 1, age: 0 });
    }
    if (e.splits) {
      for (let i = 0; i < 2; i++) spawnEnemy(e.type, e.x + rand(-15, 15), e.y + rand(-15, 15), 0.45);
    }
  }

  function splat(x, y, color, n) {
    for (let i = 0; i < n; i++) {
      const a = rand(0, Math.PI * 2), s = rand(50, 250);
      state.particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, r: rand(2, 6), color, life: rand(0.3, 0.7) });
    }
  }

  function hurtPlayer(amount) {
    if (player.invuln > 0) return;
    player.hp -= amount;
    player.invuln = 0.5;
    state.shake = 8;
    splat(player.x, player.y, "#7dff9a", 8);
    if (player.hp <= 0) gameOver();
  }

  function absorb(drop) {
    const v = drop.value * player.juiceMult;
    player.juice += v;
    player.totalJuice += v;
    player.hp = Math.min(player.maxHp, player.hp + player.vamp);
    // Grow with total juice absorbed (diminishing returns so you don't fill the screen).
    player.r = player.baseR + Math.sqrt(player.totalJuice) * 1.6;
    while (player.juice >= player.xpNeeded) {
      player.juice -= player.xpNeeded;
      player.level++;
      player.xpNeeded = Math.floor(player.xpNeeded * 1.3 + 5);
      state.pendingLevels++;
    }
    if (state.pendingLevels > 0 && state.mode === "play") openLevelUp();
  }

  // ---------- Level up ----------
  let currentChoices = [];
  function openLevelUp() {
    const pool = UPGRADES.filter((u) => (player.upgrades[u.id] || 0) < u.max);
    currentChoices = [];
    while (currentChoices.length < 3 && pool.length) {
      currentChoices.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
    }
    if (!currentChoices.length) { state.pendingLevels = 0; return; }
    state.mode = "levelup";
    const box = $("choices");
    box.innerHTML = "";
    currentChoices.forEach((u, i) => {
      const el = document.createElement("div");
      el.className = "choice";
      el.innerHTML = `<div class="key">[${i + 1}]</div><div class="name">${u.name}</div><div class="desc">${u.desc}</div><div class="lvl">Lv ${(player.upgrades[u.id] || 0)} → ${(player.upgrades[u.id] || 0) + 1}</div>`;
      el.onclick = () => pickUpgrade(i);
      box.appendChild(el);
    });
    $("levelup").classList.remove("hidden");
  }

  function pickUpgrade(i) {
    const u = currentChoices[i];
    if (!u || state.mode !== "levelup") return;
    u.apply(player);
    player.upgrades[u.id] = (player.upgrades[u.id] || 0) + 1;
    player.hp = Math.min(player.hp, player.maxHp);
    state.pendingLevels--;
    $("levelup").classList.add("hidden");
    state.mode = "play";
    if (state.pendingLevels > 0) openLevelUp();
  }

  function gameOver() {
    state.mode = "over";
    const t = Math.floor(state.time);
    $("final-stats").innerHTML =
      `Survived: ${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}<br>` +
      `Wave reached: ${state.wave}<br>Blobs squished: ${state.kills}<br>` +
      `Level: ${player.level}<br>Juice slurped: ${Math.floor(player.totalJuice)}`;
    $("gameover").classList.remove("hidden");
  }

  // ---------- Update ----------
  function update(dt) {
    state.time += dt;

    // Waves: every 30s difficulty goes up.
    state.waveTimer += dt;
    if (state.waveTimer > 30) { state.waveTimer = 0; state.wave++; }
    state.spawnTimer -= dt;
    const maxEnemies = 15 + state.wave * 6;
    if (state.spawnTimer <= 0 && state.enemies.length < maxEnemies) {
      const batch = 1 + Math.floor(state.wave / 2);
      for (let i = 0; i < batch; i++) spawnEnemy(pickEnemyType());
      state.spawnTimer = Math.max(0.35, 1.6 - state.wave * 0.1);
    }

    // Player movement. Bigger = slightly slower.
    let mx = 0, my = 0;
    if (keys["w"] || keys["arrowup"]) my--;
    if (keys["s"] || keys["arrowdown"]) my++;
    if (keys["a"] || keys["arrowleft"]) mx--;
    if (keys["d"] || keys["arrowright"]) mx++;
    const len = Math.hypot(mx, my) || 1;
    const spd = player.speed * player.speedMult * Math.max(0.6, 1 - (player.r - player.baseR) / 300);
    player.x = clamp(player.x + (mx / len) * spd * dt, player.r, WORLD.w - player.r);
    player.y = clamp(player.y + (my / len) * spd * dt, player.r, WORLD.h - player.r);
    player.wobble += dt * (mx || my ? 10 : 3);
    player.invuln -= dt;
    player.hp = Math.min(player.maxHp, player.hp + player.regen * dt);

    player.fireTimer -= dt;
    if ((mouse.down || keys[" "]) && player.fireTimer <= 0) { shoot(); player.fireTimer = player.fireDelay; }

    // Bullets
    for (const b of state.bullets) {
      b.x += b.vx * dt; b.y += b.vy * dt; b.life -= dt;
      for (const e of state.enemies) {
        if (e.dead || b.hit.has(e) || dist(b, e) > b.r + e.r) continue;
        b.hit.add(e);
        damageEnemy(e, b.dmg);
        splat(b.x, b.y, "#7dff9a", 3);
        if (player.splash > 0) {
          for (const o of state.enemies) {
            if (o !== e && !o.dead && dist(o, b) < 60 + o.r) damageEnemy(o, b.dmg * player.splash);
          }
        }
        if (b.pierce-- <= 0) { b.life = 0; break; }
      }
    }
    state.bullets = state.bullets.filter((b) => b.life > 0);

    // Enemies
    for (const e of state.enemies) {
      if (e.dead) continue;
      const dx = player.x - e.x, dy = player.y - e.y, d = Math.hypot(dx, dy) || 1;
      let dirX = dx / d, dirY = dy / d;
      if (e.ranged && d < 260) { dirX = -dirX; dirY = -dirY; } // spitters keep distance
      e.x += dirX * e.speed * dt; e.y += dirY * e.speed * dt;
      e.wobble += dt * 6; e.flash -= dt;

      if (e.ranged) {
        e.shootTimer -= dt;
        if (e.shootTimer <= 0 && d < 500) {
          e.shootTimer = rand(1.8, 3);
          state.enemyBullets.push({ x: e.x, y: e.y, vx: (dx / d) * 260, vy: (dy / d) * 260, r: 7, dmg: e.dmg, life: 3 });
        }
      }
      if (d < e.r + player.r) {
        hurtPlayer(e.dmg);
        if (player.aura > 0) damageEnemy(e, player.aura * dt);
        // push apart
        const overlap = e.r + player.r - d;
        e.x -= (dx / d) * overlap; e.y -= (dy / d) * overlap;
      } else if (player.aura > 0 && d < e.r + player.r + 25) {
        damageEnemy(e, player.aura * dt);
      }
    }
    // Simple separation so enemies don't stack.
    for (let i = 0; i < state.enemies.length; i++) {
      const a = state.enemies[i];
      for (let j = i + 1; j < state.enemies.length; j++) {
        const b = state.enemies[j];
        const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
        const min = a.r + b.r;
        if (d > 0 && d < min) {
          const push = (min - d) / 2;
          a.x -= (dx / d) * push; a.y -= (dy / d) * push;
          b.x += (dx / d) * push; b.y += (dy / d) * push;
        }
      }
    }
    state.enemies = state.enemies.filter((e) => !e.dead);

    // Enemy bullets
    for (const b of state.enemyBullets) {
      b.x += b.vx * dt; b.y += b.vy * dt; b.life -= dt;
      if (dist(b, player) < b.r + player.r) { hurtPlayer(b.dmg); b.life = 0; }
    }
    state.enemyBullets = state.enemyBullets.filter((b) => b.life > 0);

    // Juice drops
    for (const j of state.drops) {
      j.age += dt;
      j.vx *= 0.9; j.vy *= 0.9;
      const d = dist(j, player);
      if (j.age > 0.3 && d < player.magnet + player.r) {
        const pull = 600 * (1 - d / (player.magnet + player.r + 1)) + 150;
        j.vx += ((player.x - j.x) / d) * pull * dt * 10;
        j.vy += ((player.y - j.y) / d) * pull * dt * 10;
      }
      j.x += j.vx * dt; j.y += j.vy * dt;
      if (d < player.r) { j.taken = true; absorb(j); }
    }
    state.drops = state.drops.filter((j) => !j.taken);

    // Particles
    for (const p of state.particles) { p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.92; p.vy *= 0.92; p.life -= dt; }
    state.particles = state.particles.filter((p) => p.life > 0);

    // Camera
    state.cam.x += (player.x - state.cam.x) * Math.min(1, dt * 8);
    state.cam.y += (player.y - state.cam.y) * Math.min(1, dt * 8);
    state.shake *= 0.85;
  }

  // ---------- Draw ----------
  function drawBlob(x, y, r, color, wobble, flash, eyesToward) {
    ctx.save();
    ctx.translate(x, y);
    ctx.beginPath();
    const pts = 16;
    for (let i = 0; i <= pts; i++) {
      const a = (i / pts) * Math.PI * 2;
      const rr = r * (1 + Math.sin(a * 3 + wobble) * 0.06 + Math.cos(a * 2 - wobble * 1.3) * 0.04);
      const px = Math.cos(a) * rr, py = Math.sin(a) * rr;
      i ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = flash > 0 ? "#fff" : color;
    ctx.fill();
    ctx.lineWidth = 2; ctx.strokeStyle = "#0006"; ctx.stroke();
    // shine
    ctx.beginPath(); ctx.ellipse(-r * 0.35, -r * 0.4, r * 0.25, r * 0.15, -0.5, 0, Math.PI * 2);
    ctx.fillStyle = "#fff6"; ctx.fill();
    // eyes
    const ea = eyesToward !== undefined ? eyesToward : 0;
    const ex = Math.cos(ea) * r * 0.25, ey = Math.sin(ea) * r * 0.25;
    for (const s of [-1, 1]) {
      const ox = ex + s * r * 0.28, oy = ey - r * 0.1;
      ctx.beginPath(); ctx.arc(ox, oy, r * 0.18, 0, Math.PI * 2); ctx.fillStyle = "#fff"; ctx.fill();
      ctx.beginPath(); ctx.arc(ox + Math.cos(ea) * r * 0.06, oy + Math.sin(ea) * r * 0.06, r * 0.09, 0, Math.PI * 2);
      ctx.fillStyle = "#111"; ctx.fill();
    }
    ctx.restore();
  }

  function draw() {
    ctx.fillStyle = "#16201a";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (!state) return;

    ctx.save();
    const sx = (Math.random() - 0.5) * state.shake, sy = (Math.random() - 0.5) * state.shake;
    ctx.translate(canvas.width / 2 - state.cam.x + sx, canvas.height / 2 - state.cam.y + sy);

    // grid
    ctx.strokeStyle = "#ffffff0d"; ctx.lineWidth = 1;
    const g = 80;
    const x0 = Math.floor((state.cam.x - canvas.width / 2) / g) * g, y0 = Math.floor((state.cam.y - canvas.height / 2) / g) * g;
    for (let x = x0; x < state.cam.x + canvas.width / 2; x += g) { ctx.beginPath(); ctx.moveTo(x, y0); ctx.lineTo(x, y0 + canvas.height + g); ctx.stroke(); }
    for (let y = y0; y < state.cam.y + canvas.height / 2; y += g) { ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x0 + canvas.width + g, y); ctx.stroke(); }
    // world border
    ctx.strokeStyle = "#ff6b6b88"; ctx.lineWidth = 6; ctx.strokeRect(0, 0, WORLD.w, WORLD.h);

    for (const j of state.drops) {
      ctx.beginPath(); ctx.arc(j.x, j.y, 4, 0, Math.PI * 2); ctx.fillStyle = j.color; ctx.fill();
      ctx.beginPath(); ctx.arc(j.x - 1, j.y - 1, 1.5, 0, Math.PI * 2); ctx.fillStyle = "#fff9"; ctx.fill();
    }
    for (const p of state.particles) {
      ctx.globalAlpha = Math.max(0, p.life * 1.5);
      ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fillStyle = p.color; ctx.fill();
    }
    ctx.globalAlpha = 1;

    for (const e of state.enemies) {
      drawBlob(e.x, e.y, e.r, e.color, e.wobble, e.flash, Math.atan2(player.y - e.y, player.x - e.x));
      if (e.hp < e.maxHp) {
        ctx.fillStyle = "#0008"; ctx.fillRect(e.x - e.r, e.y - e.r - 10, e.r * 2, 4);
        ctx.fillStyle = "#ff6b6b"; ctx.fillRect(e.x - e.r, e.y - e.r - 10, e.r * 2 * (e.hp / e.maxHp), 4);
      }
    }

    if (player.aura > 0) {
      ctx.beginPath(); ctx.arc(player.x, player.y, player.r + 25, 0, Math.PI * 2);
      ctx.fillStyle = "#7dff9a18"; ctx.fill();
    }
    const aim = Math.atan2(mouse.y - canvas.height / 2 + state.cam.y - player.y, mouse.x - canvas.width / 2 + state.cam.x - player.x);
    if (!(player.invuln > 0 && Math.floor(state.time * 20) % 2)) {
      drawBlob(player.x, player.y, player.r, "#7dff9a", player.wobble, 0, aim);
    }

    for (const b of state.bullets) {
      ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2); ctx.fillStyle = "#b5ffc5"; ctx.fill();
    }
    for (const b of state.enemyBullets) {
      ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2); ctx.fillStyle = "#d6a8ff"; ctx.fill();
      ctx.strokeStyle = "#5a2d8a"; ctx.lineWidth = 2; ctx.stroke();
    }
    ctx.restore();

    if (state.mode === "paused") {
      ctx.fillStyle = "#0008"; ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = "#fff"; ctx.font = "bold 48px Trebuchet MS"; ctx.textAlign = "center";
      ctx.fillText("PAUSED", canvas.width / 2, canvas.height / 2);
    }
    updateHud();
  }

  function updateHud() {
    $("hp-fill").style.width = `${clamp(player.hp / player.maxHp, 0, 1) * 100}%`;
    $("hp-text").textContent = `HP ${Math.ceil(Math.max(0, player.hp))} / ${player.maxHp}`;
    $("xp-fill").style.width = `${(player.juice / player.xpNeeded) * 100}%`;
    $("xp-text").textContent = `Lv ${player.level}  —  Juice ${Math.floor(player.juice)} / ${player.xpNeeded}`;
    const t = Math.floor(state.time);
    $("stats").innerHTML = `Wave ${state.wave} &middot; ${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}<br>Squished: ${state.kills} &middot; Size: ${Math.round(player.r)}`;
  }

  // ---------- Loop ----------
  let last = performance.now();
  function loop(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (state && state.mode === "play") update(dt);
    draw();
    requestAnimationFrame(loop);
  }

  function start() {
    $("title").classList.add("hidden");
    $("gameover").classList.add("hidden");
    $("levelup").classList.add("hidden");
    reset();
  }
  $("start-btn").onclick = start;
  $("restart-btn").onclick = start;

  // Expose for debugging/testing in the browser console.
  window.blobRogue = { get state() { return state; }, get player() { return player; } };

  requestAnimationFrame(loop);
})();
