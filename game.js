// Blob Rogue 3D - squish blobs, slurp juice, get big.
// Loaded as a classic script (so double-clicking index.html works) that pulls Three.js from a CDN.
const THREE_URL = "https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js";

// The single-file build (blob-rogue.html) embeds Three.js in a text script so it works offline.
const inlinedThree = document.getElementById("three-src");
const threeSource = inlinedThree
  ? URL.createObjectURL(new Blob([inlinedThree.textContent], { type: "text/javascript" }))
  : THREE_URL;

import(threeSource).then((THREE) => {
  const canvas = document.getElementById("game");
  const $ = (id) => document.getElementById(id);

  const WORLD = { w: 3000, h: 3000 };
  const rand = (a, b) => a + Math.random() * (b - a);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  // Game logic runs on a 2D plane (x, y); the 3D scene maps that to (x, height, y).

  // ---------- Input ----------
  const keys = {};
  const mouse = { nx: 0, ny: 0, down: false };
  addEventListener("keydown", (e) => {
    keys[e.key.toLowerCase()] = true;
    if (state && state.mode === "levelup" && ["1", "2", "3"].includes(e.key)) pickUpgrade(+e.key - 1);
    if (e.key.toLowerCase() === "p" && state && (state.mode === "play" || state.mode === "paused")) {
      state.mode = state.mode === "play" ? "paused" : "play";
      $("paused").classList.toggle("hidden", state.mode !== "paused");
    }
    if (e.key === " ") e.preventDefault();
  });
  addEventListener("keyup", (e) => (keys[e.key.toLowerCase()] = false));
  canvas.addEventListener("mousemove", (e) => {
    mouse.nx = (e.clientX / innerWidth) * 2 - 1;
    mouse.ny = -(e.clientY / innerHeight) * 2 + 1;
  });
  canvas.addEventListener("mousedown", () => (mouse.down = true));
  addEventListener("mouseup", () => (mouse.down = false));

  // ---------- Three.js setup ----------
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#16201a");
  scene.fog = new THREE.Fog("#16201a", 900, 2200);

  const camera = new THREE.PerspectiveCamera(50, 1, 1, 6000);

  scene.add(new THREE.HemisphereLight("#d8ffe0", "#203020", 1.4));
  const sun = new THREE.DirectionalLight("#ffffff", 2.2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -900, right: 900, top: 900, bottom: -900, near: 10, far: 2000 });
  scene.add(sun, sun.target);

  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(WORLD.w, WORLD.h),
    new THREE.MeshStandardMaterial({ color: "#1f3326", roughness: 0.95 })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(WORLD.w / 2, 0, WORLD.h / 2);
  ground.receiveShadow = true;
  scene.add(ground);

  const grid = new THREE.GridHelper(WORLD.w, WORLD.w / 80, "#2c4a36", "#2c4a36");
  grid.position.set(WORLD.w / 2, 0.5, WORLD.h / 2);
  scene.add(grid);

  const wallMat = new THREE.MeshStandardMaterial({ color: "#ff6b6b", transparent: true, opacity: 0.5 });
  for (const [x, z, w, d] of [
    [WORLD.w / 2, 0, WORLD.w, 12], [WORLD.w / 2, WORLD.h, WORLD.w, 12],
    [0, WORLD.h / 2, 12, WORLD.h], [WORLD.w, WORLD.h / 2, 12, WORLD.h],
  ]) {
    const wall = new THREE.Mesh(new THREE.BoxGeometry(w, 30, d), wallMat);
    wall.position.set(x, 15, z);
    scene.add(wall);
  }

  function resize() {
    renderer.setSize(innerWidth, innerHeight, false);
    canvas.style.width = innerWidth + "px";
    canvas.style.height = innerHeight + "px";
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
  }
  addEventListener("resize", resize);
  resize();

  // ---------- Blob meshes ----------
  const sphereGeo = new THREE.SphereGeometry(1, 32, 24);
  const eyeWhiteMat = new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.3 });
  const pupilMat = new THREE.MeshStandardMaterial({ color: "#111111", roughness: 0.2 });

  // Unit-size blob facing +X; scaled by radius. Body is a squashed sphere sitting on the ground.
  function makeBlob(color) {
    const group = new THREE.Group();
    const mat = new THREE.MeshPhysicalMaterial({
      color, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.15, emissive: "#000000",
    });
    const body = new THREE.Mesh(sphereGeo, mat);
    body.castShadow = true;
    body.position.y = 0.8;
    group.add(body);
    for (const s of [-1, 1]) {
      const eye = new THREE.Mesh(sphereGeo, eyeWhiteMat);
      eye.scale.setScalar(0.22);
      eye.position.set(0.72, 1.15, s * 0.32);
      const pupil = new THREE.Mesh(sphereGeo, pupilMat);
      pupil.scale.setScalar(0.11);
      pupil.position.set(0.9, 1.17, s * 0.32);
      group.add(eye, pupil);
    }
    scene.add(group);
    return { group, body, mat };
  }

  function poseBlob(m, x, y, r, wobble, faceAngle) {
    m.group.position.set(x, 0, y);
    m.group.scale.setScalar(r);
    m.group.rotation.y = -faceAngle;
    m.body.scale.set(1 + Math.sin(wobble) * 0.07, 0.8 + Math.cos(wobble * 1.3) * 0.07, 1 + Math.cos(wobble) * 0.07);
  }

  function removeBlob(m) {
    scene.remove(m.group);
    m.mat.dispose();
  }

  // HP bars are sprites so they always face the camera.
  function makeHpBar() {
    const bg = new THREE.Sprite(new THREE.SpriteMaterial({ color: "#000000", opacity: 0.6, transparent: true, depthTest: false }));
    const fg = new THREE.Sprite(new THREE.SpriteMaterial({ color: "#ff6b6b", depthTest: false }));
    bg.center.set(0, 0.5); fg.center.set(0, 0.5);
    bg.renderOrder = 10; fg.renderOrder = 11;
    bg.visible = fg.visible = false;
    scene.add(bg, fg);
    return { bg, fg };
  }

  // ---------- Instanced pools for many small things ----------
  const dummy = new THREE.Object3D();
  const tmpColor = new THREE.Color();
  function makePool(mat, max, shadow = false) {
    const mesh = new THREE.InstancedMesh(sphereGeo, mat, max);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.castShadow = shadow;
    mesh.count = 0;
    mesh.setColorAt(0, tmpColor.set("#ffffff"));
    scene.add(mesh);
    return mesh;
  }
  function fillPool(pool, items, place) {
    let i = 0;
    const max = pool.instanceMatrix.count;
    for (const it of items) {
      if (i >= max) break;
      place(it, dummy, tmpColor);
      dummy.updateMatrix();
      pool.setMatrixAt(i, dummy.matrix);
      pool.setColorAt(i, tmpColor);
      i++;
    }
    pool.count = i;
    pool.instanceMatrix.needsUpdate = true;
    pool.instanceColor.needsUpdate = true;
  }
  const dropPool = makePool(new THREE.MeshStandardMaterial({ roughness: 0.2, emissive: "#222222" }), 1500, true);
  const particlePool = makePool(new THREE.MeshStandardMaterial({ roughness: 0.4 }), 2000);
  const bulletPool = makePool(new THREE.MeshStandardMaterial({ emissive: "#3a8a4a", roughness: 0.2 }), 600, true);
  const enemyBulletPool = makePool(new THREE.MeshStandardMaterial({ emissive: "#5a2d8a", roughness: 0.2 }), 400, true);

  const auraRing = new THREE.Mesh(
    new THREE.RingGeometry(0.8, 1, 48),
    new THREE.MeshBasicMaterial({ color: "#7dff9a", transparent: true, opacity: 0.25, side: THREE.DoubleSide })
  );
  auraRing.rotation.x = -Math.PI / 2;
  auraRing.position.y = 1;
  scene.add(auraRing);

  const playerMesh = makeBlob("#7dff9a");

  // ---------- Aim (mouse ray onto the ground) ----------
  const raycaster = new THREE.Raycaster();
  const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const aimPoint = new THREE.Vector3();
  const aim = { x: 0, y: 0 };
  function updateAim() {
    raycaster.setFromCamera({ x: mouse.nx, y: mouse.ny }, camera);
    if (raycaster.ray.intersectPlane(groundPlane, aimPoint)) { aim.x = aimPoint.x; aim.y = aimPoint.z; }
  }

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
    if (state) for (const e of state.enemies) destroyEnemy(e);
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
      const d = 950 + rand(0, 250);
      x = clamp(player.x + Math.cos(ang) * d, 20, WORLD.w - 20);
      y = clamp(player.y + Math.sin(ang) * d, 20, WORLD.h - 20);
    }
    const hp = t.hp * hpScale * scale;
    state.enemies.push({
      type, x, y, r: t.r * Math.sqrt(scale), hp, maxHp: hp, speed: t.speed * rand(0.9, 1.1),
      dmg: t.dmg * (1 + (state.wave - 1) * 0.08), juice: t.juice * scale, color: t.color,
      ranged: t.ranged, splits: t.splits && scale >= 1, shootTimer: rand(1, 3), wobble: rand(0, 6), flash: 0,
      mesh: makeBlob(t.color), hpBar: makeHpBar(),
    });
  }

  function destroyEnemy(e) {
    removeBlob(e.mesh);
    for (const s of [e.hpBar.bg, e.hpBar.fg]) { scene.remove(s); s.material.dispose(); }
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
    const base = Math.atan2(aim.y - player.y, aim.x - player.x);
    const spread = 0.18;
    for (let i = 0; i < player.shots; i++) {
      const a = base + (i - (player.shots - 1) / 2) * spread;
      const speed = 520;
      state.bullets.push({
        x: player.x + Math.cos(a) * player.r, y: player.y + Math.sin(a) * player.r,
        vx: Math.cos(a) * speed, vy: Math.sin(a) * speed,
        r: 5 + player.r * 0.12, dmg: player.dmg * player.dmgMult * (player.r / player.baseR) ** 0.5,
        pierce: player.pierce, life: 1.4, hit: new Set(), h: player.r * 0.8,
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
    splat(e.x, e.y, e.r, e.color, 18);
    const drops = Math.max(1, Math.round(e.juice));
    for (let i = 0; i < drops; i++) {
      const a = rand(0, Math.PI * 2), s = rand(40, 160);
      state.drops.push({ x: e.x, y: e.y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, color: e.color, value: 1, age: 0, h: e.r, vh: rand(150, 300) });
    }
    if (e.splits) {
      for (let i = 0; i < 2; i++) spawnEnemy(e.type, e.x + rand(-15, 15), e.y + rand(-15, 15), 0.45);
    }
  }

  function splat(x, y, h, color, n) {
    for (let i = 0; i < n; i++) {
      const a = rand(0, Math.PI * 2), s = rand(50, 250);
      state.particles.push({ x, y, h, vx: Math.cos(a) * s, vy: Math.sin(a) * s, vh: rand(100, 350), r: rand(2, 6), color, life: rand(0.5, 0.9) });
    }
  }

  function hurtPlayer(amount) {
    if (player.invuln > 0) return;
    player.hp -= amount;
    player.invuln = 0.5;
    state.shake = 12;
    splat(player.x, player.y, player.r, "#7dff9a", 10);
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
  const GRAVITY = 900;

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

    updateAim();
    player.fireTimer -= dt;
    if ((mouse.down || keys[" "]) && player.fireTimer <= 0) { shoot(); player.fireTimer = player.fireDelay; }

    // Bullets
    for (const b of state.bullets) {
      b.x += b.vx * dt; b.y += b.vy * dt; b.life -= dt;
      for (const e of state.enemies) {
        if (e.dead || b.hit.has(e) || dist(b, e) > b.r + e.r) continue;
        b.hit.add(e);
        damageEnemy(e, b.dmg);
        splat(b.x, b.y, b.h, "#7dff9a", 4);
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
      e.x = clamp(e.x + dirX * e.speed * dt, e.r, WORLD.w - e.r);
      e.y = clamp(e.y + dirY * e.speed * dt, e.r, WORLD.h - e.r);
      e.wobble += dt * 6; e.flash -= dt;

      if (e.ranged) {
        e.shootTimer -= dt;
        if (e.shootTimer <= 0 && d < 500) {
          e.shootTimer = rand(1.8, 3);
          state.enemyBullets.push({ x: e.x, y: e.y, vx: (dx / d) * 260, vy: (dy / d) * 260, r: 7, dmg: e.dmg, life: 3, h: e.r * 0.8 });
        }
      }
      if (d < e.r + player.r) {
        hurtPlayer(e.dmg);
        if (player.aura > 0) damageEnemy(e, player.aura * dt);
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
    for (const e of state.enemies) if (e.dead) destroyEnemy(e);
    state.enemies = state.enemies.filter((e) => !e.dead);

    // Enemy bullets
    for (const b of state.enemyBullets) {
      b.x += b.vx * dt; b.y += b.vy * dt; b.life -= dt;
      if (dist(b, player) < b.r + player.r) { hurtPlayer(b.dmg); b.life = 0; }
    }
    state.enemyBullets = state.enemyBullets.filter((b) => b.life > 0);

    // Juice drops: pop up, fall, bounce, then get pulled into the player.
    for (const j of state.drops) {
      j.age += dt;
      j.vx *= 0.9; j.vy *= 0.9;
      j.vh -= GRAVITY * dt; j.h += j.vh * dt;
      if (j.h < 5) { j.h = 5; j.vh = Math.abs(j.vh) * 0.4; }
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
    for (const p of state.particles) {
      p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.94; p.vy *= 0.94;
      p.vh -= GRAVITY * dt; p.h = Math.max(p.r * 0.3, p.h + p.vh * dt);
      p.life -= dt;
    }
    state.particles = state.particles.filter((p) => p.life > 0);

    // Camera target
    state.cam.x += (player.x - state.cam.x) * Math.min(1, dt * 8);
    state.cam.y += (player.y - state.cam.y) * Math.min(1, dt * 8);
    state.shake *= 0.85;
  }

  // ---------- Render ----------
  function positionCamera() {
    const zoom = 1 + (player.r - player.baseR) / 70; // zoom out as you grow
    const sx = (Math.random() - 0.5) * state.shake, sz = (Math.random() - 0.5) * state.shake;
    camera.position.set(state.cam.x + sx, 620 * zoom, state.cam.y + 430 * zoom + sz);
    camera.lookAt(state.cam.x + sx, 0, state.cam.y + sz);
    scene.fog.near = 900 * zoom; scene.fog.far = 2200 * zoom;
    sun.position.set(state.cam.x + 300, 800, state.cam.y + 200);
    sun.target.position.set(state.cam.x, 0, state.cam.y);
  }

  function render() {
    if (state) {
      positionCamera();

      const aimAngle = Math.atan2(aim.y - player.y, aim.x - player.x);
      poseBlob(playerMesh, player.x, player.y, player.r, player.wobble, aimAngle);
      playerMesh.group.visible = !(player.invuln > 0 && Math.floor(state.time * 20) % 2);

      auraRing.visible = player.aura > 0;
      auraRing.position.x = player.x; auraRing.position.z = player.y;
      auraRing.scale.setScalar(player.r + 25);

      for (const e of state.enemies) {
        poseBlob(e.mesh, e.x, e.y, e.r, e.wobble, Math.atan2(player.y - e.y, player.x - e.x));
        e.mesh.mat.emissive.set(e.flash > 0 ? "#ffffff" : "#000000");
        const show = e.hp < e.maxHp;
        const { bg, fg } = e.hpBar;
        bg.visible = fg.visible = show;
        if (show) {
          const w = e.r * 2, top = e.r * 1.9 + 12;
          bg.position.set(e.x - e.r, top, e.y); bg.scale.set(w, 5, 1);
          fg.position.set(e.x - e.r, top, e.y); fg.scale.set(w * clamp(e.hp / e.maxHp, 0, 1), 5, 1);
        }
      }

      fillPool(dropPool, state.drops, (j, o, c) => { o.position.set(j.x, j.h, j.y); o.scale.setScalar(5); c.set(j.color); });
      fillPool(particlePool, state.particles, (p, o, c) => { o.position.set(p.x, p.h, p.y); o.scale.setScalar(p.r * clamp(p.life * 2, 0, 1)); c.set(p.color); });
      fillPool(bulletPool, state.bullets, (b, o, c) => { o.position.set(b.x, b.h, b.y); o.scale.setScalar(b.r); c.set("#b5ffc5"); });
      fillPool(enemyBulletPool, state.enemyBullets, (b, o, c) => { o.position.set(b.x, b.h, b.y); o.scale.setScalar(b.r); c.set("#d6a8ff"); });

      updateHud();
    } else {
      // Title screen: slowly orbit the arena.
      const t = performance.now() / 4000;
      camera.position.set(WORLD.w / 2 + Math.cos(t) * 500, 400, WORLD.h / 2 + Math.sin(t) * 500);
      camera.lookAt(WORLD.w / 2, 0, WORLD.h / 2);
      poseBlob(playerMesh, WORLD.w / 2, WORLD.h / 2, 40, performance.now() / 300, t + Math.PI);
      sun.position.set(WORLD.w / 2 + 300, 800, WORLD.h / 2 + 200);
      sun.target.position.set(WORLD.w / 2, 0, WORLD.h / 2);
    }
    renderer.render(scene, camera);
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
    render();
    requestAnimationFrame(loop);
  }

  function start() {
    for (const id of ["title", "gameover", "levelup", "paused"]) $(id).classList.add("hidden");
    reset();
  }
  $("start-btn").onclick = start;
  $("restart-btn").onclick = start;
  $("start-btn").disabled = false;
  $("start-btn").textContent = "Start";

  // Expose for debugging in the browser console.
  window.blobRogue = {
    get state() { return state; },
    get player() { return player; },
    worldToScreen(x, y) {
      const v = new THREE.Vector3(x, 0, y).project(camera);
      return { x: (v.x + 1) / 2 * innerWidth, y: (1 - v.y) / 2 * innerHeight };
    },
  };

  requestAnimationFrame(loop);
}).catch((err) => {
  console.error(err);
  const btn = document.getElementById("start-btn");
  btn.textContent = "Couldn't load 3D engine (check internet)";
});
