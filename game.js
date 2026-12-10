// Bloblike - a squishy 3D blob roguelike. Squish blobs, slurp their juice, get big.
// Loaded as a classic script (so double-clicking index.html works) that pulls Three.js from a CDN.
const THREE_URL = "https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js";
// The single-file build (bloblike.html) embeds Three.js in a text script so it works offline.
const inlinedThree = document.getElementById("three-src");
const threeSource = inlinedThree
  ? URL.createObjectURL(new Blob([inlinedThree.textContent], { type: "text/javascript" }))
  : THREE_URL;

import(threeSource).then((THREE) => {
  const canvas = document.getElementById("game");
  const $ = (id) => document.getElementById(id);

  const rand = (a, b) => a + Math.random() * (b - a);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const dist3 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
  // Game logic: (x, y) is the ground plane and z is height. Three.js maps that to (x, z, y).

  function mulberry32(seed) {
    return () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ---------- Input ----------
  const keys = {};
  const mouse = { nx: 0, ny: 0, down: false };
  let jumpBuffer = 0;
  const abilityPress = {};
  addEventListener("keydown", (e) => {
    const k = e.key.toLowerCase();
    keys[k] = true;
    if (ABILITY_KEYS[k] && !e.repeat) abilityPress[ABILITY_KEYS[k]] = true;
    if (state && state.mode === "levelup" && ["1", "2", "3"].includes(e.key)) pickUpgrade(+e.key - 1);
    if (k === "escape" && !$("settings").classList.contains("hidden")) closeSettings();
    else if (k === "p") togglePause();
    if (k === " " && !e.repeat) jumpBuffer = 0.15;
    if ([" ", "arrowup", "arrowdown", "arrowleft", "arrowright"].includes(k)) e.preventDefault();
  });
  addEventListener("keyup", (e) => (keys[e.key.toLowerCase()] = false));
  addEventListener("blur", () => { for (const k in keys) keys[k] = false; mouse.down = false; });
  canvas.addEventListener("mousemove", (e) => {
    mouse.nx = (e.clientX / innerWidth) * 2 - 1;
    mouse.ny = -(e.clientY / innerHeight) * 2 + 1;
  });
  canvas.addEventListener("mousedown", () => (mouse.down = true));
  addEventListener("mouseup", () => (mouse.down = false));

  // ---------- Video settings (saved in the browser; they only change how things look, never gameplay) ----------
  const VIDEO_PRESETS = {
    low: { res: 0.67, shadows: "off", blobs: "low", grass: "low", aa: false },
    medium: { res: 0.85, shadows: "low", blobs: "medium", grass: "medium", aa: true },
    high: { res: 1, shadows: "high", blobs: "high", grass: "high", aa: true },
  };
  const VIDEO_OPTIONS = {
    res: { name: "Resolution", opts: [[0.5, "50%"], [0.67, "67%"], [0.85, "85%"], [1, "100%"]] },
    shadows: { name: "Shadows", opts: [["off", "Off"], ["low", "Low"], ["high", "High"]] },
    blobs: { name: "Blob detail", opts: [["low", "Low"], ["medium", "Medium"], ["high", "High"]] },
    grass: { name: "Grass & flowers", opts: [["off", "Off"], ["low", "Low"], ["medium", "Medium"], ["high", "High"]] },
    aa: { name: "Smooth edges", opts: [[false, "Off"], [true, "On"]] },
    fps: { name: "Show FPS", opts: [[false, "Off"], [true, "On"]] },
  };
  const video = { ...VIDEO_PRESETS.high, fps: true };
  try {
    const saved = JSON.parse(localStorage.getItem("bloblike-video")) || {};
    for (const k in VIDEO_OPTIONS) if (VIDEO_OPTIONS[k].opts.some(([v]) => v === saved[k])) video[k] = saved[k];
  } catch {}
  const GRASS_FRAC = { off: 0, low: 0.3, medium: 0.6, high: 1 };

  // ---------- Renderer / scene ----------
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: video.aa });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2) * video.res);
  renderer.shadowMap.enabled = video.shadows !== "off";
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const HAZE = "#cde7ef";
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(HAZE);
  scene.fog = new THREE.Fog(HAZE, 1500, 3500);
  const camera = new THREE.PerspectiveCamera(50, 1, 1, 15000);

  scene.add(new THREE.HemisphereLight("#e6f6ff", "#4a6b35", 1.3));
  const sun = new THREE.DirectionalLight("#fff3dc", 2.4);
  sun.castShadow = video.shadows !== "off";
  sun.shadow.mapSize.setScalar(video.shadows === "low" ? 1024 : 2048);
  sun.shadow.bias = -0.0005;
  Object.assign(sun.shadow.camera, { left: -1100, right: 1100, top: 1100, bottom: -1100, near: 10, far: 3000 });
  scene.add(sun, sun.target);

  function resize() {
    renderer.setSize(innerWidth, innerHeight, false);
    canvas.style.width = innerWidth + "px";
    canvas.style.height = innerHeight + "px";
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
  }
  addEventListener("resize", resize);
  resize();

  const dummy = new THREE.Object3D();
  const tmpColor = new THREE.Color();
  // Parsing a colour string is slow, and the same few colours get set thousands of times a frame.
  const _colCache = new Map();
  function setCol(c, s) {
    let v = _colCache.get(s);
    if (v === undefined) _colCache.set(s, (v = new THREE.Color(s)));
    return c.copy(v);
  }
  const tmpVec = new THREE.Vector3();
  // The world is infinite: the player starts at (0, 0) and terrain is generated in chunks around them.
  const CX = 0, CY = 0;

  // ---------- Background: sky and clouds (they follow the camera so they're always far away) ----------
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(12000, 32, 16),
    new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: { top: { value: new THREE.Color("#3f8fdc") }, bottom: { value: new THREE.Color(HAZE) } },
      vertexShader: `
        varying vec3 vDir;
        void main() { vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `
        uniform vec3 top; uniform vec3 bottom; varying vec3 vDir;
        void main() {
          gl_FragColor = vec4(mix(bottom, top, smoothstep(0.0, 0.45, vDir.y)), 1.0);
          #include <colorspace_fragment>
        }`,
    })
  );
  sky.frustumCulled = false;
  // Drawn after the solid things (it's behind all of them), so hidden sky pixels are skipped.
  sky.renderOrder = 1;
  scene.add(sky);

  const backdrop = new THREE.Group();
  scene.add(backdrop);
  const bgRng = mulberry32(7);
  const cloudMat = new THREE.MeshStandardMaterial({ color: "#ffffff", emissive: "#dfeaf0", emissiveIntensity: 0.5, flatShading: true, fog: false });
  const cloudGeo = new THREE.IcosahedronGeometry(1, 1);
  const clouds = [];
  for (let i = 0; i < 18; i++) {
    const g = new THREE.Group();
    for (let j = 0, n = 4 + Math.floor(bgRng() * 4); j < n; j++) {
      const puff = new THREE.Mesh(cloudGeo, cloudMat);
      const s = 140 + bgRng() * 160;
      puff.scale.set(s, s * 0.6, s);
      puff.position.set((j - n / 2) * 150 + bgRng() * 60, bgRng() * 60, bgRng() * 120);
      g.add(puff);
    }
    const a = bgRng() * Math.PI * 2, R = 1500 + bgRng() * 4500;
    g.position.set(Math.cos(a) * R, 1600 + bgRng() * 800, Math.sin(a) * R);
    backdrop.add(g);
    clouds.push(g);
  }

  // ---------- Ground: one big grass plane that follows the camera ----------
  function makeGrassTexture() {
    const c = document.createElement("canvas");
    c.width = c.height = 256;
    const g = c.getContext("2d");
    g.fillStyle = "#4f8f3a";
    g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 3500; i++) {
      const x = Math.random() * 256, y = Math.random() * 256;
      g.strokeStyle = `hsl(${95 + Math.random() * 25}, 50%, ${30 + Math.random() * 22}%)`;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + rand(-2, 2), y - rand(3, 8)); g.stroke();
    }
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  }
  const GRASS_TILE = 160, GROUND_TILES = 90;
  const grassTex = makeGrassTexture();
  grassTex.repeat.set(GROUND_TILES, GROUND_TILES);
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(GRASS_TILE * GROUND_TILES, GRASS_TILE * GROUND_TILES),
    new THREE.MeshStandardMaterial({ map: grassTex, roughness: 0.95 })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  // Snapping to whole texture tiles keeps the grass locked to the world as the plane moves.
  function followGround(x, y) {
    ground.position.set(Math.round(x / GRASS_TILE) * GRASS_TILE, 0, Math.round(y / GRASS_TILE) * GRASS_TILE);
    backdrop.position.set(x, 0, y);
  }

  // ---------- Procedurally generated chunks ----------
  // Obstacles are solid 3D shapes: a footprint (circle {r} or box {hw, hh}) extruded up to height h.
  // Blobs whose bottom is above the top roll over them, and big blobs can climb onto them.
  const CHUNK = 1000, MAX_REACH = 260;
  const chunks = new Map();
  const chunkKey = (cx, cy) => (cx + 32768) * 65536 + (cy + 32768);
  let worldSeed = 1;

  const solidLayer = { cast: true, receive: true };
  const LAYERS = {
    rock: { geo: new THREE.DodecahedronGeometry(1, 0), mat: new THREE.MeshStandardMaterial({ flatShading: true, roughness: 0.9 }), ...solidLayer },
    wall: { geo: new THREE.BoxGeometry(1, 1, 1), mat: new THREE.MeshStandardMaterial({ color: "#a39887", roughness: 0.95 }), ...solidLayer },
    stem: { geo: new THREE.CylinderGeometry(0.22, 0.3, 1, 10), mat: new THREE.MeshStandardMaterial({ color: "#f1e6cf", roughness: 0.8 }), ...solidLayer },
    cap: { geo: new THREE.SphereGeometry(1, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2), mat: new THREE.MeshStandardMaterial({ roughness: 0.5 }), ...solidLayer },
    dot: { geo: new THREE.SphereGeometry(1, 8, 6), mat: new THREE.MeshStandardMaterial({ roughness: 0.6 }), cast: false, receive: true },
    crystal: { geo: new THREE.ConeGeometry(1, 1, 6), mat: new THREE.MeshStandardMaterial({ emissive: "#1b6f8a", roughness: 0.1, metalness: 0.2, flatShading: true }), ...solidLayer },
    tuft: { geo: new THREE.ConeGeometry(4, 18, 4).translate(0, 9, 0), mat: new THREE.MeshStandardMaterial({ flatShading: true }), cast: false, receive: false },
    flower: { geo: new THREE.SphereGeometry(5, 6, 4).translate(0, 6, 0), mat: new THREE.MeshStandardMaterial({ emissive: "#222222" }), cast: false, receive: false },
  };
  // Each chunk gets its own instanced meshes with a tight bounding sphere, so three.js skips
  // chunks that are off screen (and outside the sun's shadow area) instead of drawing the whole map.
  const _chunkBox = new THREE.Box3(), _partBox = new THREE.Box3(), _partSph = new THREE.Sphere(), _instM = new THREE.Matrix4();
  function buildChunkMeshes(chunk) {
    chunk.meshes = {};
    for (const name in chunk.inst) {
      const L = LAYERS[name], d = chunk.inst[name];
      if (!d.n) continue;
      const mesh = new THREE.InstancedMesh(L.geo, L.mat, d.n);
      mesh.instanceMatrix = new THREE.InstancedBufferAttribute(d.m, 16);
      mesh.instanceColor = new THREE.InstancedBufferAttribute(d.c, 3);
      mesh.castShadow = L.cast; mesh.receiveShadow = L.receive;
      chunkMeshBounds(mesh, L.geo, d);
      scene.add(mesh);
      chunk.meshes[name] = mesh;
    }
    setDecorCount(chunk);
  }
  // Grass tufts and flowers are only decoration: lower settings draw fewer of them (they're
  // scattered at random, so the first ones are an even spread across the chunk).
  function setDecorCount(chunk) {
    for (const name of ["tuft", "flower"]) {
      const m = chunk.meshes[name];
      if (!m) continue;
      m.count = Math.round(chunk.inst[name].n * GRASS_FRAC[video.grass]);
      m.visible = m.count > 0;
    }
  }
  // Bounds of the pieces that are still there (melted ones have all-zero matrices).
  function chunkMeshBounds(mesh, geo, d) {
    if (!geo.boundingSphere) geo.computeBoundingSphere();
    _chunkBox.makeEmpty();
    for (let i = 0; i < d.n; i++) {
      if (d.m[i * 16 + 15] === 0) continue;
      _partSph.copy(geo.boundingSphere).applyMatrix4(_instM.fromArray(d.m, i * 16));
      _chunkBox.union(_partSph.getBoundingBox(_partBox));
    }
    mesh.boundingSphere = mesh.boundingSphere || new THREE.Sphere();
    if (_chunkBox.isEmpty()) mesh.boundingSphere.set(new THREE.Vector3(), 0);
    else _chunkBox.getBoundingSphere(mesh.boundingSphere);
  }
  function disposeChunkMeshes(chunk) {
    for (const name in chunk.meshes || {}) { const m = chunk.meshes[name]; scene.remove(m); m.dispose(); }
    chunk.meshes = {};
  }

  // Big regions share a biome so the world has distinct areas to explore.
  const BIOMES = [
    { name: "meadow",  walls: 0.3, rocks: 2,   boulders: 0.1, mush: 1,   crystals: 0.3, tufts: 300, flowers: 150, grass: [0.24, 0.34] },
    { name: "rocky",   walls: 2.2, rocks: 8,   boulders: 0.9, mush: 0.4, crystals: 0.6, tufts: 160, flowers: 15,  grass: [0.18, 0.26] },
    { name: "grove",   walls: 0.2, rocks: 1.5, boulders: 0.2, mush: 7,   crystals: 0.4, tufts: 280, flowers: 60,  grass: [0.26, 0.36], bigMush: true },
    { name: "crystal", walls: 0.6, rocks: 3,   boulders: 0.4, mush: 0.4, crystals: 6,   tufts: 200, flowers: 40,  grass: [0.3, 0.42] },
  ];
  const hash2 = (a, b, s) => mulberry32((Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(s, 83492791)) | 0)();

  const biomeOf = (cx, cy) => BIOMES[Math.floor(hash2(Math.floor(cx / 3), Math.floor(cy / 3), worldSeed) * BIOMES.length)];
  const biomeAt = (x, y) => { const n = biomeOf(Math.floor(x / CHUNK), Math.floor(y / CHUNK)).name; return n[0].toUpperCase() + n.slice(1); };

  function genChunk(cx, cy) {
    const rng = mulberry32((Math.imul(cx, 73856093) ^ Math.imul(cy, 19349663) ^ worldSeed) | 0);
    const R = (a, b) => a + rng() * (b - a);
    const count = (v) => Math.floor(v) + (rng() < v % 1 ? 1 : 0);
    const biome = biomeOf(cx, cy);
    const x0 = cx * CHUNK, y0 = cy * CHUNK;
    const obs = [], placed = [], raw = {};
    let parts = [];
    // Rocks, mushrooms, crystals and walls all get the same fields in the same order (one shape in V8).
    const addObs = (src) => {
      const o = { x: src.x, y: src.y, solid: src.solid, bouncy: src.bouncy, shR: src.shR, flowR: src.flowR, hw: src.hw, hh: src.hh,
        parts, cx, cy, id: `${cx},${cy},${obs.length}`, h: 0, reach: 0, melt: 0 };
      parts = [];
      o.h = Math.max(...o.solid.map((p) => p.top));
      o.reach = Math.max(...o.solid.map((p) => Math.max(o.x - p.x0, p.x1 - o.x, o.y - p.y0, p.y1 - o.y))) + 1;
      obs.push(o);
    };
    // Hitbox matching the piece just placed with put(): the real faces of its (convex) mesh.
    const hullHere = (layer) => hullFromGeo(LAYERS[layer].geo, dummy.matrix);

    const put = (layer, color, px, py, pz, sx, sy, sz, rx = 0, ry = 0, rz = 0) => {
      dummy.position.set(px, py, pz);
      dummy.rotation.set(rx, ry, rz);
      dummy.scale.set(sx, sy, sz);
      dummy.updateMatrix();
      const d = (raw[layer] ||= { m: [], c: [] });
      parts.push([layer, d.c.length / 3]);
      d.m.push(...dummy.matrix.elements);
      tmpColor.set(color);
      d.c.push(tmpColor.r, tmpColor.g, tmpColor.b);
    };
    function tryPlace(r, build) {
      for (let t = 0; t < 30; t++) {
        const x = R(x0 + r + 30, x0 + CHUNK - r - 30), y = R(y0 + r + 30, y0 + CHUNK - r - 30);
        if (Math.hypot(x - CX, y - CY) < r + 320) continue; // keep the start area clear
        if (!placed.every((p) => Math.hypot(p.x - x, p.y - y) > p.r + r + 80)) continue;
        placed.push({ x, y, r });
        build(x, y);
        return;
      }
    }
    const rockColors = ["#8b8f8a", "#7d8580", "#9a9b93"];
    function addRock(x, y, r) {
      const sy = R(0.55, 0.9);
      put("rock", rockColors[Math.floor(R(0, 3))], x, r * 0.25, y, r, r * sy, r, R(0, 0.4), R(0, 6), R(0, 0.4));
      addObs({ x, y, solid: [hullHere("rock")], shR: r * 0.7, flowR: r * 0.92 });
    }
    function addMushroom(x, y, capR) {
      const stemH = capR * 0.9, capY = stemH * 0.92;
      put("stem", "#ffffff", x, stemH / 2, y, capR, stemH, capR);
      const stem = hullHere("stem");
      put("cap", ["#e74c3c", "#9b59b6", "#e67e22"][Math.floor(R(0, 3))], x, capY, y, capR, capR * 0.6, capR);
      for (let i = 0; i < 6; i++) {
        const a = R(0, Math.PI * 2), t = R(0.3, 1.1), s = capR * 0.1;
        put("dot", "#ffffff", x + Math.sin(t) * Math.cos(a) * capR * 0.97, capY + Math.cos(t) * capR * 0.58, y + Math.sin(t) * Math.sin(a) * capR * 0.97, s, s, s);
      }
      const cap = { type: "dome", x, y, cz: capY, rx: capR, rz: capR * 0.6, top: capY + capR * 0.6, bouncy: true,
        x0: x - capR, x1: x + capR, y0: y - capR, y1: y + capR };
      addObs({ x, y, solid: [stem, cap], bouncy: true, shR: capR * 0.27, flowR: capR * 0.3 });
    }
    function addCrystal(x, y, r) {
      const solid = [];
      for (let i = 0; i < 4; i++) {
        const h = r * R(1.2, 2.6), w = r * R(0.25, 0.4);
        put("crystal", "#7fe7ff", x + R(-r, r) * 0.4, h / 2 - 4, y + R(-r, r) * 0.4, w, h, w, R(-0.35, 0.35), R(0, 6), R(-0.35, 0.35));
        solid.push(hullHere("crystal"));
      }
      addObs({ x, y, solid, shR: r * 0.6, flowR: r * 0.8 });
    }
    function addWall(x, y, w, d) {
      const h = R(50, 90);
      put("wall", "#ffffff", x, h / 2, y, w, h, d);
      addObs({ x, y, solid: [hullHere("wall")], hw: w / 2, hh: d / 2 });
    }

    for (let i = count(biome.boulders); i--;) { const r = R(120, 200); tryPlace(r, (x, y) => addRock(x, y, r)); }
    for (let i = count(biome.walls); i--;) {
      const len = R(220, 420), horiz = rng() < 0.5;
      tryPlace(len / 2, (x, y) => addWall(x, y, horiz ? len : 40, horiz ? 40 : len));
    }
    for (let i = count(biome.mush); i--;) { const r = biome.bigMush ? R(40, 110) : R(40, 65); tryPlace(r, (x, y) => addMushroom(x, y, r)); }
    for (let i = count(biome.crystals); i--;) { const r = R(28, 50); tryPlace(r, (x, y) => addCrystal(x, y, r)); }
    for (let i = count(biome.rocks); i--;) { const r = R(25, 90); tryPlace(r, (x, y) => addRock(x, y, r)); }

    parts = [];
    for (let i = 0; i < biome.tufts; i++) {
      const s = R(0.7, 1.5);
      put("tuft", tmpColor.setHSL(R(...biome.grass), 0.55, R(0.25, 0.4)).getHexString().padStart(7, "#"), x0 + R(0, CHUNK), 0, y0 + R(0, CHUNK), s, s, s, 0, R(0, 6), 0);
    }
    const petals = ["#ffffff", "#ffd93d", "#ff8fc7", "#b9a4ff"];
    for (let i = 0; i < biome.flowers; i++) {
      const s = R(0.7, 1.2);
      put("flower", petals[Math.floor(R(0, 4))], x0 + R(0, CHUNK), 0, y0 + R(0, CHUNK), s, s, s);
    }

    const inst = {};
    for (const k in raw) inst[k] = { m: new Float32Array(raw[k].m), c: new Float32Array(raw[k].c), n: raw[k].c.length / 3 };
    const chunk = { cx, cy, obstacles: obs, inst, biome: biome.name };
    for (const o of [...obs]) if (dissolved.has(o.id)) removeObstacle(chunk, o);
    return chunk;
  }

  // Obstacles melted by Acid Skin stay gone, even when their chunk is unloaded and rebuilt.
  const dissolved = new Set();
  function removeObstacle(chunk, o) {
    for (const [layer, i] of o.parts) {
      chunk.inst[layer].m.fill(0, i * 16, i * 16 + 16);
      const mesh = chunk.meshes && chunk.meshes[layer];
      if (mesh) mesh.instanceMatrix.needsUpdate = true;
    }
    chunk.obstacles.splice(chunk.obstacles.indexOf(o), 1);
  }
  function dissolveObstacle(o) {
    const chunk = chunks.get(chunkKey(o.cx, o.cy));
    if (!chunk || !chunk.obstacles.includes(o)) return;
    dissolved.add(o.id);
    removeObstacle(chunk, o);
  }

  // Load chunks near (x, y) and unload far ones. `budget` limits how many new chunks are built per call.
  function updateChunks(x, y, radius, budget = 3) {
    const ccx = Math.floor(x / CHUNK), ccy = Math.floor(y / CHUNK), n = Math.ceil(radius / CHUNK);
    const want = [];
    for (let cx = ccx - n; cx <= ccx + n; cx++) {
      for (let cy = ccy - n; cy <= ccy + n; cy++) {
        const d = Math.hypot((cx + 0.5) * CHUNK - x, (cy + 0.5) * CHUNK - y);
        if (d < radius + CHUNK * 0.71 && !chunks.has(chunkKey(cx, cy))) want.push([d, cx, cy]);
      }
    }
    want.sort((a, b) => a[0] - b[0]);
    for (const [, cx, cy] of want.slice(0, budget)) {
      const c = genChunk(cx, cy);
      buildChunkMeshes(c);
      chunks.set(chunkKey(cx, cy), c);
    }
    for (const [k, c] of chunks) {
      if (Math.hypot((c.cx + 0.5) * CHUNK - x, (c.cy + 0.5) * CHUNK - y) > radius + CHUNK * 1.8) { disposeChunkMeshes(c); chunks.delete(k); }
    }
  }

  function resetWorld(seed) {
    worldSeed = seed;
    for (const c of chunks.values()) disposeChunkMeshes(c);
    chunks.clear();
    dissolved.clear();
    updateChunks(CX, CY, 3000, Infinity);
  }

  // Obstacles whose bounds come within `pad` of (x, y). Returns a shared array: use it before calling again.
  const nearBuf = [];
  function obstaclesNear(x, y, pad) {
    nearBuf.length = 0;
    const m = pad + MAX_REACH;
    const x1 = Math.floor((x + m) / CHUNK), y1 = Math.floor((y + m) / CHUNK);
    for (let cx = Math.floor((x - m) / CHUNK); cx <= x1; cx++) {
      for (let cy = Math.floor((y - m) / CHUNK); cy <= y1; cy++) {
        const c = chunks.get(chunkKey(cx, cy));
        if (c) for (const o of c.obstacles) if (near(o, x, y, pad)) nearBuf.push(o);
      }
    }
    return nearBuf;
  }

  // ---------- Obstacle hitboxes ----------
  // Every obstacle is made of solid parts that match what you see: convex hulls built from the
  // actual meshes (angled rock faces, tapered stems, crystal spikes, walls) and domes for mushroom caps.
  // Coordinates are game space: (x, y) on the ground, z up.
  const hv = new THREE.Vector3();
  function hullFromGeo(geo, matrix) {
    const pos = geo.attributes.position, pts = [];
    for (let i = 0; i < pos.count; i++) { hv.fromBufferAttribute(pos, i).applyMatrix4(matrix); pts.push([hv.x, hv.z, hv.y]); }
    const c = [0, 0, 0];
    for (const p of pts) { c[0] += p[0] / pts.length; c[1] += p[1] / pts.length; c[2] += p[2] / pts.length; }
    const planes = [], idx = geo.index ? geo.index.array : pts.map((_, i) => i);
    const addPlane = (nx, ny, nz, d) => {
      for (let i = 0; i < planes.length; i += 4) if (planes[i] * nx + planes[i + 1] * ny + planes[i + 2] * nz > 0.9995) return;
      planes.push(nx, ny, nz, d);
    };
    for (let t = 0; t < idx.length; t += 3) {
      const a = pts[idx[t]], b = pts[idx[t + 1]], q = pts[idx[t + 2]];
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = q[0] - a[0], vy = q[1] - a[1], vz = q[2] - a[2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const L = Math.hypot(nx, ny, nz);
      if (L < 1e-6) continue;
      nx /= L; ny /= L; nz /= L;
      let d = nx * a[0] + ny * a[1] + nz * a[2];
      if (nx * c[0] + ny * c[1] + nz * c[2] > d) { nx = -nx; ny = -ny; nz = -nz; d = -d; }
      addPlane(nx, ny, nz, d);
    }
    const lo = [0, 1, 2].map((k) => Math.min(...pts.map((p) => p[k]))), hi = [0, 1, 2].map((k) => Math.max(...pts.map((p) => p[k])));
    // Bounding-box planes keep the hitbox from poking out past sharp tips and corners.
    planes.push(1, 0, 0, hi[0], -1, 0, 0, -lo[0], 0, 1, 0, hi[1], 0, -1, 0, -lo[1], 0, 0, 1, hi[2], 0, 0, -1, -lo[2]);
    return { type: "hull", planes, top: hi[2], x0: lo[0], x1: hi[0], y0: lo[1], y1: hi[1] };
  }

  // Signed distance from a point to one solid part, plus the outward surface normal there.
  // The answer goes in a reused object (read it before the next call): physics and steering call
  // this thousands of times a frame, and a new object each time was a lot of garbage to clean up.
  const _psA = { d: 0, nx: 0, ny: 0, nz: 0 }, _psBest = { d: 0, nx: 0, ny: 0, nz: 0 };
  const setSurf = (out, d, nx, ny, nz) => { out.d = d; out.nx = nx; out.ny = ny; out.nz = nz; return out; };
  function partSurface(p, x, y, z, out = _psA) {
    if (p.type === "hull") {
      const P = p.planes;
      let best = -Infinity, bi = 0;
      for (let i = 0; i < P.length; i += 4) {
        const v = P[i] * x + P[i + 1] * y + P[i + 2] * z - P[i + 3];
        if (v > best) { best = v; bi = i; }
      }
      return setSurf(out, best, P[bi], P[bi + 1], P[bi + 2]);
    }
    // Dome: the top half of a squashed sphere with a flat underside.
    const dx = x - p.x, dy = y - p.y, dz = z - p.cz, L = Math.hypot(dx, dy) || 1e-6;
    const below = -dz;
    if (below > 0 && L > p.rx) {
      const dr = L - p.rx, D = Math.hypot(dr, below);
      return setSurf(out, D, (dx / L) * dr / D, (dy / L) * dr / D, -below / D);
    }
    const rx2 = p.rx * p.rx, rz2 = p.rz * p.rz;
    const k0 = Math.hypot(L / p.rx, dz / p.rz), gx = dx / rx2, gy = dy / rx2, gz = dz / rz2, k1 = Math.hypot(gx, gy, gz) || 1e-6;
    const e = (k0 * (k0 - 1)) / k1;
    if (below > e) return setSurf(out, below, 0, 0, -1);
    return setSurf(out, e, gx / k1, gy / k1, gz / k1);
  }
  // Sphere-trace every skin ray against one solid part (see skinLimits): step forward by the
  // distance to the surface until we touch it. This runs ~a million times a second in big fights,
  // so the distance math is written out inline (no calls, Math.sqrt rather than Math.hypot, inputs
  // in a shared typed array): passing those numbers around made a lot of garbage, and the pauses
  // to clean it up were stutters. It only shapes the goo's looks, never gameplay.
  const _ray = new Float64Array(4); // blob center x, y, z and radius
  function marchHull(P, D, n, M) {
    const cx = _ray[0], cy = _ray[1], cz = _ray[2], r = _ray[3], reach = r * 1.8, np = P.length;
    let d0 = -Infinity;
    for (let j = 0; j < np; j += 4) { const v = P[j] * cx + P[j + 1] * cy + P[j + 2] * cz - P[j + 3]; if (v > d0) d0 = v; }
    if (d0 > reach || d0 < 0) return; // (center inside it: can't tell which way is out, so skip)
    for (let i = 0; i < n; i++) {
      const dx = D[i * 3], dy = D[i * 3 + 1], dz = D[i * 3 + 2], lim = M[i] * r;
      let t = 0, d = d0;
      for (let k = 0; k < 10 && t < lim; k++) {
        if (d < 0.75) break;
        t += d;
        const x = cx + dx * t, y = cy + dy * t, z = cz + dz * t;
        d = -Infinity;
        for (let j = 0; j < np; j += 4) { const v = P[j] * x + P[j + 1] * y + P[j + 2] * z - P[j + 3]; if (v > d) d = v; }
      }
      if (t < lim && d < 0.75) M[i] = Math.max(0.2, t / r);
    }
  }
  // Same for a dome: the top half of a squashed sphere with a flat underside (as in partSurface).
  function marchDome(p, D, n, M) {
    const cx = _ray[0], cy = _ray[1], cz = _ray[2], r = _ray[3], reach = r * 1.8;
    const px = p.x, py = p.y, pz = p.cz, rx = p.rx, rz = p.rz, rx2 = rx * rx, rz2 = rz * rz;
    let d0;
    {
      const dx = cx - px, dy = cy - py, dz = cz - pz, L = Math.sqrt(dx * dx + dy * dy) || 1e-6, below = -dz;
      if (below > 0 && L > rx) { const dr = L - rx; d0 = Math.sqrt(dr * dr + below * below); }
      else {
        const ux = L / rx, uz = dz / rz, gx = dx / rx2, gy = dy / rx2, gz = dz / rz2;
        const k0 = Math.sqrt(ux * ux + uz * uz), k1 = Math.sqrt(gx * gx + gy * gy + gz * gz) || 1e-6, e = (k0 * (k0 - 1)) / k1;
        d0 = below > e ? below : e;
      }
    }
    if (d0 > reach || d0 < 0) return;
    for (let i = 0; i < n; i++) {
      const rdx = D[i * 3], rdy = D[i * 3 + 1], rdz = D[i * 3 + 2], lim = M[i] * r;
      let t = 0, d = d0;
      for (let k = 0; k < 10 && t < lim; k++) {
        if (d < 0.75) break;
        t += d;
        const dx = cx + rdx * t - px, dy = cy + rdy * t - py, dz = cz + rdz * t - pz, L = Math.sqrt(dx * dx + dy * dy) || 1e-6, below = -dz;
        if (below > 0 && L > rx) { const dr = L - rx; d = Math.sqrt(dr * dr + below * below); }
        else {
          const ux = L / rx, uz = dz / rz, gx = dx / rx2, gy = dy / rx2, gz = dz / rz2;
          const k0 = Math.sqrt(ux * ux + uz * uz), k1 = Math.sqrt(gx * gx + gy * gy + gz * gz) || 1e-6, e = (k0 * (k0 - 1)) / k1;
          d = below > e ? below : e;
        }
      }
      if (t < lim && d < 0.75) M[i] = Math.max(0.2, t / r);
    }
  }
  // Height of a part's top surface straight above (x, y), or -Infinity if (x, y) isn't under it.
  function partTop(p, x, y) {
    if (p.type === "hull") {
      const P = p.planes;
      let hiZ = Infinity, loZ = -Infinity;
      for (let i = 0; i < P.length; i += 4) {
        const nz = P[i + 2], r = P[i + 3] - P[i] * x - P[i + 1] * y;
        if (nz > 1e-4) hiZ = Math.min(hiZ, r / nz);
        else if (nz < -1e-4) loZ = Math.max(loZ, r / nz);
        else if (r < 0) return -Infinity;
      }
      return hiZ > loZ ? hiZ : -Infinity;
    }
    const q = Math.hypot(x - p.x, y - p.y) / p.rx;
    return q < 1 ? p.cz + p.rz * Math.sqrt(1 - q * q) : -Infinity;
  }
  // Closest part of an obstacle to a 3D point (a reused object, like partSurface).
  function obstacleSurface3(o, x, y, z) {
    let found = false;
    for (const p of o.solid) {
      const s = partSurface(p, x, y, z, _psA);
      if (!found || s.d < _psBest.d) { setSurf(_psBest, s.d, s.nx, s.ny, s.nz); found = true; }
    }
    return found ? _psBest : null;
  }
  // Same, but only the sideways direction (for steering and bouncing goo off things).
  function sideSurface(o, x, y, z, vx = 1, vy = 0) {
    const s = obstacleSurface3(o, x, y, z), L = Math.hypot(s.nx, s.ny);
    if (L < 0.2) { const v = Math.hypot(vx, vy) || 1; return { d: s.d, nx: -vx / v, ny: -vy / v }; }
    return { d: s.d, nx: s.nx / L, ny: s.ny / L };
  }
  const near = (o, x, y, pad) => Math.abs(o.x - x) < o.reach + pad && Math.abs(o.y - y) < o.reach + pad;
  // Big enough blobs (with `flow` set) ooze through small rocks, crystals and mushroom stems
  // instead of bumping into them. `flowR` is the thin part the goo wraps around; walls and
  // boulders have none, or are too wide, so they stay solid.
  const FLOW_MIN_R = 40, FLOW_RATIO = 0.55;
  // Mushroom caps stay solid from above, so even huge blobs can still bounce on them.
  const onCapTop = (b, o) => o.bouncy && b.z - b.r > o.h - b.r * 0.3;
  const flowsThrough = (b, o) => b.flow && o.flowR > 0 && b.r >= FLOW_MIN_R && o.flowR < b.r * FLOW_RATIO && !onCapTop(b, o);
  // Is something at height z (with radius pad) blocked by an obstacle?
  const insideObstacle = (x, y, pad, z = 0) =>
    obstaclesNear(x, y, pad).some((o) => o.h > z - pad && obstacleSurface3(o, x, y, z).d < pad);
  // Height of the top of whatever is under (x, y) (0 for open ground).
  function groundHeight(x, y) {
    let top = 0;
    for (const o of obstaclesNear(x, y, 0)) for (const p of o.solid) top = Math.max(top, partTop(p, x, y));
    return top;
  }
  // Surface a projectile is touching, or null. Projectiles fly over anything lower than them.
  function bulletWall(b) {
    for (const o of obstaclesNear(b.x, b.y, b.r)) {
      if (o.h < b.h - b.r) continue;
      const s = sideSurface(o, b.x, b.y, b.h, b.vx, b.vy);
      if (s.d < b.r) return s;
    }
    return null;
  }

  // ---------- Squishy blob material ----------
  // The squish itself is simulated on the CPU (see "Soft-body skin"). The vertex shader only
  // handles big blobs oozing *through* small rocks and stems, wrapping the goo around them.
  const MAX_SOLIDS = 4;
  // Simple sky-over-grass reflection map so the glossy goo doesn't get black edges.
  const blobEnv = (() => {
    const envScene = new THREE.Scene();
    envScene.add(new THREE.Mesh(new THREE.SphereGeometry(10, 32, 16), new THREE.ShaderMaterial({
      side: THREE.BackSide,
      vertexShader: `varying vec3 vDir; void main() { vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `varying vec3 vDir; void main() {
        vec3 sky = mix(vec3(0.8, 0.9, 0.94), vec3(0.3, 0.56, 0.86), smoothstep(0.0, 0.6, vDir.y));
        gl_FragColor = vec4(mix(vec3(0.3, 0.5, 0.22), sky, smoothstep(-0.15, 0.05, vDir.y)), 1.0);
      }`,
    })));
    const pmrem = new THREE.PMREMGenerator(renderer);
    const tex = pmrem.fromScene(envScene, 0.02).texture;
    pmrem.dispose();
    return tex;
  })();
  const BLOB_OPACITY = 0.8;
  function makeSquishMaterial(color) {
    const mat = new THREE.MeshPhysicalMaterial({ color, transparent: true, opacity: BLOB_OPACITY, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.15, envMap: blobEnv, envMapIntensity: 0.6 });
    const u = {
      uSolidA: { value: Array.from({ length: MAX_SOLIDS }, () => new THREE.Vector4()) },
      uSolidB: { value: Array.from({ length: MAX_SOLIDS }, () => new THREE.Vector4()) },
      uSolidCount: { value: 0 },
      uCenter: { value: new THREE.Vector3() },
      uRadius: { value: 1 },
    };
    mat.userData.u = u;
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, u);
      sh.vertexShader = sh.vertexShader
        .replace("#include <common>", `#include <common>
uniform vec4 uSolidA[${MAX_SOLIDS}];
uniform vec4 uSolidB[${MAX_SOLIDS}];
uniform int uSolidCount;
// 2D distance to an obstacle footprint: a rounded box (center xz, half size, corner radius).
float solidSdf(vec2 p, vec4 A, vec4 B) {
  vec2 q = abs(p - A.xy) - A.zw;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - B.x;
}
uniform vec3 uCenter;
uniform float uRadius;`)
        .replace("#include <begin_vertex>", `#include <begin_vertex>
{
  vec3 wp = (modelMatrix * vec4(transformed, 1.0)).xyz;
  // Goo flows through obstacles: points that would end up inside a rock/stem/wall get pushed
  // smoothly out around its sides (wrapping it) or up over its top (draping), whichever is closer.
  for (int i = 0; i < ${MAX_SOLIDS}; i++) {
    if (i >= uSolidCount) break;
    vec4 A = uSolidA[i], B = uSolidB[i];
    float m = uRadius * 0.06, k = uRadius * 0.35;
    float d = solidSdf(wp.xz, A, B);
    float up = B.y + m - wp.y;
    if (d > m + k || up < -k) continue;
    vec2 e = vec2(0.5, 0.0);
    vec2 g = normalize(vec2(solidSdf(wp.xz + e.xy, A, B) - solidSdf(wp.xz - e.xy, A, B),
                            solidSdf(wp.xz + e.yx, A, B) - solidSdf(wp.xz - e.yx, A, B)) + 1e-6);
    float hs = clamp(0.5 + 0.5 * (m - d) / k, 0.0, 1.0);
    float sidePush = mix(d, m, hs) + k * hs * (1.0 - hs) - d;
    float hu = clamp(0.5 + 0.5 * up / k, 0.0, 1.0);
    float topPush = mix(-up, 0.0, hu) + k * hu * (1.0 - hu) + up;
    vec3 n;
    if (d < 0.0 && up < m - d) { wp.y += topPush * smoothstep(m + k, -k, d); n = vec3(0.0, 1.0, 0.0); }
    else {
      float w = 1.0 - smoothstep(-k * 0.5, k, -up);
      // The displaced goo squeezes sideways, so it streams around both sides of the obstacle.
      vec2 perp = vec2(-g.y, g.x);
      float side = dot(wp.xz - uCenter.xz, perp);
      wp.xz += (g + perp * sign(side) * 0.8) * sidePush * w;
      n = vec3(g.x, 0.25, g.y);
    }
    #ifndef FLAT_SHADED
    vNormal = normalize(mix(vNormal, (viewMatrix * vec4(normalize(n), 0.0)).xyz, clamp(sidePush / (uRadius * 0.4), 0.0, 0.6)));
    #endif
  }
  transformed = (inverse(modelMatrix) * vec4(wp, 1.0)).xyz;
}`);
    };
    mat.customProgramCacheKey = () => "squish-flow";
    return mat;
  }

  // Eyes, bullets, particles and drops are small on screen, so a lighter sphere looks the same.
  const sphereGeo = new THREE.SphereGeometry(1, 20, 14);
  const eyeWhiteMat = new THREE.MeshStandardMaterial({ color: "#ffffff", transparent: true, opacity: BLOB_OPACITY, roughness: 0.3 });
  const pupilMat = new THREE.MeshStandardMaterial({ color: "#111111", transparent: true, opacity: BLOB_OPACITY, roughness: 0.2 });

  // ---------- Soft-body skin ----------
  // Every blob's surface is a net of springy points. Each point sits along a fixed direction from
  // the blob's center at some distance `rho` (1 = round). Points are blocked by the real shapes
  // they touch (ground, angled rock faces, round mushroom caps, other blobs), so squishes take
  // the curved shape of whatever is pressing in. Springs pull each point back to round and drag
  // its neighbours along (smooth curves and ripples), the goo keeps its volume (what gets pushed
  // in bulges out elsewhere), and it lags behind when the blob speeds up, lands or hits things.
  // Directions are in game space (x, y on the ground, z up).
  const SKIN = {
    stiff: 100,     // pull back toward round
    tension: 700,   // surface tension: smooths out bends (but lets flat contact patches stay flat)
    damp: 3,        // how fast jiggles settle
    volume: 1.2,    // how fast squished-out goo bulges elsewhere
    inertia: 0.5,   // how much the goo lags behind accelerations (landing, launching, bumping)
    maxLag: 0.7,    // ...but never by more than this (in radii), or hard hits would cave it in
    minFree: 0.42,  // skin that isn't pressed by anything never sinks closer to the center than this
    step: 1 / 120,
  };
  function makeSkinTemplate(widthSegs, heightSegs) {
    const geo = new THREE.SphereGeometry(1, widthSegs, heightSegs);
    const pos = geo.attributes.position, map = new Int32Array(pos.count), ids = new Map(), dirs = [];
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      // (Rounded so the sphere's seam points, e.g. -0.0000 vs 0.0000, merge into one point.)
      const key = `${Math.round(x * 1e4)},${Math.round(y * 1e4)},${Math.round(z * 1e4)}`;
      if (!ids.has(key)) { ids.set(key, dirs.length / 3); dirs.push(x, z, y); } // three.js y-up -> game z-up
      map[i] = ids.get(key);
    }
    const n = dirs.length / 3, idx = geo.index.array, nbs = Array.from({ length: n }, () => new Set()), tris = [];
    for (let t = 0; t < idx.length; t += 3) {
      const a = map[idx[t]], b = map[idx[t + 1]], c = map[idx[t + 2]];
      if (a === b || b === c || a === c) continue;
      tris.push(a, b, c);
      nbs[a].add(b).add(c); nbs[b].add(a).add(c); nbs[c].add(a).add(b);
    }
    const nbStart = new Int32Array(n + 1), nbList = [];
    nbs.forEach((set, i) => { nbStart[i] = nbList.length; nbList.push(...set); });
    nbStart[n] = nbList.length;
    // Vertex rows bunch up near the poles of a UV sphere, so weight each point by its share of the surface.
    const w = new Float32Array(n);
    let sum = 0;
    for (let i = 0; i < n; i++) { w[i] = Math.max(0.03, Math.sqrt(1 - dirs[i * 3 + 2] ** 2)); sum += w[i]; }
    for (let i = 0; i < n; i++) w[i] /= sum;
    // Surface tension pulls each point toward the average of its neighbours. On a round blob that
    // average sits slightly inside, so remember that resting offset and only react to changes.
    const lap0 = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let x = 0, y = 0, z = 0;
      for (let k = nbStart[i]; k < nbStart[i + 1]; k++) { const j = nbList[k] * 3; x += dirs[j]; y += dirs[j + 1]; z += dirs[j + 2]; }
      const c = nbStart[i + 1] - nbStart[i];
      lap0[i] = (x * dirs[i * 3] + y * dirs[i * 3 + 1] + z * dirs[i * 3 + 2]) / c - 1;
    }
    // Precomputed for the surface-tension sums in stepSkin: the neighbours' average point along
    // direction i is sum(rho[j] * cw[k]) over its neighbours j, with cw = (dir_i . dir_j) / count.
    const D = new Float32Array(dirs), cw = new Float64Array(nbList.length), lapK = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const c = nbStart[i + 1] - nbStart[i];
      for (let k = nbStart[i]; k < nbStart[i + 1]; k++) {
        const j = nbList[k] * 3;
        cw[k] = (D[j] * D[i * 3] + D[j + 1] * D[i * 3 + 1] + D[j + 2] * D[i * 3 + 2]) / c;
      }
      lapK[i] = 1 + lap0[i];
    }
    return { geo, map, dirs: D, n, nbStart, nbList: new Int32Array(nbList), w, lap0, cw, lapK, tris: new Int32Array(tris) };
  }
  // Small blobs use a coarser net: it looks the same at their size and keeps big swarms cheap.
  const SKIN_FINE = makeSkinTemplate(30, 20), SKIN_COARSE = makeSkinTemplate(18, 12), SKIN_COARSE_R = 30;
  // Even coarser, only for the "Low" blob detail setting (about a third of the coarse net's points).
  const SKIN_LOW = makeSkinTemplate(12, 8);
  SKIN_LOW.eyeC = 0.75; // its points are further apart, so eyes blend from a wider patch (or they'd jump)
  const SKIN_TEMPLATES = [SKIN_LOW, SKIN_COARSE, SKIN_FINE];

  function makeSkin(T) {
    const geo = T.geo.clone();
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 2);
    return {
      T, geo, rho: new Float32Array(T.n).fill(1), vel: new Float32Array(T.n), max: new Float32Array(T.n),
      nrm: new Float32Array(T.n * 3), body: null, hidden: false, hiddenAt: 0, inf: 0, ax: 0, ay: 0, az: PHYS.gravity, pvx: 0, pvy: 0, pvz: 0, fresh: true,
      // The goo's center can slosh away from the physics ball's center (in radii): it sinks when
      // resting so the blob settles and spreads, and swings behind when the blob is shoved.
      ox: 0, oy: 0, oz: 0, ovx: 0, ovy: 0, ovz: 0, cx: 0, cy: 0, cz: 0,
    };
  }

  // How far (in radii) the ray from the blob's center along each skin direction can go before
  // it hits something solid. Capped at 2 (free).
  function skinLimits(S, b) {
    const T = S.T, D = T.dirs, n = T.n, M = S.max, r = b.r, cx = S.cx, cy = S.cy, cz = S.cz;
    for (let i = 0; i < n; i++) { const dz = D[i * 3 + 2]; M[i] = dz < -1e-4 ? Math.min(2, cz / (-dz * r)) : 2; }
    const reach = r * 1.8;
    _ray[0] = cx; _ray[1] = cy; _ray[2] = cz; _ray[3] = r;
    for (const o of obstaclesNear(cx, cy, reach)) {
      if (flowsThrough(b, o)) continue; // the shader wraps goo around these instead
      const solid = o.solid;
      for (let j = 0; j < solid.length; j++) {
        const part = solid[j];
        if (part.type === "hull") marchHull(part.planes, D, n, M);
        else marchDome(part, D, n, M);
      }
    }
    // Other blobs: the two goos meet at a shared curved wall, like soap bubbles. The smaller blob
    // has more pressure, so it bulges into the bigger one (which flattens more); equal blobs meet flat.
    for (const c of b.touching) {
      const os = c.o.skinS && !c.o.skinS.hidden ? c.o.skinS : null, o = c.o, ox = os ? os.cx : o.x, oy = os ? os.cy : o.y, oz = os ? os.cz : o.z;
      let nx = ox - cx, ny = oy - cy, nz = oz - cz;
      const dist = Math.hypot(nx, ny, nz);
      if (dist < 1e-3) continue;
      nx /= dist; ny /= dist; nz /= dist;
      const ext = (r - c.pen * (1 - c.share)) * dist / (r + o.r - c.pen); // how far our goo reaches toward them
      const kappa = 1 / r - 1 / o.r;
      if (Math.abs(kappa) * r < 0.03) {
        for (let i = 0; i < n; i++) {
          const dn = D[i * 3] * nx + D[i * 3 + 1] * ny + D[i * 3 + 2] * nz;
          if (dn > 1e-3) { const t = ext / dn / r; if (t < M[i]) M[i] = Math.max(0.2, t); }
        }
        continue;
      }
      const Rc = 1 / Math.abs(kappa), side = kappa > 0 ? -1 : 1; // wall's center: our side if we're smaller
      const qx = cx - (cx + nx * (ext + side * Rc)), qy = cy - (cy + ny * (ext + side * Rc)), qz = cz - (cz + nz * (ext + side * Rc));
      const cc = qx * qx + qy * qy + qz * qz - Rc * Rc;
      for (let i = 0; i < n; i++) {
        const bb = qx * D[i * 3] + qy * D[i * 3 + 1] + qz * D[i * 3 + 2], disc = bb * bb - cc;
        if (disc <= 0) continue;
        let t;
        if (kappa > 0) t = -bb + Math.sqrt(disc); // we're inside the wall's sphere: stop where the ray leaves it
        else if (bb < 0) t = -bb - Math.sqrt(disc); // we're outside it: stop where the ray hits it
        else continue;
        t /= r;
        if (t > 0 && t < M[i]) M[i] = Math.max(0.2, t);
      }
    }
  }

  function stepSkin(S, b, dt) {
    const T = S.T, D = T.dirs, n = T.n, rho = S.rho, vel = S.vel, M = S.max, W = T.w, nbS = T.nbStart, nbL = T.nbList, cw = T.cw, lapK = T.lapK;
    // What the goo "feels": the body's acceleration minus gravity. Resting on the ground that's
    // straight up (so it sags), while flying it's zero (no sag), and landings/bumps are big kicks.
    if (S.fresh) { S.pvx = b.vx; S.pvy = b.vy; S.pvz = b.vz; S.fresh = false; }
    const idt = 1 / Math.max(dt, 1e-3), g = PHYS.gravity;
    let ax = (b.vx - S.pvx) * idt, ay = (b.vy - S.pvy) * idt, az = (b.vz - S.pvz) * idt + g;
    S.pvx = b.vx; S.pvy = b.vy; S.pvz = b.vz;
    const aL = Math.hypot(ax, ay, az), aMax = g * 4;
    if (aL > aMax) { ax *= aMax / aL; ay *= aMax / aL; az *= aMax / aL; }
    const f = Math.min(1, dt * 25);
    S.ax += (ax - S.ax) * f; S.ay += (ay - S.ay) * f; S.az += (az - S.az) * f;
    // Slosh the goo's center: a damped spring pulled opposite to what the goo feels.
    const slosh = (1 - (b.sag || 0.66)) * 0.75 / g, sh = Math.min(dt, 1 / 20) / 4;
    for (let s = 0; s < 4; s++) {
      S.ovx += ((-S.ax * slosh - S.ox) * 55 - S.ovx * 7) * sh;
      S.ovy += ((-S.ay * slosh - S.oy) * 55 - S.ovy * 7) * sh;
      S.ovz += ((-S.az * slosh - S.oz) * 55 - S.ovz * 7) * sh;
      S.ox += S.ovx * sh; S.oy += S.ovy * sh; S.oz += S.ovz * sh;
    }
    const oL = Math.hypot(S.ox, S.oy, S.oz);
    if (oL > 0.45) { S.ox *= 0.45 / oL; S.oy *= 0.45 / oL; S.oz *= 0.45 / oL; }
    S.cx = b.x + S.ox * b.r; S.cy = b.y + S.oy * b.r;
    // Never let the center sink into whatever is underneath.
    const floor = groundHeight(S.cx, S.cy) + b.r * 0.3;
    S.cz = Math.max(b.z + S.oz * b.r, Math.min(b.z, floor));
    skinLimits(S, b);
    // A blob's "sag" (how flat it rests) sets how strongly gravity pulls its goo down.
    const lag = SKIN.inertia * SKIN.stiff * (1 - (b.sag || 0.66)) / 0.34 / g;
    let gx = S.ax * lag, gy = S.ay * lag, gz = S.az * lag;
    const gL = Math.hypot(gx, gy, gz), gMax = SKIN.maxLag * SKIN.stiff;
    if (gL > gMax) { gx *= gMax / gL; gy *= gMax / gL; gz *= gMax / gL; }
    // How hard gravity/acceleration pushes each point inward; the same for every substep.
    const push = _skinPush;
    for (let i = 0; i < n; i++) push[i] = D[i * 3] * gx + D[i * 3 + 1] * gy + D[i * 3 + 2] * gz;
    // (The -0.1 stops tiny frame-time jitter, e.g. 16.8ms at 60Hz, from adding a whole extra substep.)
    const steps = Math.max(1, Math.ceil(Math.min(dt, 1 / 20) / SKIN.step - 0.1)), h = Math.min(dt, 1 / 20) / steps;
    for (let s = 0; s < steps; s++) {
      let V = 0;
      for (let i = 0; i < n; i++) V += W[i] * rho[i] * rho[i] * rho[i];
      // Keep volume: a direct push plus a slow correction for what's left (too fast would pump).
      S.inf = clamp(S.inf + (1 - V) * SKIN.volume * h, -0.3, 0.9);
      const target = 1 + clamp(S.inf + (1 - V) * 0.3, -0.3, 1);
      for (let i = 0; i < n; i++) {
        // Surface tension: how far the neighbours' average point sits outward along this direction.
        let a = 0;
        for (let k = nbS[i]; k < nbS[i + 1]; k++) a += cw[k] * rho[nbL[k]];
        const bend = a - rho[i] * lapK[i];
        vel[i] += (SKIN.stiff * (target - rho[i]) + SKIN.tension * bend - SKIN.damp * vel[i] - push[i]) * h;
      }
      for (let i = 0; i < n; i++) {
        let p = rho[i] + vel[i] * h;
        // Pressing into something: stop there (goo doesn't bounce off, it spreads).
        if (p > M[i]) { p = M[i]; if (vel[i] > 0) vel[i] = 0; }
        if (p < 0.2) { p = 0.2; if (vel[i] < 0) vel[i] = 0; }
        rho[i] = p;
      }
      // Free goo never caves in toward the center and never folds inward into a groove: it can
      // be flat or bulge out, but only something pressing on it can dent it. Without this, big
      // jiggles ripple into creases that make the blob look split into separate lumps.
      for (let it = 0; it < 2; it++) {
        for (let i = 0; i < n; i++) {
          if (rho[i] >= M[i] - 1e-4) continue;
          let avg = 0;
          for (let k = nbS[i]; k < nbS[i + 1]; k++) avg += cw[k] * rho[nbL[k]];
          const lo = Math.min(M[i], Math.max(SKIN.minFree, avg));
          if (rho[i] < lo) { rho[i] = lo; if (vel[i] < 0) vel[i] = 0; }
        }
      }
    }
  }
  const _skinPush = new Float64Array(SKIN_FINE.n);

  // Write the simulated skin into the mesh (three.js space: y up), with smooth normals.
  function writeSkin(S) {
    const T = S.T, D = T.dirs, n = T.n, rho = S.rho, N = S.nrm, tris = T.tris, map = T.map;
    N.fill(0);
    for (let t = 0; t < tris.length; t += 3) {
      const a = tris[t], b = tris[t + 1], c = tris[t + 2];
      const ax = D[a * 3] * rho[a], ay = D[a * 3 + 2] * rho[a], az = D[a * 3 + 1] * rho[a];
      const ux = D[b * 3] * rho[b] - ax, uy = D[b * 3 + 2] * rho[b] - ay, uz = D[b * 3 + 1] * rho[b] - az;
      const vx = D[c * 3] * rho[c] - ax, vy = D[c * 3 + 2] * rho[c] - ay, vz = D[c * 3 + 1] * rho[c] - az;
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      N[a * 3] += nx; N[a * 3 + 1] += ny; N[a * 3 + 2] += nz;
      N[b * 3] += nx; N[b * 3 + 1] += ny; N[b * 3 + 2] += nz;
      N[c * 3] += nx; N[c * 3 + 1] += ny; N[c * 3 + 2] += nz;
    }
    // Normalize once per point (several mesh vertices can share a point along the sphere's seam).
    for (let k = 0; k < n * 3; k += 3) {
      const L = Math.sqrt(N[k] * N[k] + N[k + 1] * N[k + 1] + N[k + 2] * N[k + 2]) || 1;
      N[k] /= L; N[k + 1] /= L; N[k + 2] /= L;
    }
    const pos = S.geo.attributes.position.array, nor = S.geo.attributes.normal.array;
    for (let j = 0; j < map.length; j++) {
      const i = map[j], k = i * 3;
      pos[j * 3] = D[k] * rho[i]; pos[j * 3 + 1] = D[k + 2] * rho[i]; pos[j * 3 + 2] = D[k + 1] * rho[i];
      nor[j * 3] = N[k]; nor[j * 3 + 1] = N[k + 1]; nor[j * 3 + 2] = N[k + 2];
    }
    S.geo.attributes.position.needsUpdate = true;
    S.geo.attributes.normal.needsUpdate = true;
  }

  // Where the skin is along a direction (three.js space, unit blob): a smooth blend of the nearby
  // skin points, giving the surface point and its outward normal. Eyes are stuck on there.
  const _surf = { x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 1 };
  function skinSurface(S, x, y, z) {
    const D = S.T.dirs, rho = S.rho, N = S.nrm, n = S.T.n, c = S.T.eyeC || 0.85;
    let w = 0, r = 0, nx = 0, ny = 0, nz = 0;
    for (let i = 0; i < n; i++) {
      const k = i * 3, d = D[k] * x + D[k + 1] * z + D[k + 2] * y;
      if (d <= c) continue;
      const wi = (d - c) * (d - c);
      w += wi; r += rho[i] * wi;
      nx += N[k] * wi; ny += N[k + 1] * wi; nz += N[k + 2] * wi;
    }
    r = w > 0 ? r / w : 1;
    const L = Math.hypot(nx, ny, nz);
    _surf.x = x * r; _surf.y = y * r; _surf.z = z * r;
    if (L > 0) { _surf.nx = nx / L; _surf.ny = ny / L; _surf.nz = nz / L; } else { _surf.nx = x; _surf.ny = y; _surf.nz = z; }
    return _surf;
  }

  // Unit-size blob centered on its group; the face (eyes) points along +X.
  function makeBlob(color) {
    const group = new THREE.Group();
    const mat = makeSquishMaterial(color);
    const skin = makeSkin(SKIN_FINE);
    const body = new THREE.Mesh(skin.geo, mat);
    body.castShadow = true;
    const face = new THREE.Group(), eyes = [];
    for (const s of [-1, 1]) {
      const eye = new THREE.Mesh(sphereGeo, eyeWhiteMat);
      const pupil = new THREE.Mesh(sphereGeo, pupilMat);
      face.add(eye, pupil);
      eyes.push({ eye, pupil, side: s });
    }
    group.add(body, face);
    scene.add(group);
    return { group, body, face, eyes, mat, skin };
  }

  // Blob detail: High gives small blobs the coarse net and big ones the fine net; Medium gives every
  // blob but the player the coarse net; Low drops small blobs to the extra-coarse net too.
  function skinTemplateFor(b) {
    if (b.fineSkin) return SKIN_FINE;
    const small = b.r < SKIN_COARSE_R;
    if (video.blobs === "low") return small ? SKIN_LOW : SKIN_COARSE;
    return small || video.blobs === "medium" ? SKIN_COARSE : SKIN_FINE;
  }
  // Pick the skin resolution for whichever body this blob mesh is now showing, and start it round.
  function attachSkin(m, b) {
    const T = skinTemplateFor(b);
    if (m.skin.T !== T) { m.skin.geo.dispose(); m.skin = makeSkin(T); m.body.geometry = m.skin.geo; }
    const S = m.skin;
    S.body = b; b.skinS = S; S.rho.fill(1); S.vel.fill(0); S.inf = 0; S.fresh = true;
    S.ox = S.oy = S.oz = S.ovx = S.ovy = S.ovz = 0;
  }

  // The shape a blob settles into sitting still on open ground. It only depends on the skin
  // resolution and the blob's sag (not its size), so it's worked out once by letting a test blob
  // settle somewhere far away from everything.
  const _restSkins = new Map(), _restJobs = new Map();
  const REST_FRAMES = 240;
  const restKey = (T, sag) => `${SKIN_TEMPLATES.indexOf(T)}:${sag}`;
  function restJob(T, sag) {
    const key = restKey(T, sag);
    let J = _restJobs.get(key);
    if (!J) {
      const b = { ...newBody(1e6, 1e6, T === SKIN_FINE ? 40 : 20), sag, fineSkin: T === SKIN_FINE };
      const S = makeSkin(T);
      S.body = b; b.skinS = S;
      _restJobs.set(key, (J = { key, b, S, f: 0 }));
    }
    return J;
  }
  // Let the test blob settle for a few more frames; returns true once it's done (and cached).
  function stepRestJob(J, frames) {
    const { b, S } = J;
    for (const end = Math.min(REST_FRAMES, J.f + frames); J.f < end; J.f++) { simulate([b], 1 / 60); stepSkin(S, b, 1 / 60); }
    if (J.f < REST_FRAMES) return false;
    S.geo.dispose();
    _restSkins.set(J.key, { rho: S.rho.slice(), vel: S.vel.slice(), inf: S.inf, ax: S.ax, ay: S.ay, az: S.az, ox: S.ox, oy: S.oy, oz: S.oz, ovx: S.ovx, ovy: S.ovy, ovz: S.ovz });
    _restJobs.delete(J.key);
    return true;
  }
  function restSkin(T, sag) {
    const R = _restSkins.get(restKey(T, sag));
    if (R) return R;
    stepRestJob(restJob(T, sag), REST_FRAMES); // not worked out ahead of time yet (see warmRestSkins)
    return _restSkins.get(restKey(T, sag));
  }
  // A blob far enough off screen stops simulating its skin. When it comes back into view, carry on
  // from its old shape if it was only gone briefly; otherwise give it the shape it would have
  // settled into by now (instead of starting round and visibly wobbling/sinking back down).
  function reshowSkin(b, m, away) {
    if (m.skin.body !== b) return; // never shown yet: it starts round (it's dropping in from the sky)
    const T = skinTemplateFor(b), changed = m.skin.T !== T;
    if (changed) attachSkin(m, b);
    const S = m.skin;
    S.fresh = true; // its speed changed while hidden: don't read that as a sudden jolt
    if (!changed && away < 0.5) return;
    if (b.grounded && !b.touching.length) {
      const R = restSkin(T, b.sag || 0.66);
      S.rho.set(R.rho); S.vel.set(R.vel);
      S.inf = R.inf; S.ax = R.ax; S.ay = R.ay; S.az = R.az;
      S.ox = R.ox; S.oy = R.oy; S.oz = R.oz; S.ovx = R.ovx; S.ovy = R.ovy; S.ovz = R.ovz;
    } else if (!changed) attachSkin(m, b); // in the air or bumping into others: start round
  }

  function poseBlob(b, m, faceAngle, dt) {
    if (m.skin.body !== b) attachSkin(m, b);
    const S = m.skin;
    stepSkin(S, b, dt);
    writeSkin(S);
    m.group.position.set(S.cx, S.cz, S.cy);
    m.group.scale.setScalar(b.r);
    // Eyes are stuck onto the goo: each one sits on the skin where it is right now and follows it
    // in and out (and tilts with it), so they never sink inside the body.
    const ca = Math.cos(faceAngle), sa = Math.sin(faceAngle);
    for (const E of m.eyes) {
      // Rest spot (facing +X, three.js space) turned to face the way the blob is looking.
      const lx = 0.832, ly = 0.416, lz = E.side * 0.367;
      const p = skinSurface(S, lx * ca - lz * sa, ly, lx * sa + lz * ca);
      const big = clamp(0.7 + 0.3 * Math.hypot(p.x, p.y, p.z), 0.85, 1.2);
      const er = 0.22 * big;
      E.eye.scale.setScalar(er);
      E.eye.position.set(p.x - p.nx * er * 0.3, p.y - p.ny * er * 0.3, p.z - p.nz * er * 0.3);
      E.pupil.scale.setScalar(0.11 * big);
      E.pupil.position.set(E.eye.position.x + p.nx * er * 0.78, E.eye.position.y + p.ny * er * 0.78, E.eye.position.z + p.nz * er * 0.78);
    }
    const u = m.mat.userData.u;
    u.uCenter.value.set(S.cx, S.cz, S.cy);
    u.uRadius.value = b.r;
    let ns = 0;
    for (const o of obstaclesNear(b.x, b.y, b.r * 1.5)) {
      if (ns >= MAX_SOLIDS || o.h < b.z - b.r * 1.2 || !flowsThrough(b, o)) continue;
      if (obstacleSurface3(o, b.x, b.y, b.z).d > b.r * 1.5) continue;
      if (!o.hw) u.uSolidA.value[ns].set(o.x, o.y, 0, 0), u.uSolidB.value[ns].set(o.flowR, o.h, 0, 0);
      else u.uSolidA.value[ns].set(o.x, o.y, o.hw, o.hh), u.uSolidB.value[ns].set(0, o.h, 0, 0);
      ns++;
    }
    u.uSolidCount.value = ns;
  }

  function removeBlob(m) {
    scene.remove(m.group);
    m.mat.dispose();
    m.skin.geo.dispose();
  }

  // HP bars are sprites so they always face the camera. Both halves are "transparent" so they're
  // drawn after the see-through blobs (not under them), and never hidden by anything in front.
  // Every bar looks the same, so they all share two materials.
  const hpBgMat = new THREE.SpriteMaterial({ color: "#000000", opacity: 0.6, transparent: true, depthTest: false, depthWrite: false });
  const hpFgMat = new THREE.SpriteMaterial({ color: "#ff4b4b", transparent: true, depthTest: false, depthWrite: false });
  function makeHpBar() {
    const bg = new THREE.Sprite(hpBgMat);
    const fg = new THREE.Sprite(hpFgMat);
    bg.frustumCulled = fg.frustumCulled = false;
    bg.renderOrder = 10; fg.renderOrder = 11;
    bg.visible = fg.visible = false;
    scene.add(bg, fg);
    return { bg, fg };
  }

  // ---------- Physics ----------
  // Blobs are springy spheres. Overlap with the ground, obstacles or other blobs pushes them
  // apart with a spring, and each overlap becomes a contact plane the shader squishes against.
  const PHYS = { gravity: 1700, groundK: 11000, groundDamp: 9, contactK: 9000, contactDamp: 6, wallK: 14000, wallDamp: 10, step: 1 / 120 };

  function newBody(x, y, r) {
    // Every field a body ever gets is listed up front (even ones only set later, like dead/skinS),
    // so all bodies keep one hidden shape in V8. Adding fields mid-game gave enemies several shapes,
    // which kept knocking the hot physics/skin code out of its optimized form (stutters + garbage).
    return { x, y, z: r, vx: 0, vy: 0, vz: 0, r, m: r * r, touching: [], grounded: false, desX: 0, desY: 0, accel: 8, near: [], nearSim: -1, nearX: 0, nearY: 0, nearR: 0,
      skinS: null, dmgNum: null, dead: false, gone: false };
  }

  // Surfaces flatter than this (normal's up component; 0.57 ≈ 55° slope) hold blobs in place.
  // Only steeper surfaces make them slide off.
  const SLIDE_NZ = 0.57;

  // Spring a blob out of a surface along the 3D normal (nx, ny, nz) where nz is up.
  function pushFromSurface(b, nx, ny, nz, d, h) {
    const pen = b.r - d;
    if (pen <= 0) return 0;
    const a = (PHYS.wallK * pen / b.r) * h;
    const maxPen = b.r * 0.5;
    if (nz >= SLIDE_NZ) {
      // Walkable slope: push straight up so the blob rests on it instead of sliding downhill.
      b.vz += a;
      if (b.vz < 0) b.vz -= b.vz * Math.min(1, PHYS.wallDamp * h);
      b.grounded = true;
      b.vz -= b.vz * Math.min(1, PHYS.groundDamp * h);
      if (pen > maxPen) b.z += (pen - maxPen) / nz;
    } else {
      b.vx += nx * a; b.vy += ny * a; b.vz += nz * a;
      const vn = b.vx * nx + b.vy * ny + b.vz * nz;
      if (vn < 0) { const damp = vn * Math.min(1, PHYS.wallDamp * h); b.vx -= nx * damp; b.vy -= ny * damp; b.vz -= nz * damp; }
      if (nz > 0.5) { b.grounded = true; b.vz -= b.vz * Math.min(1, PHYS.groundDamp * h) * nz; }
      if (pen > maxPen) { const c = pen - maxPen; b.x += nx * c; b.y += ny * c; b.z += nz * c; }
    }
    return pen;
  }

  // Blobs can climb onto anything whose top is lower than this many radii above their bottom.
  const CLIMB = 1.2;

  function physicsStep(bodies, h, onTouch) {
    for (const b of bodies) {
      b.touching.length = 0;
      b.grounded = false;
      b.vz -= PHYS.gravity * h;
      const pen = b.r - b.z;
      if (pen > 0) {
        b.grounded = true;
        b.vz += (PHYS.groundK * pen / b.r) * h;
        b.vz -= b.vz * Math.min(1, PHYS.groundDamp * h);
        if (pen > b.r * 0.6) { b.z = b.r * 0.4; b.vz = Math.max(0, b.vz); }
      }
      for (const o of bodyObstacles(b)) {
        if (flowsThrough(b, o)) continue;
        for (const part of o.solid) {
          const s = partSurface(part, b.x, b.y, b.z);
          if (s.d >= b.r) continue;
          // Mushroom caps are trampolines.
          if (part.bouncy && s.nz > 0.7 && b.vz < -150) b.vz = Math.max(820, -b.vz * 0.9);
          // Step-up: pushing into something low enough (compared to your size) lifts you on top of it.
          if (s.nz < 0.5 && s.nz > -0.3) {
            const step = o.h - (b.z - b.r);
            if (step > 0 && step < b.r * CLIMB && b.desX * s.nx + b.desY * s.ny < 0) {
              b.vz = Math.max(b.vz, Math.sqrt(2 * PHYS.gravity * (step + b.r * 0.15)));
            }
          }
          pushFromSurface(b, s.nx, s.ny, s.nz, s.d, h);
        }
      }
      const k = Math.min(1, (b.grounded ? b.accel : b.accel * 0.25) * h);
      b.vx += (b.desX - b.vx) * k;
      b.vy += (b.desY - b.vy) * k;
    }

    for (let i = 0; i < bodies.length; i++) {
      const a = bodies[i];
      for (let j = i + 1; j < bodies.length; j++) {
        const b = bodies[j];
        const R = a.r + b.r;
        const dx = a.x - b.x, dy = a.y - b.y, dz = a.z - b.z;
        if (dx > R || dx < -R || dy > R || dy < -R) continue;
        const d = Math.hypot(dx, dy, dz);
        if (d >= R || d === 0) continue;
        const nx = dx / d, ny = dy / d, nz = dz / d; // from b toward a
        const pen = R - d, rmin = Math.min(a.r, b.r);
        const wa = b.m / (a.m + b.m), wb = 1 - wa; // lighter blob gets pushed (and squished) more
        const vn = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny + (a.vz - b.vz) * nz;
        if (onTouch) onTouch(a, b, nz, nx, ny, vn);
        let imp = (PHYS.contactK * pen / rmin) * h;
        if (vn < 0) imp -= vn * Math.min(1, PHYS.contactDamp * h);
        a.vx += nx * imp * wa; a.vy += ny * imp * wa; a.vz += nz * imp * wa;
        b.vx -= nx * imp * wb; b.vy -= ny * imp * wb; b.vz -= nz * imp * wb;
        let p = pen;
        const maxPen = rmin * 0.6;
        if (pen > maxPen) {
          const c = pen - maxPen;
          a.x += nx * c * wa; a.y += ny * c * wa; a.z += nz * c * wa;
          b.x -= nx * c * wb; b.y -= ny * c * wb; b.z -= nz * c * wb;
          p = maxPen;
        }
        if (nz > 0.5) a.grounded = true;
        if (nz < -0.5) b.grounded = true;
        // How the overlap is shared out visually (separate from the push above): like soap bubbles,
        // the bigger blob flattens more and the smaller one bulges into it. Splitting it by mass
        // instead left big blobs looking rigid against anything smaller.
        a.touching.push({ o: b, pen: p, share: b.r / R });
        b.touching.push({ o: a, pen: p, share: a.r / R });
      }
    }

    for (const b of bodies) { b.x += b.vx * h; b.y += b.vy * h; b.z += b.vz * h; }
  }

  // Obstacles near a body, for one physics substep. Looking them up is the slow part, so each
  // body grabs a slightly bigger list once per simulate() call and every substep filters that
  // (in the same order) instead, until the body moves too far from where it was gathered.
  const NEAR_PAD = 48, _nearOut = [];
  let simId = 0;
  function bodyObstacles(b) {
    if (b.nearSim !== simId || Math.abs(b.x - b.nearX) > NEAR_PAD - 1 || Math.abs(b.y - b.nearY) > NEAR_PAD - 1 || b.r > b.nearR) {
      const list = obstaclesNear(b.x, b.y, b.r + NEAR_PAD);
      b.near.length = list.length;
      for (let i = 0; i < list.length; i++) b.near[i] = list[i];
      b.nearSim = simId; b.nearX = b.x; b.nearY = b.y; b.nearR = b.r;
    }
    _nearOut.length = 0;
    for (const o of b.near) if (near(o, b.x, b.y, b.r)) _nearOut.push(o);
    return _nearOut;
  }

  function simulate(bodies, dt, onTouch) {
    const n = Math.max(1, Math.ceil(dt / PHYS.step));
    simId++;
    for (let i = 0; i < n; i++) physicsStep(bodies, dt / n, onTouch);
  }

  // ---------- Pools for many small things ----------
  function makePool(mat, max, shadow = false, geo = sphereGeo) {
    const mesh = new THREE.InstancedMesh(geo, mat, max);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.castShadow = shadow;
    mesh.count = 0;
    mesh.setColorAt(0, tmpColor.set("#ffffff"));
    mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    scene.add(mesh);
    return mesh;
  }
  function fillPool(pool, items, place) {
    let i = 0;
    const max = pool.instanceMatrix.count, m = pool.instanceMatrix.array, col = pool.instanceColor.array;
    const p = dummy.position, s = dummy.scale;
    for (const it of items) {
      if (i >= max) break;
      place(it, dummy, tmpColor);
      // Pool items are never rotated, so the matrix is just scale + position.
      const o = i * 16;
      m[o] = s.x; m[o + 1] = 0; m[o + 2] = 0; m[o + 3] = 0;
      m[o + 4] = 0; m[o + 5] = s.y; m[o + 6] = 0; m[o + 7] = 0;
      m[o + 8] = 0; m[o + 9] = 0; m[o + 10] = s.z; m[o + 11] = 0;
      m[o + 12] = p.x; m[o + 13] = p.y; m[o + 14] = p.z; m[o + 15] = 1;
      col[i * 3] = tmpColor.r; col[i * 3 + 1] = tmpColor.g; col[i * 3 + 2] = tmpColor.b;
      i++;
    }
    pool.count = i;
    // Empty pools are skipped entirely, and only the used part of each buffer is sent to the GPU.
    pool.visible = i > 0;
    if (i > 0) {
      for (const [a, n] of [[pool.instanceMatrix, i * 16], [pool.instanceColor, i * 3]]) {
        a.clearUpdateRanges();
        a.addUpdateRange(0, n);
        a.needsUpdate = true;
      }
    }
  }
  const dropPool = makePool(new THREE.MeshStandardMaterial({ roughness: 0.2, emissive: "#222222" }), 1500, true);
  const particlePool = makePool(new THREE.MeshStandardMaterial({ roughness: 0.4 }), 2000);
  const bulletPool = makePool(new THREE.MeshStandardMaterial({ emissive: "#3a8a4a", roughness: 0.2 }), 600, true);
  const enemyBulletPool = makePool(new THREE.MeshStandardMaterial({ emissive: "#5a2d8a", roughness: 0.2 }), 400, true);
  const orbPool = makePool(new THREE.MeshStandardMaterial({ transparent: true, opacity: BLOB_OPACITY, emissive: "#1f6b34", roughness: 0.2 }), 16, true);
  // ---------- Goo puddles ----------
  // Every puddle (toxic trail, sticky puddle, meteor goo, goo bombs) is a real
  // mound of goo: a round grid of points whose thickness is simulated like a liquid surface.
  // It drapes over whatever it landed on, splashes and spreads out when it lands, gets pushed
  // aside by blobs moving through it (bulging up around them, with ripples), and dries up.
  const PUD_NR = 8, PUD_NS = 24, PUD_NV = 1 + PUD_NR * PUD_NS, PUD_MAX = 128;
  const PUD = (() => {
    const vi = (k, s) => (k === 0 ? 0 : 1 + (k - 1) * PUD_NS + ((s + PUD_NS) % PUD_NS));
    const u = new Float32Array(PUD_NV), ang = new Float32Array(PUD_NV), seg = new Int32Array(PUD_NV);
    const nb = Array.from({ length: PUD_NV }, () => []), tris = [];
    for (let k = 1; k <= PUD_NR; k++) for (let s = 0; s < PUD_NS; s++) {
      const i = vi(k, s);
      u[i] = k / PUD_NR; ang[i] = (s / PUD_NS) * Math.PI * 2; seg[i] = s;
      nb[i].push(vi(k, s - 1), vi(k, s + 1), vi(k - 1, s));
      if (k < PUD_NR) nb[i].push(vi(k + 1, s));
      if (k === 1) nb[0].push(i);
      const i1 = vi(k, s + 1);
      if (k === 1) tris.push(0, i1, i);
      if (k < PUD_NR) { const o0 = vi(k + 1, s), o1 = vi(k + 1, s + 1); tris.push(i, o1, o0, i, i1, o1); }
    }
    const nbStart = new Int32Array(PUD_NV + 1), nbList = [];
    nb.forEach((l, i) => { nbStart[i] = nbList.length; nbList.push(...l); });
    nbStart[PUD_NV] = nbList.length;
    // Resting shape: thickest in the middle with a rounded, goopy rim.
    const rest = u.map((x) => Math.pow(Math.max(0, 1 - x * x), 0.35));
    const cosA = Float64Array.from(ang, Math.cos), sinA = Float64Array.from(ang, Math.sin);
    return { u, ang, cosA, sinA, seg, rest, nbStart, nbList: new Int32Array(nbList), tris: new Uint16Array(tris) };
  })();
  const puddleGeo = new THREE.BufferGeometry();
  {
    const nT = PUD.tris.length, idx = new Uint32Array(nT * PUD_MAX);
    for (let p = 0; p < PUD_MAX; p++) for (let t = 0; t < nT; t++) idx[p * nT + t] = PUD.tris[t] + p * PUD_NV;
    puddleGeo.setIndex(new THREE.BufferAttribute(idx, 1));
    for (const name of ["position", "normal", "color"]) {
      const a = new THREE.BufferAttribute(new Float32Array(PUD_NV * PUD_MAX * 3), 3);
      a.setUsage(THREE.DynamicDrawUsage);
      puddleGeo.setAttribute(name, a);
    }
    puddleGeo.setDrawRange(0, 0);
  }
  const puddleMesh = new THREE.Mesh(puddleGeo, new THREE.MeshStandardMaterial({
    vertexColors: true, transparent: true, opacity: 0.8, depthWrite: false, roughness: 0.1, metalness: 0.05, envMap: blobEnv, envMapIntensity: 0.6,
  }));
  puddleMesh.frustumCulled = false;
  puddleMesh.renderOrder = 1;
  scene.add(puddleMesh);
  // Depth-only copy drawn first, so where puddles overlap only the top surface of goo shows
  // (instead of see-through layers stacking up) and they look like one pool.
  const puddleDepth = new THREE.Mesh(puddleGeo, new THREE.MeshBasicMaterial({ colorWrite: false }));
  puddleDepth.frustumCulled = false;
  puddleDepth.renderOrder = 1;
  scene.add(puddleDepth);

  // Top of whatever is under (x, y) that's no higher than z (so goo under a mushroom cap stays on the ground).
  function floorBelow(x, y, z) {
    let top = 0;
    for (const o of obstaclesNear(x, y, 0)) for (const q of o.solid) {
      const t = partTop(q, x, y);
      if (t <= z && t > top) top = t;
    }
    return top;
  }
  // Can goo spread from floor height `from` to (x, y)? Returns the floor there, or null if it's
  // blocked by something solid, a step too tall to climb, or a ledge it would pour off.
  function pudFloor(x, y, from, climb) {
    const f = floorBelow(x, y, from + climb);
    if (Math.abs(f - from) > climb) return null;
    for (const o of obstaclesNear(x, y, 0)) {
      if (o.h > f && obstacleSurface3(o, x, y, f + climb * 0.5).d < climb * 0.3) return null;
    }
    return f;
  }
  // Radius of a puddle point: spokes are cut short where the goo runs into something.
  // Every puddle gets the same fields in the same order, whichever ability made it (and before
  // `size`/`g` get filled in), so V8 keeps one shape for them. With several shapes the puddle code
  // fell back to slow lookups that made garbage on every read, in loops run thousands of times a frame.
  const newPuddle = (o) => ({ x: o.x, y: o.y, z: o.z, r: o.r, life: o.life, maxLife: o.maxLife, dps: o.dps, slow: o.slow, color: o.color,
    trail: o.trail, hostile: o.hostile, size: 1, g: null });
  const pudR = (p, i) => p.r * (p.size ?? 1) * PUD.u[i] * p.g.spread * p.g.lump[PUD.seg[i]] * p.g.lim[PUD.seg[i]];
  // Each spoke's floor is sampled this many times on the way out (and reused as the puddle spreads).
  const PUD_SAMPLES = PUD_NR * 3, PUD_OVER = 1.15;
  // Ground height under every point at the puddle's current size, from the floor sampled along its spoke.
  function pudBase(p) {
    const g = p.g, { u, seg } = PUD, size = p.size ?? 1;
    g.base[0] = g.level;
    for (let i = 1; i < PUD_NV; i++) {
      const s = seg[i], q = clamp((u[i] * g.spread * size * g.lim[s]) / PUD_OVER, 0, 1) * PUD_SAMPLES;
      const k = Math.min(PUD_SAMPLES - 1, Math.floor(q)), t = q - k, F = g.floor, o = s * (PUD_SAMPLES + 1);
      g.base[i] = F[o + k] + (F[o + k + 1] - F[o + k]) * t;
    }
    g.baseSpread = g.spread; g.baseSize = size;
  }

  function initPuddle(p) {
    const g = {
      h: new Float32Array(PUD_NV), v: new Float32Array(PUD_NV), base: new Float32Array(PUD_NV),
      lump: new Float32Array(PUD_NS), lim: new Float32Array(PUD_NS), floor: new Float32Array(PUD_NS * (PUD_SAMPLES + 1)),
      spread: 0.25, spreadV: 0,
      thick: clamp(p.r * 0.16, 7, 24),
      // Where each point is drawn this frame (before merging with other goo), and its highest point.
      sx: new Float32Array(PUD_NV), sy: new Float32Array(PUD_NV), st: new Float32Array(PUD_NV), maxTop: 0, maxR: 0,
    };
    const a1 = rand(0, 6.3), a2 = rand(0, 6.3);
    for (let s = 0; s < PUD_NS; s++) {
      const t = (s / PUD_NS) * Math.PI * 2;
      g.lump[s] = 1 + 0.1 * Math.sin(3 * t + a1) + 0.06 * Math.sin(5 * t + a2) + rand(-0.04, 0.04);
    }
    // It settles on the floor where it was dropped (the top of a rock if you were standing on one).
    g.level = floorBelow(p.x, p.y, (p.z ?? 0) + 10);
    // Walk out along each spoke until the goo runs into something, then cut the spoke there.
    // The spread overshoots a little when it lands, so check a bit past the edge.
    const climb = g.thick;
    for (let s = 0; s < PUD_NS; s++) {
      const ca = Math.cos((s / PUD_NS) * Math.PI * 2), sa = Math.sin((s / PUD_NS) * Math.PI * 2), o = s * (PUD_SAMPLES + 1);
      const at = (u, from) => pudFloor(p.x + ca * p.r * u * g.lump[s] * PUD_OVER, p.y + sa * p.r * u * g.lump[s] * PUD_OVER, from, climb);
      let ok = 0, prev = g.level, lim = 1;
      g.floor[o] = prev;
      for (let k = 1; k <= PUD_SAMPLES; k++) {
        const u = k / PUD_SAMPLES, f = lim < 1 ? null : at(u, prev);
        if (f === null && lim === 1) {
          let lo = ok, hi = u;
          for (let it = 0; it < 4; it++) { const m = (lo + hi) / 2; if (at(m, prev) === null) hi = m; else lo = m; }
          lim = lo;
        }
        if (f !== null) { ok = u; prev = f; }
        g.floor[o + k] = prev;
      }
      g.lim[s] = Math.max(0.02, lim);
    }
    // Round off the goo next to cut spokes so it curves in instead of leaving pie-slice corners.
    const cut = Float32Array.from(g.lim);
    for (let s = 0; s < PUD_NS; s++) for (let j = 1; j < PUD_NS / 2; j++) {
      const t = 0.3 * j;
      if (t >= 1) break;
      g.lim[s] = Math.min(g.lim[s], cut[(s + j) % PUD_NS] + t, cut[(s - j + PUD_NS) % PUD_NS] + t);
    }
    p.g = g;
    pudBase(p);
    // It lands with a splat: the middle dips in and a ripple runs outward.
    for (let i = 0; i <= PUD_NS; i++) g.v[i] = -g.thick * 9;
  }

  function stepPuddle(p, dt, blobs) {
    if (!p.g) initPuddle(p);
    const g = p.g, { u, cosA, sinA, rest, nbStart, nbList } = PUD, h = g.h, v = g.v, T = g.thick;
    const dry = Math.min(1, p.life / 0.6);
    const n = Math.max(1, Math.ceil(dt / (1 / 60))), sdt = dt / n;
    for (let it = 0; it < n; it++) {
      // The goo spreads out like a poured liquid (overshooting a little, then settling).
      g.spreadV += ((1 - g.spread) * 90 - g.spreadV * 9) * sdt;
      g.spread += g.spreadV * sdt;
      // Surface waves: each point is pulled toward its neighbours' level and back to its resting shape.
      for (let i = 0; i < PUD_NV; i++) {
        if (u[i] >= 1) continue;
        let sum = 0;
        for (let k = nbStart[i]; k < nbStart[i + 1]; k++) sum += h[nbList[k]];
        const lap = sum / (nbStart[i + 1] - nbStart[i]) - h[i];
        v[i] += (lap * 900 - h[i] * 30 - v[i] * 4) * sdt;
      }
      for (let i = 0; i < PUD_NV; i++) {
        if (u[i] >= 1) { h[i] = v[i] = 0; continue; }
        h[i] = clamp(h[i] + v[i] * sdt, -rest[i] * T, T * 1.6);
      }
    }
    // The ground under each point changes while it's still spreading out (or shrinking away).
    if (g.spread !== g.baseSpread || (p.size ?? 1) !== g.baseSize) pudBase(p);
    // Blobs push the goo out of their way; what they push aside bulges up around them.
    const Rp = p.r * (p.size ?? 1) * g.spread * 1.15;
    for (const b of blobs) {
      if (b.dead || Math.abs(b.x - p.x) > Rp + b.r || Math.abs(b.y - p.y) > Rp + b.r) continue;
      let pushed = 0, rim = 0;
      // (Math.sqrt, not Math.hypot: this only shapes the goo's surface, and hypot made garbage here.)
      const far2 = (b.r * 1.6) ** 2;
      for (let i = 0; i < PUD_NV; i++) {
        if (u[i] >= 1) continue;
        const R = pudR(p, i);
        const dx = p.x + cosA[i] * R - b.x, dy = p.y + sinA[i] * R - b.y;
        const d2 = dx * dx + dy * dy;
        if (d2 > far2) continue;
        const d = Math.sqrt(d2);
        if (d > b.r * 1.6) continue;
        if (d > b.r) { rim++; continue; }
        const under = b.z - b.r * Math.sqrt(1 - (d / b.r) ** 2) * 0.9;
        const top = g.base[i] + (rest[i] * T + h[i]) * dry;
        if (top <= under) continue;
        const push = Math.min(top - Math.max(under, g.base[i]), (rest[i] * T + h[i]) * dry) / Math.max(dry, 0.05);
        h[i] -= push; if (v[i] > 0) v[i] = 0;
        pushed += push;
      }
      if (!pushed || !rim) continue;
      const add = (pushed * 0.6) / rim;
      for (let i = 0; i < PUD_NV; i++) {
        if (u[i] >= 1) continue;
        const R = pudR(p, i);
        const dx = p.x + cosA[i] * R - b.x, dy = p.y + sinA[i] * R - b.y;
        const d2 = dx * dx + dy * dy;
        if (d2 > far2) continue;
        const d = Math.sqrt(d2);
        if (d > b.r && d <= b.r * 1.6) h[i] = Math.min(h[i] + add, T * 1.6);
      }
    }
  }

  // Height of puddle q's own goo surface at (x, y), exactly as its triangles draw it
  // (ripples, lumps, cut spokes and all), or -1 if (x, y) isn't under q.
  const pudVi = (k, s) => (k === 0 ? 0 : 1 + (k - 1) * PUD_NS + s);
  function pudTri(g, a, b, c, x, y) {
    const x1 = g.sx[a], y1 = g.sy[a], x2 = g.sx[b], y2 = g.sy[b], x3 = g.sx[c], y3 = g.sy[c];
    const den = (y2 - y3) * (x1 - x3) + (x3 - x2) * (y1 - y3);
    if (!den) return -1;
    const l1 = ((y2 - y3) * (x - x3) + (x3 - x2) * (y - y3)) / den, l2 = ((y3 - y1) * (x - x3) + (x1 - x3) * (y - y3)) / den, l3 = 1 - l1 - l2;
    const e = -1e-4;
    return l1 < e || l2 < e || l3 < e ? -1 : l1 * g.st[a] + l2 * g.st[b] + l3 * g.st[c];
  }
  // Triangles of ring band k (between rings k-1 and k) in the wedge between spokes s0 and s1.
  function pudBand(g, k, s0, s1, x, y) {
    if (k === 1) return pudTri(g, 0, pudVi(1, s1), pudVi(1, s0), x, y);
    const i = pudVi(k - 1, s0), i1 = pudVi(k - 1, s1), o0 = pudVi(k, s0), o1 = pudVi(k, s1);
    const h = pudTri(g, i, o1, o0, x, y);
    return h >= 0 ? h : pudTri(g, i, i1, o1, x, y);
  }
  function pudTopAt(q, x, y) {
    const g = q.g, dx = x - q.x, dy = y - q.y, d2 = dx * dx + dy * dy;
    if (d2 > g.maxR * g.maxR) return -1;
    let a = Math.atan2(dy, dx);
    if (a < 0) a += Math.PI * 2;
    const sf = (a / (Math.PI * 2)) * PUD_NS, s0 = Math.floor(sf) % PUD_NS, s1 = (s0 + 1) % PUD_NS;
    // Each spoke's points go straight out from the middle, evenly spaced, so (x, y) is in the wedge
    // between spokes s0 and s1, about as far out as its distance says: check that ring band and its neighbours.
    const e0 = pudVi(PUD_NR, s0), e1 = pudVi(PUD_NR, s1);
    const R0 = Math.sqrt((g.sx[e0] - q.x) ** 2 + (g.sy[e0] - q.y) ** 2), R1 = Math.sqrt((g.sx[e1] - q.x) ** 2 + (g.sy[e1] - q.y) ** 2);
    const Rm = Math.max(R0, R1);
    if (d2 > Rm * Rm) return -1;
    const Rt = R0 + (R1 - R0) * (sf - Math.floor(sf));
    const k = clamp(Math.ceil((Math.sqrt(d2) / Math.max(Rt, 1e-6)) * PUD_NR), 1, PUD_NR);
    let h = pudBand(g, k, s0, s1, x, y);
    if (h < 0 && k < PUD_NR) h = pudBand(g, k + 1, s0, s1, x, y);
    if (h < 0 && k > 1) h = pudBand(g, k - 1, s0, s1, x, y);
    return h;
  }
  // How far goo is tucked under higher goo: far enough that the two never flicker through each other.
  const PUD_SINK = 1;
  const _pudCol = new THREE.Color(), _pudNear = [];
  function drawPuddles(puddles) {
    const pos = puddleGeo.attributes.position.array, nor = puddleGeo.attributes.normal.array, col = puddleGeo.attributes.color.array;
    const { cosA, sinA, rest, tris } = PUD;
    for (const p of puddles) if (!p.g) initPuddle(p);
    // First every puddle's own surface, so merging can check against exactly what the other goo draws.
    let np = 0;
    for (const p of puddles) {
      if (np++ >= PUD_MAX) break;
      const g = p.g, dry = Math.min(1, p.life / 0.6);
      let maxTop = 0, maxR = 0;
      for (let i = 0; i < PUD_NV; i++) {
        const R = pudR(p, i), t = g.base[i] + 0.6 + Math.max(0, rest[i] * g.thick + g.h[i]) * dry;
        g.sx[i] = p.x + cosA[i] * R; g.sy[i] = p.y + sinA[i] * R; g.st[i] = t;
        if (t > maxTop) maxTop = t;
        if (R > maxR) maxR = R;
      }
      g.maxTop = maxTop; g.maxR = maxR;
    }
    np = 0;
    for (const p of puddles) {
      if (np >= PUD_MAX) break;
      const g = p.g, o = np * PUD_NV;
      setCol(_pudCol, p.color);
      // Overlapping puddles of the same goo on the same floor merge into one pool.
      const Rp = p.r * (p.size ?? 1) * g.spread * 1.15;
      _pudNear.length = 0;
      for (const q of puddles) {
        if (q === p || q.color !== p.color || q.hostile !== p.hostile || Math.abs(q.g.level - g.level) > 4) continue;
        const Rq = q.r * (q.size ?? 1) * q.g.spread;
        if ((q.x - p.x) ** 2 + (q.y - p.y) ** 2 < (Rp + Rq) ** 2) _pudNear.push(q);
      }
      for (let i = 0; i < PUD_NV; i++) {
        const j = (o + i) * 3, x = g.sx[i], y = g.sy[i], top = g.st[i];
        // Where other goo is higher, tuck this surface under the highest of it (hidden); where this
        // one is higher, swell it a little near the seam so the two blend into each other smoothly.
        let over = -1, fill = 0;
        for (const q of _pudNear) {
          // q's goo is nowhere within k of this top: it changes nothing, so skip the maths.
          const k = Math.min(g.thick, q.g.thick) * 0.6;
          if (q.g.maxTop <= top - k) continue;
          const b = pudTopAt(q, x, y);
          if (b < 0) continue;
          if (b > top) { if (b > over) over = b; continue; }
          const w = Math.max(0, k - (top - b)) / k;
          fill = Math.max(fill, w * w * k * 0.25);
        }
        pos[j] = x;
        pos[j + 1] = over > 0 ? over - PUD_SINK : top + fill;
        pos[j + 2] = y;
        nor[j] = nor[j + 1] = nor[j + 2] = 0;
        col[j] = _pudCol.r; col[j + 1] = _pudCol.g; col[j + 2] = _pudCol.b;
      }
      for (let t = 0; t < tris.length; t += 3) {
        const a = (o + tris[t]) * 3, b = (o + tris[t + 1]) * 3, c = (o + tris[t + 2]) * 3;
        const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
        const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        nor[a] += nx; nor[a + 1] += ny; nor[a + 2] += nz;
        nor[b] += nx; nor[b + 1] += ny; nor[b + 2] += nz;
        nor[c] += nx; nor[c + 1] += ny; nor[c + 2] += nz;
      }
      for (let i = 0; i < PUD_NV; i++) {
        const j = (o + i) * 3, L = Math.sqrt(nor[j] * nor[j] + nor[j + 1] * nor[j + 1] + nor[j + 2] * nor[j + 2]) || 1;
        nor[j] /= L; nor[j + 1] /= L; nor[j + 2] /= L;
      }
      np++;
    }
    puddleGeo.setDrawRange(0, np * tris.length);
    // Only send the puddles in use to the GPU (and nothing at all when there are none).
    puddleMesh.visible = puddleDepth.visible = np > 0;
    if (np > 0) {
      for (const name of ["position", "normal", "color"]) {
        const a = puddleGeo.attributes[name];
        a.clearUpdateRanges();
        a.addUpdateRange(0, np * PUD_NV * 3);
        a.needsUpdate = true;
      }
    }
  }
  const ringGeo = new THREE.RingGeometry(0.82, 1, 48);
  ringGeo.rotateX(-Math.PI / 2);
  const meteorPool = makePool(new THREE.MeshStandardMaterial({ emissive: "#2a8a4a", roughness: 0.15 }), 20, true);
  const holePool = makePool(new THREE.MeshBasicMaterial({ color: "#1a0630" }), 10);
  // Flat filled disc showing a black hole's pull radius (just a marker, not goo).
  const discGeo = new THREE.CircleGeometry(1, 48);
  discGeo.rotateX(-Math.PI / 2);
  const holeDiscPool = makePool(new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide }), 10, false, discGeo);
  // Lightning: each jagged segment is a thin glowing box stretched between two points.
  const boltGeo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0, 0.5);
  const boltPool = makePool(new THREE.MeshBasicMaterial({ color: "#ffffff" }), 400, false, boltGeo);
  const boltA = new THREE.Vector3(), boltB = new THREE.Vector3();
  function drawBolts(bolts) {
    let n = 0;
    for (const bolt of bolts) {
      const w = 7 * (bolt.life / 0.3) + 2;
      for (let i = 0; i + 1 < bolt.pts.length && n < 400; i++, n++) {
        boltA.fromArray(bolt.pts[i]); boltB.fromArray(bolt.pts[i + 1]);
        dummy.position.copy(boltA);
        dummy.lookAt(boltB);
        dummy.scale.set(w, w, boltA.distanceTo(boltB));
        dummy.updateMatrix();
        boltPool.setMatrixAt(n, dummy.matrix);
        boltPool.setColorAt(n, setCol(tmpColor, i % 2 ? "#fff36b" : "#ffffff"));
      }
    }
    dummy.rotation.set(0, 0, 0);
    boltPool.count = n;
    boltPool.instanceMatrix.needsUpdate = true;
    if (boltPool.instanceColor) boltPool.instanceColor.needsUpdate = true;
  }
  const ringPool = makePool(new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.75, depthWrite: false, side: THREE.DoubleSide }), 64, false, ringGeo);


  const playerMesh = makeBlob("#7dff9a");

  // ---------- Camera ----------
  const cam = { yaw: 0, zoom: 1, x: CX, y: CY };
  const PITCH = Math.PI / 4; // 45 degrees

  function placeCamera(tx, ty, distance, pitch) {
    const horiz = Math.cos(pitch) * distance;
    camera.position.set(tx + Math.sin(cam.yaw) * horiz, Math.sin(pitch) * distance, ty + Math.cos(cam.yaw) * horiz);
    camera.lookAt(tx, 20, ty);
    sky.position.copy(camera.position);
    scene.fog.near = distance + 600;
    scene.fog.far = distance + 2800;
    sun.position.set(tx + 400, 1000, ty + 300);
    sun.target.position.set(tx, 0, ty);
    followGround(tx, ty);
    updateChunks(tx, ty, 2600 + distance * 0.5, 1); // one new chunk per frame keeps loading smooth
  }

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
  // Better upgrades are rarer. `weight` is how likely each card is to be offered.
  const TIERS = {
    common: { name: "Common", weight: 1 },
    uncommon: { name: "Uncommon", weight: 0.6 },
    rare: { name: "Rare", weight: 0.3 },
    epic: { name: "Epic", weight: 0.12 },
    legendary: { name: "Legendary", weight: 0.05 },
  };
  // Numbers for each level of the powers and abilities. The game uses these, and the level-up
  // cards list them so you can see exactly what the next level adds.
  const POWER = {
    lightning: (l) => ({ dmg: 25 + 15 * (l - 1), hits: 3 + l, every: Math.max(0.6, 2.2 - 0.4 * (l - 1)) }),
    meteor: (l) => ({ dmg: 45 * l, blast: 110 + 30 * l, every: Math.max(1.4, 4 - 0.8 * (l - 1)), goo: 10 * l }),
    frost: (l) => ({ dmg: 15 * l, reach: 220 + 50 * l, freeze: 1.5 + 0.75 * l }),
    blackhole: (l) => ({ dps: 40 * l, size: 180 + 40 * l, pull: 500 + 150 * l, lasts: 2.5 + 0.75 * l }),
    dash: (l) => ({ dmg: 20 * (1 + 0.5 * (l - 1)) }),
    pound: (l) => ({ dmg: 35 * (1 + 0.5 * (l - 1)), reach: 140 + 40 * l }),
    nova: (l) => ({ globs: 12 + 5 * l, power: 0.9 + 0.3 * l }),
    puddle: (l) => ({ size: 90 + 25 * l, lasts: 4 + l, dps: 12 * l }),
    homing: (l) => ({ range: 220 + 80 * l, turn: 3 * l }),
  };
  // [label, value(level)] rows shown on level-up cards.
  const POWER_STATS = {
    lightning: [["Damage", (l) => POWER.lightning(l).dmg], ["Blobs hit", (l) => POWER.lightning(l).hits], ["Every", (l) => POWER.lightning(l).every.toFixed(1) + "s"]],
    meteor: [["Damage", (l) => POWER.meteor(l).dmg], ["Blast size", (l) => POWER.meteor(l).blast], ["Every", (l) => POWER.meteor(l).every.toFixed(1) + "s"], ["Goo pool DPS", (l) => POWER.meteor(l).goo]],
    frost: [["Damage", (l) => POWER.frost(l).dmg], ["Reach", (l) => POWER.frost(l).reach], ["Freeze", (l) => POWER.frost(l).freeze.toFixed(2).replace(/0$/, "") + "s"]],
    blackhole: [["Crush DPS", (l) => POWER.blackhole(l).dps], ["Size", (l) => POWER.blackhole(l).size], ["Pull", (l) => POWER.blackhole(l).pull], ["Lasts", (l) => POWER.blackhole(l).lasts.toFixed(2).replace(/0$/, "") + "s"]],
    dash: [["Damage", (l) => POWER.dash(l).dmg], ["Cooldown", (l) => ABILITIES[0].cd(l).toFixed(1) + "s"]],
    pound: [["Damage", (l) => POWER.pound(l).dmg.toFixed(1).replace(/\.0$/, "")], ["Shockwave size", (l) => POWER.pound(l).reach], ["Cooldown", (l) => ABILITIES[1].cd(l) + "s"]],
    nova: [["Globs", (l) => POWER.nova(l).globs], ["Glob damage", (l) => Math.round(POWER.nova(l).power * 100) + "%"], ["Cooldown", (l) => ABILITIES[2].cd(l).toFixed(2).replace(/0$/, "") + "s"]],
    homing: [["Lock-on range", (l) => POWER.homing(l).range], ["Turn speed", (l) => Math.round(POWER.homing(l).turn * 180 / Math.PI) + "°/s"]],
    puddle: [["Size", (l) => POWER.puddle(l).size], ["Lasts", (l) => POWER.puddle(l).lasts + "s"], ["Melt DPS", (l) => POWER.puddle(l).dps], ["Cooldown", (l) => ABILITIES[3].cd(l) + "s"]],
  };
  const UPGRADES = [
    { id: "hp", tier: "common", name: "Thicker Goo", desc: "+25 max HP and heal 25", max: 10, apply: (p) => { p.maxHp += 25; p.hp += 25; } },
    { id: "dmg", tier: "uncommon", name: "Acidic Spit", desc: "+25% goo damage", max: 10, apply: (p) => (p.dmgMult += 0.25) },
    { id: "rate", tier: "uncommon", name: "Rapid Squirt", desc: "Shoot 18% faster", max: 8, apply: (p) => (p.fireDelay *= 0.82) },
    { id: "speed", tier: "common", name: "Slippery", desc: "+12% move speed", max: 6, apply: (p) => (p.speedMult += 0.12) },
    { id: "multi", tier: "rare", name: "Split Spit", desc: "+1 goo projectile", max: 5, apply: (p) => (p.shots += 1) },
    { id: "pierce", tier: "rare", name: "Piercing Glob", desc: "Goo passes through +1 blob", max: 4, apply: (p) => (p.pierce += 1) },
    { id: "magnet", tier: "common", name: "Juice Magnet", desc: "+60% juice pickup range", max: 5, apply: (p) => (p.magnet *= 1.6) },
    { id: "gulp", tier: "common", name: "Big Gulp", desc: "+25% juice from each drop", max: 5, apply: (p) => (p.juiceMult += 0.25) },
    { id: "acid", tier: "uncommon", name: "Acid Skin", desc: "Damage blobs touching you (+10 DPS). Once you're big enough to ooze through rocks, crystals and mushrooms, you absorb them", max: 6, apply: (p) => (p.aura += 10) },
    { id: "splash", tier: "uncommon", name: "Splash Goo", desc: "Goo explodes on hit (+30% splash)", max: 4, apply: (p) => (p.splash += 0.3) },
    { id: "regen", tier: "common", name: "Regrowth", desc: "Regenerate +1.5 HP/sec", max: 5, apply: (p) => (p.regen += 1.5) },
    { id: "vamp", tier: "rare", name: "Slurp Heal", desc: "Heal +0.5 HP per juice drop absorbed", max: 4, apply: (p) => (p.vamp += 0.5) },
    { id: "spring", tier: "common", name: "Spring Goo", desc: "Jump 15% higher", max: 4, apply: (p) => (p.jump *= 1.15) },
    { id: "stomp", tier: "common", name: "Heavy Landing", desc: "+60% stomp damage", max: 5, apply: (p) => (p.stompMult += 0.6) },
    { id: "bounce", tier: "common", name: "Bouncy Goo", desc: "Goo ricochets off walls and rocks (+1 bounce)", max: 3, apply: (p) => (p.bounces += 1) },
    { id: "homing", tier: "rare", name: "Seeker Goo", desc: "Each goo shot locks onto a nearby blob and chases it", max: 3, apply: (p) => (p.homing += 1) },
    { id: "luck", tier: "uncommon", name: "Luck", desc: "+10% luck: rarer mutations show up more often", max: 5, apply: (p) => (p.luck += 0.1) },
    { id: "sticky", tier: "common", name: "Sticky Goo", desc: "Goo slows blobs it hits (+15% slow)", max: 3, apply: (p) => (p.sticky += 0.15) },
    { id: "buddy", tier: "common", name: "Blob Buddy", desc: "+1 mini blob that orbits you and bonks enemies", max: 4, apply: (p) => (p.orbiters += 1) },
    { id: "trail", tier: "rare", name: "Toxic Trail", desc: "Leave a trail of toxic goo that hurts blobs (+8 DPS)", max: 4, apply: (p) => (p.trail += 8) },
    { id: "armor", tier: "uncommon", name: "Rubbery Skin", desc: "Take 15% less damage", max: 4, apply: (p) => (p.dmgTaken *= 0.85) },
    { id: "thorns", tier: "rare", name: "Spiky Membrane", desc: "Blobs that hurt you take 20 damage back", max: 4, apply: (p) => (p.thorns += 20) },
    { id: "airjump", tier: "common", name: "Bubble Jump", desc: "+1 extra jump in mid-air", max: 2, apply: (p) => (p.airJumps += 1) },
    { id: "reform", tier: "epic", name: "Reform", desc: "When popped, reform once with 50% HP (+1 extra life)", max: 2, apply: (p) => (p.lives += 1) },
    { id: "cooldown", tier: "uncommon", name: "Quick Recovery", desc: "Abilities recharge 15% faster", max: 3, req: (p) => ABILITIES.some((a) => p.upgrades[a.id]), apply: (p) => (p.cdMult *= 0.85) },
    // Passive powers that trigger on their own.
    { id: "lightning", tier: "epic", name: "Chain Lightning", max: 4, apply: () => {},
      desc: (l) => (l ? "Lightning strikes more often, chains to +1 blob, +15 damage" : "Every few seconds, lightning zaps the nearest blob and chains to 2 more") },
    { id: "meteor", tier: "legendary", name: "Goo Meteors", max: 3, apply: () => {},
      desc: (l) => (l ? "Meteors fall more often, bigger and stronger blasts" : "Giant globs of goo rain down on nearby blobs and explode") },
    { id: "frost", tier: "epic", name: "Frost Pulse", max: 3, apply: () => {},
      desc: (l) => (l ? "Frost pulse reaches further, freezes longer, hits harder" : "Every 5 seconds, an icy pulse freezes and damages blobs around you") },
    { id: "blackhole", tier: "legendary", name: "Black Hole", max: 3, apply: () => {},
      desc: (l) => (l ? "Black holes pull harder, last longer, crush more" : "Every 7 seconds, a black hole opens somewhere around you and sucks blobs in") },
    // Active abilities: the first pick unlocks the ability, later picks power it up.
    { id: "dash", tier: "rare", ability: true, name: "Slime Dash", max: 4, apply: () => {},
      desc: (l) => (l ? "Dash: -0.5s cooldown, +50% damage" : "NEW ABILITY [Shift]: dash through blobs, damaging them. Can't be hurt while dashing") },
    { id: "pound", tier: "rare", ability: true, name: "Ground Slam", max: 4, apply: () => {},
      desc: (l) => (l ? "Slam: -1s cooldown, bigger and stronger shockwave" : "NEW ABILITY [Q]: leap and slam down, sending out a shockwave. Slam from higher up for more damage!") },
    { id: "nova", tier: "epic", ability: true, name: "Goo Nova", max: 4, apply: () => {},
      desc: (l) => (l ? "Nova: +5 globs, stronger, faster recharge" : "NEW ABILITY [E]: burst goo in every direction") },
    { id: "puddle", tier: "uncommon", ability: true, name: "Sticky Puddle", max: 4, apply: () => {},
      desc: (l) => (l ? "Puddle: bigger, lasts longer, more damage" : "NEW ABILITY [R]: drop a puddle that slows and melts blobs") },
  ];

  const ICONS = {
    hp: "💚", dmg: "🧪", rate: "🔫", speed: "👟", multi: "🔱", pierce: "📌", magnet: "🧲", gulp: "🥤",
    acid: "☣️", splash: "💥", regen: "🌱", vamp: "🩸", spring: "🦘", stomp: "🐘", bounce: "🏀", homing: "🎯",
    luck: "🍀", sticky: "🍯", buddy: "👾", trail: "☠️", armor: "🛡️", thorns: "🌵", airjump: "🫧", reform: "♻️",
    cooldown: "⏱️", lightning: "⚡", meteor: "☄️", frost: "❄️", blackhole: "🕳️", dash: "💨", pound: "🔨",
    nova: "✴️", puddle: "💧",
  };
  for (const u of UPGRADES) u.icon = ICONS[u.id] || "❔";

  const ABILITIES = [
    { id: "dash", label: "Shift", name: "Dash", cd: (l) => 3.5 - 0.5 * (l - 1) },
    { id: "pound", label: "Q", name: "Slam", cd: (l) => 7 - (l - 1) },
    { id: "nova", label: "E", name: "Nova", cd: (l) => 5 - 0.75 * (l - 1) },
    { id: "puddle", label: "R", name: "Puddle", cd: (l) => 10 - 1.5 * (l - 1) },
  ];
  const SLAM_LEAP = 100; // how high a Ground Slam from the ground leaps (no height bonus below this)
  const ABILITY_KEYS = { shift: "dash", q: "pound", e: "nova", r: "puddle" };

  // ---------- Enemy types ----------
  const ENEMIES = {
    slime:    { color: "#ff2e4d", r: 16, hp: 20, speed: 95,  dmg: 10, juice: 3,  minWave: 1, hop: { every: [0.7, 1.2], power: 380 } },
    zippy:    { color: "#ffe100", r: 11, hp: 10, speed: 170, dmg: 6,  juice: 2,  minWave: 2, accel: 10, sag: 0.76 },
    spitter:  { color: "#a33bff", r: 18, hp: 30, speed: 60,  dmg: 8,  juice: 7,  minWave: 3, ranged: true },
    splitter: { color: "#00c8ff", r: 24, hp: 50, speed: 70,  dmg: 12, juice: 9,  minWave: 4, splits: true, hop: { every: [1, 1.6], power: 330 } },
    brute:    { color: "#ff7a00", r: 40, hp: 180, speed: 45, dmg: 25, juice: 30, minWave: 6, hop: { every: [2, 3], power: 420 }, sag: 0.56 },
    // Lobs goo bombs that land where you are and leave a burning, sticky puddle.
    bomber:   { color: "#2962ff", r: 50, hp: 260, speed: 40, dmg: 18, juice: 45, minWave: 8, bomber: true, sag: 0.56 },
    // Sucks you in toward its mouth, then belches a fan of goo at you.
    gulper:   { color: "#ff1fb4", r: 62, hp: 380, speed: 35, dmg: 30, juice: 65, minWave: 11, gulper: true, hop: { every: [2.5, 3.5], power: 380 }, sag: 0.55 },
    // Shows up on its own every BOSS_EVERY waves (never from normal spawns).
    boss:     { color: "#ff1a1a", r: 75, hp: 200, speed: 70, dmg: 30, juice: 100, minWave: Infinity, boss: true, hop: { every: [2.2, 3.2], power: 700 }, sag: 0.55 },
  };
  ENEMIES.finalBoss = { ...ENEMIES.boss, color: "#8a1cff" };
  const BOSS_EVERY = 5;
  // Wave 25's boss is the final boss: it has every attack. Bosses after it only get more health and damage.
  const FINAL_TIER = 5;
  const BOSS_JUICE_GROWTH = 2.5;

  resetWorld((Math.random() * 2 ** 31) | 0);

  // ---------- State ----------
  let state, player;
  const titleBlob = newBody(CX, CY, 40);
  let titleHop = 0.5;

  function newPlayer() {
    // (Spread, not Object.assign: adding this many properties to an existing object puts it in
    // V8's slow dictionary mode, which made every physics access several times slower.)
    return {
      ...newBody(CX, CY, 18),
      fineSkin: true, // the player grows, so always use the detailed skin
      baseR: 18, hp: 100, maxHp: 100, speed: 220, speedMult: 1, accel: 10,
      fireDelay: 0.45, fireTimer: 0, dmg: 10, dmgMult: 1, shots: 1, pierce: 0,
      magnet: 90, juiceMult: 1, dmgTaken: 1, regen: 0, aura: 0, splash: 0, vamp: 0.5, jump: 560, stompMult: 1,
      bounces: 0, homing: 0, crit: 0, luck: 1, sticky: 0, orbiters: 0, trail: 0, thorns: 0, airJumps: 0, jumpsLeft: 0, lives: 0,
      cdMult: 1, cd: { dash: 0, pound: 0, nova: 0, puddle: 0 }, dash: null, pound: null, trailTimer: 0, orbs: [], rareT: { lightning: 1, meteor: 1, frost: 1, blackhole: 1 },
      juice: 0, totalJuice: 0, size: 18, level: 1, xpNeeded: 10, invuln: 0, upgrades: {}, flow: true,
    };
  }

  function reset() {
    clearDamageNumbers();
    if (state) for (const e of state.enemies) destroyEnemy(e);
    resetWorld((Math.random() * 2 ** 31) | 0);
    for (const k in abilityPress) delete abilityPress[k];
    player = newPlayer();
    $("banner").classList.add("hidden");
    cam.x = player.x; cam.y = player.y;
    state = {
      mode: "play", time: 0, wave: 1, waveTimer: 0, spawnTimer: 0, kills: 0,
      enemies: [], bullets: [], enemyBullets: [], drops: [], particles: [], puddles: [], rings: [], bolts: [], meteors: [], holes: [], pendingLevels: 0, shake: 0, dmgNums: [],
    };
  }

  // ---------- Spawning ----------
  // New blobs drop out of the sky so you can see them splat onto the ground.
  function spawnEnemy(type, x, y, scale = 1) {
    const t = ENEMIES[type];
    const r = t.r * Math.sqrt(scale);
    if (x === undefined) {
      for (let tries = 0; tries < 12; tries++) {
        const ang = rand(0, Math.PI * 2), d = rand(650, 1000);
        x = player.x + Math.cos(ang) * d;
        y = player.y + Math.sin(ang) * d;
        if (!insideObstacle(x, y, r + 10)) break;
      }
    }
    const hpScale = 1 + (state.wave - 1) * 0.18;
    const hp = t.hp * hpScale * scale;
    const e = {
      ...newBody(x, y, r),
      type, hp, maxHp: hp, speed: t.speed * rand(0.9, 1.1), accel: t.accel || 6,
      dmg: t.dmg * (1 + (state.wave - 1) * 0.08), juice: t.juice * scale * (1 + (state.wave - 1) * 0.15), color: t.color, boss: t.boss,
      ranged: t.ranged, bomber: t.bomber, gulper: t.gulper, atkTimer: rand(2, 4), splits: t.splits && scale >= 1, hop: t.hop, hopTimer: rand(0.3, 1.2),
      shootTimer: rand(1, 3), flash: 0, face: 0, slowT: 0, slowAmt: 0, orbCd: 0, sag: t.sag,
      // Set later by fights/bosses; listed here so every enemy keeps the same shape (see newBody).
      frozenT: 0, airT: 0, atkT: null, lastAtk: null, attack: null, tier: 0, stompHit: 0, stompLock: false, touchPlayer: null,
      mesh: makeBlob(t.color), hpBar: makeHpBar(),
    };
    e.z = scale < 1 ? r : rand(250, 450);
    state.enemies.push(e);
    return e;
  }

  function destroyEnemy(e) {
    removeBlob(e.mesh);
    scene.remove(e.hpBar.bg, e.hpBar.fg);
  }

  function pickEnemyType() {
    const avail = Object.keys(ENEMIES).filter((k) => ENEMIES[k].minWave <= state.wave);
    const weights = avail.map((k) => (k === "slime" ? 4 : k === "brute" ? 0.6 : k === "bomber" ? 0.4 : k === "gulper" ? 0.3 : 1.5));
    let r = rand(0, weights.reduce((a, b) => a + b, 0));
    for (let i = 0; i < avail.length; i++) { if ((r -= weights[i]) <= 0) return avail[i]; }
    return "slime";
  }

  // Steer a walking blob around obstacles instead of grinding into them.
  function steer(b, dx, dy) {
    let sx = dx, sy = dy;
    for (const o of obstaclesNear(b.x, b.y, b.r + 80)) {
      if (o.h - (b.z - b.r) < b.r * CLIMB * 0.8) continue; // small enough to climb over
      const s = sideSurface(o, b.x, b.y, b.z, dx, dy);
      const gap = s.d - b.r;
      const toward = -(s.nx * dx + s.ny * dy);
      if (gap > 80 || toward <= 0) continue;
      const wgt = (1 - Math.max(0, gap) / 80) * toward * 1.5;
      let tx = -s.ny, ty = s.nx;
      if (tx * dx + ty * dy < 0) { tx = -tx; ty = -ty; }
      sx += (tx + s.nx) * wgt; sy += (ty + s.ny) * wgt;
    }
    const L = Math.hypot(sx, sy) || 1;
    return [sx / L, sy / L];
  }

  // ---------- Combat ----------
  const BULLET_LIFE = 10;
  function fireBullet(a, dmgScale = 1) {
    const speed = 560;
    const crit = Math.random() < player.crit;
    state.bullets.push({
      x: player.x + Math.cos(a) * player.r, y: player.y + Math.sin(a) * player.r,
      vx: Math.cos(a) * speed, vy: Math.sin(a) * speed,
      r: (5 + player.r * 0.12) * (crit ? 1.3 : 1),
      dmg: player.dmg * player.dmgMult * (player.r / player.baseR) ** 0.5 * dmgScale * (crit ? 2 : 1),
      // Goo flies just above whatever you're standing on, so shots fired mid-air pass over blobs below.
      pierce: player.pierce, bounces: player.bounces, crit, life: BULLET_LIFE, hit: new Set(), h: Math.max(12, player.z - player.r + 12),
    });
  }

  function shoot() {
    const base = Math.atan2(aim.y - player.y, aim.x - player.x);
    const spread = 0.18;
    for (let i = 0; i < player.shots; i++) fireBullet(base + (i - (player.shots - 1) / 2) * spread);
  }

  function slowEnemy(e, amount, time) {
    e.slowAmt = e.slowT > 0 ? Math.max(e.slowAmt, amount) : amount;
    e.slowT = Math.max(e.slowT, time);
  }

  // Expanding ring that damages and flings every blob it reaches.
  function shockwave(x, y, radius, dmg, knock, color) {
    state.rings.push({ x, y, r: 10, maxR: radius, life: 0.35, maxLife: 0.35, color });
    for (const e of state.enemies) {
      if (e.dead) continue;
      const dx = e.x - x, dy = e.y - y, d = Math.hypot(dx, dy) || 1;
      if (d > radius + e.r) continue;
      damageEnemy(e, dmg * (1 - 0.5 * d / (radius + e.r)));
      const kb = knock * Math.min(1.5, 18 / e.r);
      e.vx += (dx / d) * kb; e.vy += (dy / d) * kb; e.vz += kb * 0.6;
    }
  }

  function useAbility(id) {
    const l = player.upgrades[id] || 0;
    if (!l || player.cd[id] > 0) return;
    if (id === "dash") {
      let dx = player.desX, dy = player.desY;
      if (Math.hypot(dx, dy) < 1) { dx = aim.x - player.x; dy = aim.y - player.y; }
      const L = Math.hypot(dx, dy) || 1;
      player.dash = { t: 0.22, dx: dx / L, dy: dy / L, hit: new Set(), dmg: POWER.dash(l).dmg };
      player.invuln = Math.max(player.invuln, 0.35);
    } else if (id === "pound") {
      if (player.pound) return;
      player.pound = { phase: player.grounded ? "rise" : "fall", t: 0.22, l, peak: player.z - player.r };
      if (player.grounded) player.vz = 650;
    } else if (id === "nova") {
      const { globs: n, power } = POWER.nova(l);
      const off = rand(0, Math.PI * 2);
      for (let i = 0; i < n; i++) fireBullet(off + (i / n) * Math.PI * 2, power);
      splat(player.x, player.y, player.z, "#b5ffc5", 12);
    } else if (id === "puddle") {
      const P = POWER.puddle(l);
      state.puddles.push(newPuddle({ x: player.x, y: player.y, z: player.z - player.r, r: P.size, life: P.lasts, maxLife: P.lasts, dps: P.dps * player.dmgMult, slow: 0.5, color: "#3dff8b" }));
    }
    player.cd[id] = ABILITIES.find((a) => a.id === id).cd(l) * player.cdMult;
  }

  // ---------- Rare upgrade effects ----------
  function nearestEnemies(x, y, range, skip) {
    return state.enemies.filter((e) => !e.dead && !skip.has(e) && Math.hypot(e.x - x, e.y - y) < range)
      .sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y));
  }

  // Jagged bolt between two points, stored as line segments.
  function addBolt(a, b) {
    const pts = [], n = 7;
    const len = Math.hypot(b.x - a.x, b.y - a.y, b.h - a.h);
    for (let i = 0; i <= n; i++) {
      const t = i / n, j = i === 0 || i === n ? 0 : len * 0.08;
      pts.push([a.x + (b.x - a.x) * t + rand(-j, j), a.h + (b.h - a.h) * t + rand(-j, j), a.y + (b.y - a.y) * t + rand(-j, j)]);
    }
    state.bolts.push({ pts, life: 0.3 });
  }

  function updateRares(dt) {
    const U = player.upgrades, T = player.rareT, dm = player.dmgMult;
    for (const k in T) if (U[k]) T[k] -= dt;

    if (U.lightning && T.lightning <= 0) {
      const l = U.lightning, hit = new Set();
      let from = { x: player.x, y: player.y, h: player.z + player.r };
      let target = nearestEnemies(player.x, player.y, 600, hit)[0];
      if (target) {
        // Strike from the sky onto the first blob, then hop between blobs.
        addBolt({ x: target.x + rand(-40, 40), y: target.y + rand(-40, 40), h: 900 }, { x: target.x, y: target.y, h: target.z });
        for (let i = 0; i < POWER.lightning(l).hits && target; i++) {
          if (i > 0) addBolt(from, { x: target.x, y: target.y, h: target.z });
          hit.add(target);
          damageEnemy(target, POWER.lightning(l).dmg * dm);
          splat(target.x, target.y, target.z, "#fff36b", 6);
          from = { x: target.x, y: target.y, h: target.z };
          target = nearestEnemies(target.x, target.y, 300, hit)[0];
        }
        state.shake = Math.max(state.shake, 4);
        T.lightning = POWER.lightning(l).every;
      }
    }

    if (U.meteor && T.meteor <= 0) {
      const l = U.meteor, near = nearestEnemies(player.x, player.y, 700, new Set());
      if (near.length) {
        const e = near[Math.floor(Math.random() * Math.min(near.length, 6))];
        state.meteors.push({ x: e.x + rand(-30, 30), y: e.y + rand(-30, 30), h: 1100, vh: -900, r: 22 + 6 * l, l });
        T.meteor = POWER.meteor(l).every;
      }
    }
    for (const m of state.meteors) {
      m.vh -= 1400 * dt; m.h += m.vh * dt;
      if (m.h <= m.r * 0.5) {
        m.done = true;
        shockwave(m.x, m.y, POWER.meteor(m.l).blast, POWER.meteor(m.l).dmg * dm, 260, "#7dff9a");
        splat(m.x, m.y, 10, "#7dff9a", 18);
        state.puddles.push(newPuddle({ x: m.x, y: m.y, r: 60 + 15 * m.l, life: 2.5, maxLife: 2.5, dps: POWER.meteor(m.l).goo * dm, slow: 0.3, color: "#3dff8b" }));
        state.shake = Math.max(state.shake, 8);
      }
    }
    state.meteors = state.meteors.filter((m) => !m.done);

    if (U.frost && T.frost <= 0) {
      const l = U.frost, R = POWER.frost(l).reach;
      state.rings.push({ x: player.x, y: player.y, r: 10, maxR: R, life: 0.4, maxLife: 0.4, color: "#9be7ff" });
      for (const e of state.enemies) {
        if (e.dead || Math.hypot(e.x - player.x, e.y - player.y) > R + e.r) continue;
        damageEnemy(e, POWER.frost(l).dmg * dm);
        // Bosses are too big to freeze solid: they just slow to half speed instead.
        if (e.boss) slowEnemy(e, 0.5, POWER.frost(l).freeze);
        else e.frozenT = Math.max(e.frozenT || 0, POWER.frost(l).freeze);
        splat(e.x, e.y, e.z, "#d8f6ff", 4);
      }
      T.frost = 5;
    }

    if (U.blackhole && T.blackhole <= 0) {
      const l = U.blackhole, B = POWER.blackhole(l), life = B.lasts;
      // Opens at a random spot around you.
      const a = rand(0, Math.PI * 2), d = player.r + rand(80, 380);
      const hx = player.x + Math.cos(a) * d, hy = player.y + Math.sin(a) * d;
      state.holes.push({ x: hx, y: hy, r: B.size, life, maxLife: life, pull: B.pull, dps: B.dps * dm });
      T.blackhole = 7;
    }
    for (const h of state.holes) {
      h.life -= dt;
      for (const e of state.enemies) {
        if (e.dead) continue;
        const dx = h.x - e.x, dy = h.y - e.y, d = Math.hypot(dx, dy) || 1;
        if (d > h.r + e.r) continue;
        const k = h.pull * (1 - d / (h.r + e.r)) * Math.min(1.5, 20 / e.r) * dt;
        e.vx += (dx / d) * k * 6; e.vy += (dy / d) * k * 6;
        damageEnemy(e, h.dps * dt);
      }
    }
    state.holes = state.holes.filter((h) => h.life > 0);
    for (const b of state.bolts) b.life -= dt;
    state.bolts = state.bolts.filter((b) => b.life > 0);
  }

  // Floating "-x" damage numbers. Hitting the same blob again before its number fades
  // adds to the total and sends the number back to its starting spot.
  const DMG_NUM_LIFE = 0.9;
  function showDamage(target, amount, isPlayer) {
    if (amount <= 0) return;
    let n = target.dmgNum;
    if (!n || n.t >= DMG_NUM_LIFE) {
      const el = document.createElement("div");
      el.className = isPlayer ? "dmg-num player" : "dmg-num";
      $("dmg-nums").appendChild(el);
      n = target.dmgNum = { target, el, total: 0, t: 0, x: target.x, y: target.y, z: target.z, r: target.r, shown: "" };
      state.dmgNums.push(n);
    }
    n.total += amount;
    n.t = 0;
  }
  function clearDamageNumbers() {
    $("dmg-nums").innerHTML = "";
    if (state) state.dmgNums.length = 0;
  }

  function damageEnemy(e, amount) {
    if (!e.dead) showDamage(e, Math.min(amount, Math.max(0, e.hp)), false);
    e.hp -= amount;
    if (e.hp <= 0 && !e.dead) killEnemy(e);
  }

  function killEnemy(e) {
    e.dead = true;
    state.kills++;
    splat(e.x, e.y, e.z, e.color, 20);
    // Lots of juice is split into fewer, more valuable drops.
    const drops = clamp(Math.round(e.juice), 1, e.boss ? 40 : 15);
    for (let i = 0; i < drops; i++) {
      const a = rand(0, Math.PI * 2), s = rand(40, e.boss ? 320 : 160);
      state.drops.push({ x: e.x, y: e.y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, color: e.color, value: e.juice / drops, age: 0, h: e.z, vh: rand(150, 300) });
    }
    if (e.boss) { state.shake = Math.max(state.shake, 25); showBanner(e.type === "finalBoss" ? "FINAL BOSS SQUISHED!" : "BOSS SQUISHED!"); }
    if (e.splits) {
      for (let i = 0; i < 2; i++) {
        const piece = spawnEnemy(e.type, e.x + rand(-15, 15), e.y + rand(-15, 15), 0.45);
        piece.z = e.z; piece.vz = 380; piece.vx = rand(-220, 220); piece.vy = rand(-220, 220);
      }
    }
  }

  function splat(x, y, h, color, n) {
    for (let i = 0; i < n; i++) {
      const a = rand(0, Math.PI * 2), s = rand(50, 250);
      state.particles.push({ x, y, h, vx: Math.cos(a) * s, vy: Math.sin(a) * s, vh: rand(100, 350), r: rand(2, 6), color, life: rand(0.5, 0.9) });
    }
  }

  // Hard is the original game; Normal and Easy scale down damage taken.
  const DIFFICULTIES = { easy: { name: "Easy", dmg: 1 / 3 }, normal: { name: "Normal", dmg: 2 / 3 }, hard: { name: "Hard", dmg: 1 } };
  let difficulty = DIFFICULTIES[localStorage.getItem("bloblike-difficulty")] ? localStorage.getItem("bloblike-difficulty") : "normal";
  function setDifficulty(d) {
    difficulty = d;
    localStorage.setItem("bloblike-difficulty", d);
    for (const b of document.querySelectorAll(".diff-btn")) b.classList.toggle("selected", b.dataset.diff === d);
  }
  for (const b of document.querySelectorAll(".diff-btn")) b.onclick = () => setDifficulty(b.dataset.diff);
  setDifficulty(difficulty);

  // ---------- Boss attacks ----------
  // Each boss is one tier higher than the last (wave 5 = tier 1, wave 10 = tier 2, ...).
  // Higher tiers unlock new attacks and make every attack bigger, faster and more frequent.
  // Below half HP a boss gets angry and attacks even more often.
  const BOSS_ATTACKS = [
    { id: "spray", tier: 1 },  // rings of goo flying outward, with gaps to slip through
    { id: "charge", tier: 2 }, // winds up, then rams straight at you
    { id: "rain", tier: 3 },   // goo globs fall where you're standing (red circles show where)
    { id: "spiral", tier: 4 }, // a spinning stream of goo
    { id: "summon", tier: 5 }, // calls in a pack of minions
    { id: "quake", tier: 5 },  // three growing slams in a row: time your jumps
  ];
  function bossShot(e, a, speed, tier) {
    state.enemyBullets.push({ x: e.x + Math.cos(a) * e.r, y: e.y + Math.sin(a) * e.r, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed,
      r: 9 + tier, dmg: e.dmg * 0.5, life: 4, h: Math.max(14, e.z - e.r * 0.5) });
  }
  function bossBrain(e, dt, dx, dy, d) {
    const T = e.tier, angry = e.hp < e.maxHp * 0.5;
    const slam = (R) => {
      state.rings.push({ x: e.x, y: e.y, r: 10, maxR: R, life: 0.45, maxLife: 0.45, color: "#ff4b4b" });
      state.shake = Math.max(state.shake, 10);
      splat(e.x, e.y, 5, e.color, 20);
      if (d < R + player.r && player.z - player.r < 25 && hurtPlayer(e.dmg * 0.8)) {
        player.vx += (-dx / d) * 500; player.vy += (-dy / d) * 500; player.vz += 300;
      }
    };
    // Ground slam whenever it lands from a hop: jump or get out of the red ring.
    if (!e.grounded) e.airT = (e.airT || 0) + dt;
    else if (e.airT > 0.35) {
      e.airT = 0;
      slam(e.r + 190 + 40 * T);
      if (T >= 3) for (let i = 0; i < 6 + 2 * T; i++) bossShot(e, (i / (6 + 2 * T)) * Math.PI * 2, 180 + 20 * T, T);
    } else e.airT = 0;

    const A = e.attack;
    if (!A) {
      e.atkT = (e.atkT ?? 2) - dt * (angry ? 1.6 : 1);
      if (e.atkT > 0 || d > 900) return;
      const opts = BOSS_ATTACKS.filter((k) => k.tier <= T && k.id !== e.lastAtk);
      const id = (opts.length ? opts : BOSS_ATTACKS.filter((k) => k.tier <= T))[Math.floor(rand(0, opts.length || 1))].id;
      e.lastAtk = id;
      e.atkT = Math.max(1.4, 4.2 - 0.5 * T);
      e.attack = { id, t: 0, n: 0, aim: Math.atan2(dy, dx) };
      if (id === "charge") e.flash = 0.7;
      return;
    }
    A.t += dt;
    if (A.id === "spray") {
      // 1 ring at tier 1, then more rings (each rotated) as tiers go up.
      const rings = Math.min(1 + Math.floor(T / 2) + (angry ? 1 : 0), 5), n = 10 + 3 * T;
      e.desX = e.desY = 0;
      if (A.t > 0.35 + A.n * 0.45 && A.n < rings) {
        const off = rand(0, Math.PI * 2);
        for (let i = 0; i < n; i++) bossShot(e, off + (i / n) * Math.PI * 2, 170 + 25 * T, T);
        e.flash = 0.1; A.n++;
      }
      if (A.n >= rings) e.attack = null;
    } else if (A.id === "charge") {
      const charges = T >= 4 || angry ? 2 : 1;
      if (A.t < 0.7) { e.desX = e.desY = 0; A.aim = Math.atan2(dy, dx); e.face = A.aim; return; }
      if (A.t < 1.3) {
        const spd = 520 + 70 * T;
        e.desX = e.vx = Math.cos(A.aim) * spd; e.desY = e.vy = Math.sin(A.aim) * spd;
        if (Math.random() < 0.5) splat(e.x, e.y, 5, e.color, 1);
        return;
      }
      if (++A.n < charges) { A.t = 0.2; e.flash = 0.5; } else e.attack = null;
    } else if (A.id === "rain") {
      const n = 3 + 2 * T, fall = Math.max(0.75, 1.3 - 0.1 * T);
      if (A.n === 0) {
        for (let i = 0; i < n; i++) {
          // First glob lands right where you are, the rest scatter around and ahead of you.
          const lead = i === 0 ? 0 : rand(0, 0.6);
          const x = player.x + player.vx * lead + (i ? rand(-160, 160) : 0), y = player.y + player.vy * lead + (i ? rand(-160, 160) : 0);
          const blast = 55 + 5 * T;
          state.rings.push({ x, y, r: blast, maxR: blast, life: fall, maxLife: fall, color: "#ff4b4b", fixed: true });
          state.rings.push({ x, y, r: 0, maxR: blast, life: fall, maxLife: fall, color: "#ff9b9b" });
          state.enemyBullets.push({ x, y, vx: 0, vy: 0, vh: -650 / fall, r: 16, dmg: e.dmg * 0.7, life: fall + 1, h: 650, blast });
        }
        A.n = 1;
      }
      if (A.t > 0.4) e.attack = null;
    } else if (A.id === "spiral") {
      const dur = 2 + 0.3 * T, arms = T >= FINAL_TIER ? 3 : 2;
      e.desX = e.desY = 0;
      while (A.n < A.t * (10 + T)) {
        for (let k = 0; k < arms; k++) bossShot(e, A.n * 0.35 + (k / arms) * Math.PI * 2, 200 + 15 * T, T);
        A.n++;
      }
      if (A.t > dur) e.attack = null;
    } else if (A.id === "summon") {
      e.desX = e.desY = 0;
      if (A.n === 0) {
        for (let i = 0; i < 4 + (angry ? 2 : 0); i++) {
          const a = rand(0, Math.PI * 2);
          spawnEnemy(Math.random() < 0.5 ? "zippy" : "slime", e.x + Math.cos(a) * (e.r + 80), e.y + Math.sin(a) * (e.r + 80));
        }
        e.flash = 0.3; A.n = 1;
      }
      if (A.t > 0.6) e.attack = null;
    } else if (A.id === "quake") {
      e.desX = e.desY = 0;
      if (A.n === 0 && A.t < 0.1) e.flash = 0.5;
      if (A.n < 3 && A.t > 0.6 + A.n * 0.6) { slam(e.r + 160 + A.n * 140); A.n++; }
      if (A.n >= 3 && A.t > 2.2) e.attack = null;
    }
  }

  function bigEnemyAttack(e, dt, dx, dy, d) {
    const A = e.attack;
    if (!A) {
      e.atkTimer -= dt;
      if (e.atkTimer > 0 || d > 650) return;
      e.attack = { t: 0, n: 0 };
      return;
    }
    A.t += dt;
    e.desX = e.desY = 0;
    if (e.bomber) {
      // Three bombs, one aimed right at you and two near you.
      if (A.n === 0 && A.t > 0.4) {
        const fall = 1.1;
        for (let i = 0; i < 3; i++) {
          const x = player.x + player.vx * 0.4 + (i ? rand(-140, 140) : 0), y = player.y + player.vy * 0.4 + (i ? rand(-140, 140) : 0);
          state.rings.push({ x, y, r: 50, maxR: 50, life: fall, maxLife: fall, color: "#2962ff", fixed: true });
          state.enemyBullets.push({ x: e.x, y: e.y, vx: (x - e.x) / fall, vy: (y - e.y) / fall, vh: 0, r: 14, dmg: e.dmg, life: fall + 1,
            h: e.z + e.r, blast: 50, lob: { t: 0, fall, h0: e.z + e.r }, puddle: e.dmg * 0.6, color: "#2962ff" });
        }
        splat(e.x, e.y, e.z + e.r, e.color, 10);
        A.n = 1;
      }
      if (A.t > 0.9) { e.attack = null; e.atkTimer = rand(3.5, 5); }
    } else {
      // Belly flop: crouch, leap at where you're standing, and slam down with a burst of goo.
      const R = e.r + 110, fly = 1.0;
      if (A.n === 0 && A.t > 0.5) {
        A.tx = player.x + player.vx * 0.3; A.ty = player.y + player.vy * 0.3;
        e.vx = (A.tx - e.x) / fly; e.vy = (A.ty - e.y) / fly; e.vz = (PHYS.gravity * fly) / 2;
        state.rings.push({ x: A.tx, y: A.ty, r: R, maxR: R, life: fly, maxLife: fly, color: "#ff1fb4", fixed: true });
        splat(e.x, e.y, 5, e.color, 10);
        A.n = 1;
      } else if (A.n === 1) {
        e.desX = e.vx; e.desY = e.vy;
        if (A.t > 0.5 + fly * 0.6 && e.grounded) {
          const px = player.x - e.x, py = player.y - e.y, pd = Math.hypot(px, py) || 1;
          state.rings.push({ x: e.x, y: e.y, r: 10, maxR: R, life: 0.4, maxLife: 0.4, color: "#ff1fb4" });
          state.shake = Math.max(state.shake, 10);
          splat(e.x, e.y, 5, e.color, 20);
          if (pd < R + player.r && player.z - player.r < 25 && hurtPlayer(e.dmg)) {
            player.vx += (px / pd) * 450; player.vy += (py / pd) * 450; player.vz += 280;
          }
          for (let i = 0; i < 10; i++) {
            const a = (i / 10) * Math.PI * 2;
            state.enemyBullets.push({ x: e.x + Math.cos(a) * e.r, y: e.y + Math.sin(a) * e.r, vx: Math.cos(a) * 260, vy: Math.sin(a) * 260, r: 10, dmg: e.dmg * 0.4, life: 2.5, h: 14 });
          }
          A.n = 2;
        }
      }
      if (A.n === 2 || A.t > 4) { e.attack = null; e.atkTimer = rand(4, 6); }
    }
  }

  let bannerTimer = 0;
  function showBanner(text) {
    $("banner").textContent = text;
    $("banner").classList.remove("hidden");
    clearTimeout(bannerTimer);
    bannerTimer = setTimeout(() => $("banner").classList.add("hidden"), 3000);
  }

  function hurtPlayer(amount) {
    if (player.invuln > 0) return false;
    const dealt = amount * DIFFICULTIES[difficulty].dmg * player.dmgTaken;
    showDamage(player, dealt, true);
    player.hp -= dealt;
    player.invuln = 0.5;
    state.shake = 12;
    splat(player.x, player.y, player.z, "#7dff9a", 10);
    if (player.hp <= 0) {
      if (player.lives > 0) {
        player.lives--;
        player.hp = player.maxHp * 0.5;
        player.invuln = 2;
        state.shake = 20;
        splat(player.x, player.y, player.z, "#ffffff", 30);
        shockwave(player.x, player.y, 260, 50 * player.dmgMult, 700, "#ffffff");
      } else gameOver();
    }
    return true;
  }

  const MAX_R = 100;
  function absorb(drop) {
    const v = drop.value * player.juiceMult;
    player.juice += v;
    player.totalJuice += v;
    player.hp = Math.min(player.maxHp, player.hp + player.vamp);
    // Grow with total juice absorbed (diminishing returns so you don't fill the screen).
    // Your body (and the Size number) stops growing at MAX_R.
    player.size = player.baseR + Math.sqrt(player.totalJuice) * 1.6;
    player.r = Math.min(MAX_R, player.size);
    player.m = player.r * player.r;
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
    const pool = UPGRADES.filter((u) => (player.upgrades[u.id] || 0) < u.max && (!u.req || u.req(player)));
    currentChoices = [];
    while (currentChoices.length < 3 && pool.length) {
      // Luck multiplies the odds of each tier above Common (more so for rarer tiers).
      const w = pool.map((u) => TIERS[u.tier].weight * player.luck ** Object.keys(TIERS).indexOf(u.tier));
      let r = Math.random() * w.reduce((a, b) => a + b, 0), i = 0;
      while ((r -= w[i]) > 0 && i < pool.length - 1) i++;
      currentChoices.push(pool.splice(i, 1)[0]);
    }
    if (!currentChoices.length) { state.pendingLevels = 0; return; }
    state.mode = "levelup";
    const box = $("choices");
    box.innerHTML = "";
    currentChoices.forEach((u, i) => {
      const el = document.createElement("div");
      const lvl = player.upgrades[u.id] || 0;
      let desc = typeof u.desc === "function" ? u.desc(lvl) : u.desc;
      if (POWER_STATS[u.id]) desc += powerStatsHtml(u.id, lvl);
      el.className = `choice tier-${u.tier}`;
      el.innerHTML = `<div class="key">[${i + 1}] ${"★".repeat(Object.keys(TIERS).indexOf(u.tier))}${u.tier === "common" ? "" : " "}${TIERS[u.tier].name.toUpperCase()}${u.ability ? " ABILITY" : ""}</div><div class="icon">${u.icon}</div><div class="name">${u.name}</div><div class="desc">${desc}</div><div class="lvl">Lv ${lvl} → ${lvl + 1}</div>`;
      el.onclick = () => pickUpgrade(i);
      box.appendChild(el);
    });
    $("levelup").classList.remove("hidden");
  }

  // "Damage 25 → 40" rows (just the values for a brand-new power), changes highlighted.
  function powerStatsHtml(id, lvl) {
    const rows = POWER_STATS[id].map(([label, f]) => {
      const next = f(lvl + 1);
      if (!lvl) return `<tr><td>${label}</td><td class="new">${next}</td></tr>`;
      const now = f(lvl), up = String(now) !== String(next);
      return `<tr${up ? "" : ' class="same"'}><td>${label}</td><td>${now}${up ? ` → <span class="new">${next}</span>` : ""}</td></tr>`;
    });
    return `<table class="stats">${rows.join("")}</table>`;
  }

  function pickUpgrade(i) {
    const u = currentChoices[i];
    if (!u || state.mode !== "levelup") return;
    u.apply(player);
    player.upgrades[u.id] = (player.upgrades[u.id] || 0) + 1;
    player.hp = Math.min(player.hp, player.maxHp);
    state.pendingLevels--;
    renderUpgradeIcons();
    $("levelup").classList.add("hidden");
    state.mode = "play";
    if (state.pendingLevels > 0) openLevelUp();
  }

  function gameOver() {
    state.mode = "over";
    const t = Math.floor(state.time);
    $("final-stats").innerHTML =
      `Difficulty: ${DIFFICULTIES[difficulty].name}<br>` +
      `Survived: ${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}<br>` +
      `Wave reached: ${state.wave}<br>Blobs squished: ${state.kills}<br>` +
      `Level: ${player.level}<br>Juice slurped: ${Math.floor(player.totalJuice)}`;
    $("gameover").classList.remove("hidden");
  }

  // Called for every touching pair during physics; records stomps and bumps involving the player.
  function onTouch(a, b, nUp, nx, ny, vn) {
    let e, s;
    if (a === player) { e = b; s = 1; } else if (b === player) { e = a; s = -1; } else return;
    // (nx, ny, nUp) * s points from the enemy toward the player.
    if (nUp * s > 0.5 && vn < -250) e.stompHit = Math.max(e.stompHit || 0, -vn);
    else e.touchPlayer = { nx: nx * s, ny: ny * s };
  }

  // ---------- Update ----------
  const GRAVITY = 1200;

  function update(dt) {
    state.time += dt;

    // Waves: every 30s difficulty goes up.
    state.waveTimer += dt;
    if (state.waveTimer > 30) {
      state.waveTimer = 0; state.wave++;
      if (state.wave % BOSS_EVERY === 0) {
        const tier = state.wave / BOSS_EVERY, extra = Math.max(0, tier - FINAL_TIER);
        const boss = spawnEnemy(tier === FINAL_TIER ? "finalBoss" : "boss", undefined, undefined, 1 + (Math.min(tier, FINAL_TIER) - 1) * 0.5);
        boss.tier = Math.min(tier, FINAL_TIER);
        boss.juice *= BOSS_JUICE_GROWTH ** (tier - 1); // each boss is worth a lot more than the last
        boss.hp = boss.maxHp *= 1.5 ** extra;
        boss.dmg *= 1.25 ** extra;
        showBanner(tier === FINAL_TIER ? "FINAL BOSS!" : `BOSS WAVE ${state.wave}!`);
      }
    }
    state.spawnTimer -= dt;
    const maxEnemies = 10 + state.wave * 4;
    if (state.spawnTimer <= 0 && state.enemies.length < maxEnemies) {
      const batch = 1 + Math.floor(state.wave / 3);
      for (let i = 0; i < batch; i++) spawnEnemy(pickEnemyType());
      state.spawnTimer = Math.max(0.7, 2.6 - state.wave * 0.12);
    }

    // Player input is relative to the camera. Bigger = slightly slower.
    let ix = 0, iy = 0;
    if (keys["w"]) iy++;
    if (keys["s"]) iy--;
    if (keys["a"]) ix--;
    if (keys["d"]) ix++;
    const sin = Math.sin(cam.yaw), cos = Math.cos(cam.yaw);
    let mx = -sin * iy + cos * ix, my = -cos * iy - sin * ix;
    const len = Math.hypot(mx, my) || 1;
    const spd = player.speed * player.speedMult * Math.max(0.6, 1 - (player.r - player.baseR) / 300) * (player.slowT > 0 ? 0.55 : 1);
    player.desX = (mx / len) * spd;
    player.desY = (my / len) * spd;
    jumpBuffer -= dt;
    if (player.grounded) player.jumpsLeft = player.airJumps;
    if (jumpBuffer > 0 && (player.grounded || player.jumpsLeft > 0)) {
      if (!player.grounded) { player.jumpsLeft--; splat(player.x, player.y, player.z - player.r, "#b5ffc5", 8); }
      player.vz = player.jump * Math.sqrt(player.r / player.baseR); jumpBuffer = 0;
    }
    player.invuln -= dt;
    player.hp = Math.min(player.maxHp, player.hp + player.regen * dt);

    // Active abilities
    for (const a of ABILITIES) player.cd[a.id] = Math.max(0, player.cd[a.id] - dt);
    for (const id in abilityPress) { useAbility(id); delete abilityPress[id]; }
    if (player.dash) {
      const spd = 950;
      player.vx = player.desX = player.dash.dx * spd;
      player.vy = player.desY = player.dash.dy * spd;
      player.dash.t -= dt;
      splat(player.x, player.y, player.z, "#7dff9a", 1);
    }
    if (player.pound) {
      player.desX *= 0.3; player.desY *= 0.3;
      if (player.pound.phase === "rise" && (player.pound.t -= dt) <= 0) player.pound.phase = "fall";
      player.pound.peak = Math.max(player.pound.peak, player.z - player.r);
      if (player.pound.phase === "fall") player.vz = Math.min(player.vz, -1500);
    }

    // Enemy brains
    for (const e of state.enemies) {
      const dx = player.x - e.x, dy = player.y - e.y, d = Math.hypot(dx, dy) || 1;
      let dirX = dx / d, dirY = dy / d;
      if (e.ranged && d < 260) { dirX = -dirX; dirY = -dirY; } // spitters keep distance
      e.flash -= dt;
      // Frozen blobs are stuck solid: no moving, hopping, shooting or attacking until they thaw.
      if (e.frozenT > 0) { e.frozenT -= dt; e.desX = e.desY = 0; continue; }
      [dirX, dirY] = steer(e, dirX, dirY);
      const slowMult = e.slowT > 0 ? 1 - e.slowAmt : 1;
      e.slowT -= dt;
      e.desX = dirX * e.speed * slowMult; e.desY = dirY * e.speed * slowMult;
      e.face = Math.atan2(dy, dx);
      if (e.boss) bossBrain(e, dt, dx, dy, d);
      if (e.hop && e.grounded && !e.attack) {
        e.hopTimer -= dt;
        if (e.hopTimer <= 0) {
          e.hopTimer = rand(...e.hop.every);
          e.vz = e.hop.power;
          e.vx += dirX * e.speed * 0.6; e.vy += dirY * e.speed * 0.6;
        }
      }
      if (e.bomber || e.gulper) bigEnemyAttack(e, dt, dx, dy, d);
      if (e.ranged) {
        e.shootTimer -= dt;
        if (e.shootTimer <= 0 && d < 500) {
          e.shootTimer = rand(1.8, 3);
          state.enemyBullets.push({ x: e.x, y: e.y, vx: (dx / d) * 260, vy: (dy / d) * 260, r: 7, dmg: e.dmg, life: 3, h: e.z });
        }
      }
    }

    simulate([player, ...state.enemies], dt, onTouch);

    // Resolve stomps and bumps with the player.
    for (const e of state.enemies) {
      // One stomp per landing: you have to get off a blob before you can stomp it again.
      if (e.stompLock && dist3(e, player) > e.r + player.r + 10) e.stompLock = false;
      if (e.stompHit && !e.stompLock) {
        e.stompLock = true;
        damageEnemy(e, 12 * player.dmgMult * player.stompMult * Math.sqrt(player.r / player.baseR) * Math.min(1.5, e.stompHit / 500));
        splat(e.x, e.y, e.z + e.r * 0.5, e.color, 10);
        state.shake = Math.max(state.shake, 6);
      } else if (!e.stompHit && e.touchPlayer && !e.dead && hurtPlayer(e.dmg)) {
        if (player.thorns > 0) damageEnemy(e, player.thorns * player.dmgMult);
      }
      e.stompHit = 0; e.touchPlayer = null;
      // Acid Skin only burns blobs that are actually touching your goo.
      if (player.aura > 0 && !e.dead && dist3(e, player) < e.r + player.r + 2) {
        damageEnemy(e, player.aura * dt);
        if (Math.random() < dt * 8) {
          const k = player.r / (player.r + e.r);
          splat(player.x + (e.x - player.x) * k, player.y + (e.y - player.y) * k, player.z + (e.z - player.z) * k, "#b6ff3d", 2);
        }
      }
    }

    // Dash: hurt every blob you plow through (once each).
    if (player.dash) {
      for (const e of state.enemies) {
        if (e.dead || player.dash.hit.has(e) || dist3(e, player) > e.r + player.r + 12) continue;
        player.dash.hit.add(e);
        damageEnemy(e, player.dash.dmg * player.dmgMult * (player.r / player.baseR) ** 0.5);
        const side = Math.random() < 0.5 ? 300 : -300;
        e.vx += player.dash.dy * side; e.vy -= player.dash.dx * side; e.vz += 250;
        splat(e.x, e.y, e.z, e.color, 8);
      }
      if (player.dash.t <= 0) player.dash = null;
    }

    // Ground slam lands -> shockwave.
    if (player.pound && player.pound.phase === "fall" && player.grounded) {
      const l = player.pound.l;
      // Falling further hits harder: a normal slam from the ground leaps about 100 high (x1),
      // and every extra 250 of drop adds another x1, up to x3.
      const drop = player.pound.peak - (player.z - player.r);
      const fall = clamp(1 + (drop - SLAM_LEAP) / 250, 1, 3);
      shockwave(player.x, player.y, POWER.pound(l).reach + player.r, POWER.pound(l).dmg * fall * player.dmgMult * (player.r / player.baseR) ** 0.5, 520, "#7dff9a");
      splat(player.x, player.y, 5, "#7dff9a", Math.round(24 * fall));
      state.shake = Math.max(state.shake, 16 * fall);
      player.pound = null;
    }

    // With Acid Skin, anything you're big enough to ooze through melts away.
    if (player.aura > 0) {
      for (const o of [...obstaclesNear(player.x, player.y, player.r)]) {
        if (!flowsThrough(player, o) || player.z - player.r > o.h || obstacleSurface3(o, player.x, player.y, player.z).d > player.r * 0.5) continue;
        o.melt = (o.melt || 0) + dt * (1 + player.aura / 20);
        if (Math.random() < dt * 20) splat(o.x + rand(-o.reach, o.reach) * 0.5, o.y + rand(-o.reach, o.reach) * 0.5, rand(0, o.h), "#b6ff3d", 2);
        if (o.melt >= 0.8) { splat(o.x, o.y, o.h * 0.5, "#b6ff3d", 20); dissolveObstacle(o); }
      }
    }

    // Blob buddies circle you along the ground (riding over rocks) and bonk blobs they touch.
    player.orbs.length = 0;
    const orbR = 9 + (player.r - player.baseR) * 0.1;
    for (let i = 0; i < player.orbiters; i++) {
      const a = state.time * 3.2 + (i / player.orbiters) * Math.PI * 2, R = player.r + 45;
      const x = player.x + Math.cos(a) * R, y = player.y + Math.sin(a) * R;
      player.orbs.push({ x, y, h: groundHeight(x, y) + orbR * 0.85, r: orbR });
    }
    for (const e of state.enemies) {
      e.orbCd -= dt;
      if (e.dead || e.orbCd > 0) continue;
      for (const o of player.orbs) {
        if (Math.hypot(o.x - e.x, o.y - e.y, o.h - e.z) > o.r + e.r) continue;
        damageEnemy(e, 12 * player.dmgMult);
        e.orbCd = 0.35;
        const d = Math.hypot(e.x - player.x, e.y - player.y) || 1;
        e.vx += ((e.x - player.x) / d) * 200; e.vy += ((e.y - player.y) / d) * 200;
        splat(o.x, o.y, o.h, "#7dff9a", 3);
        break;
      }
    }

    updateRares(dt);

    // Toxic trail drops little puddles as you move.
    player.trailTimer -= dt;
    if (player.trail > 0 && player.trailTimer <= 0 && player.grounded && Math.hypot(player.vx, player.vy) > 60) {
      player.trailTimer = 0.15;
      state.puddles.push(newPuddle({ x: player.x, y: player.y, z: player.z - player.r, r: 20 + player.r * 0.5, life: 3.6, maxLife: 3.6, dps: player.trail * player.dmgMult, slow: 0, color: "#b6ff3d", trail: true }));
    }

    // Puddles hurt (and maybe slow) blobs standing in them.
    player.slowT = Math.max(0, (player.slowT || 0) - dt);
    const gooBlobs = [player, ...state.enemies];
    for (const p of state.puddles) {
      p.life -= dt;
      // Old toxic trail goo slowly shrinks away, so the end of the trail tapers off.
      // Every other puddle shrinks into nothing over its last moments instead of popping out of sight.
      if (p.trail) p.size = clamp((p.life / p.maxLife) * 1.6, 0, 1);
      else p.size = clamp(p.life / Math.min(1.5, p.maxLife * 0.4), 0, 1);
      stepPuddle(p, dt, gooBlobs);
      if (p.hostile) {
        if (player.z - player.r < 10 && Math.hypot(player.x - p.x, player.y - p.y) < p.r * (p.size ?? 1) + player.r * 0.5) {
          player.slowT = 0.2;
          hurtPlayer(p.dps * 0.5);
        }
        continue;
      }
      for (const e of state.enemies) {
        if (e.dead || e.z > e.r * 1.6 || Math.hypot(e.x - p.x, e.y - p.y) > p.r * (p.size ?? 1) + e.r * 0.5) continue;
        damageEnemy(e, p.dps * dt);
        if (p.slow) slowEnemy(e, p.slow, 0.2);
      }
    }
    state.puddles = state.puddles.filter((p) => p.life > 0);
    for (const r of state.rings) { r.life -= dt; r.r = r.fixed ? r.maxR : r.maxR * (1 - (r.life / r.maxLife) ** 2); }
    state.rings = state.rings.filter((r) => r.life > 0);

    updateAim();
    player.fireTimer -= dt;
    if (player.fireTimer <= 0) { shoot(); player.fireTimer = player.fireDelay; }

    // Goo bullets
    for (const b of state.bullets) {
      let moveScale = 1;
      if (player.homing > 0) {
        // Seeker Goo locks onto one blob and keeps chasing it until it hits it or the blob dies.
        // Seekers can lock on to blobs below them (e.g. when fired mid-air) and dive down to them.
        const reachable = (e) => !e.dead && !b.hit.has(e);
        if (b.target && !reachable(b.target)) b.target = null;
        if (!b.target) {
          let bd = POWER.homing(player.homing).range;
          for (const e of state.enemies) {
            if (!reachable(e)) continue;
            const d = dist(b, e);
            if (d < bd) { bd = d; b.target = e; }
          }
        }
        const t = b.target;
        if (t) {
          const cur = Math.atan2(b.vy, b.vx), want = Math.atan2(t.y - b.y, t.x - b.x);
          let diff = want - cur;
          diff = Math.atan2(Math.sin(diff), Math.cos(diff));
          const sp = Math.hypot(b.vx, b.vy);
          // Use the real 3D distance: when diving from above, the flat distance is tiny and would make it spin wildly.
          const hd = dist(b, t), dh = t.z - b.h, d3 = Math.max(1, Math.hypot(hd, dh));
          // Turn tighter when close so it can't end up circling its target.
          const rate = Math.max(POWER.homing(player.homing).turn, (2 * sp) / d3);
          const turn = clamp(diff, -rate * dt, rate * dt);
          b.vx = Math.cos(cur + turn) * sp; b.vy = Math.sin(cur + turn) * sp;
          // Split its speed between flying across and diving, so it heads straight at the target
          // instead of overshooting back and forth over it while it drops.
          moveScale = Math.min(1, hd / d3);
          b.h += clamp(sp * (dh / d3) * dt, -Math.abs(dh), Math.abs(dh));
        }
      }
      b.x += b.vx * moveScale * dt; b.y += b.vy * moveScale * dt; b.life -= dt;
      const wall = bulletWall(b);
      if (wall) {
        if (b.bounces > 0) {
          b.bounces--;
          b.life = BULLET_LIFE;
          const vn = b.vx * wall.nx + b.vy * wall.ny;
          if (vn < 0) { b.vx -= 2 * vn * wall.nx; b.vy -= 2 * vn * wall.ny; }
          b.x += wall.nx * (b.r - wall.d); b.y += wall.ny * (b.r - wall.d);
          splat(b.x, b.y, b.h, "#b5ffc5", 2);
        } else { b.life = 0; splat(b.x, b.y, b.h, "#b5ffc5", 4); continue; }
      }
      for (const e of state.enemies) {
        if (e.dead || b.hit.has(e) || dist(b, e) > b.r + e.r || Math.abs(b.h - e.z) > b.r + e.r) continue;
        b.hit.add(e);
        damageEnemy(e, b.dmg);
        if (player.sticky > 0) slowEnemy(e, player.sticky, 1.5);
        if (b.crit) splat(b.x, b.y, b.h, "#fff36b", 6);
        // Knockback: small blobs get shoved more.
        const kb = 160 * Math.min(1.5, 18 / e.r);
        e.vx += (b.vx / 560) * kb; e.vy += (b.vy / 560) * kb; e.vz += 60;
        splat(b.x, b.y, b.h, "#7dff9a", 4);
        if (player.splash > 0) {
          for (const o of state.enemies) {
            if (o !== e && !o.dead && dist(o, b) < 60 + o.r && Math.abs(b.h - o.z) < 60 + o.r) damageEnemy(o, b.dmg * player.splash);
          }
        }
        if (b.pierce-- <= 0) { b.life = 0; break; }
        b.life = BULLET_LIFE; // pierced through: fresh timer
      }
    }
    // Goo flies for a long time (so Seeker Goo can keep hunting), but is dropped once it's as far away as blobs ever get.
    state.bullets = state.bullets.filter((b) => b.life > 0 && dist(b, player) < 2200);

    for (const e of state.enemies) if (!e.dead && dist(e, player) > 2200) { e.dead = e.gone = true; }
    for (const e of state.enemies) if (e.dead) destroyEnemy(e);
    state.enemies = state.enemies.filter((e) => !e.dead);

    // Enemy spit
    for (const b of state.enemyBullets) {
      b.x += b.vx * dt; b.y += b.vy * dt; b.life -= dt;
      // Falling boss globs explode where they land.
      if (b.blast) {
        if (b.lob) {
          b.lob.t += dt;
          const u = b.lob.t / b.lob.fall;
          b.h = b.lob.h0 * (1 - u) + 380 * 4 * u * (1 - u);
        } else b.h += b.vh * dt;
        if (b.h <= 8) {
          b.life = 0;
          splat(b.x, b.y, 8, b.color || "#d7263d", 12);
          state.rings.push({ x: b.x, y: b.y, r: 10, maxR: b.blast, life: 0.25, maxLife: 0.25, color: b.color || "#ff4b4b" });
          if (b.puddle) state.puddles.push(newPuddle({ x: b.x, y: b.y, r: b.blast, life: 3, maxLife: 3, dps: b.puddle, slow: 0, color: b.color, hostile: true }));
          if (dist(b, player) < b.blast + player.r * 0.5 && player.z - player.r < 30) hurtPlayer(b.dmg);
        }
        continue;
      }
      if (insideObstacle(b.x, b.y, b.r, b.h)) { b.life = 0; splat(b.x, b.y, b.h, "#d6a8ff", 4); continue; }
      if (dist(b, player) < b.r + player.r && Math.abs(b.h - player.z) < player.r + b.r) { hurtPlayer(b.dmg); b.life = 0; }
    }
    state.enemyBullets = state.enemyBullets.filter((b) => b.life > 0);

    // Juice drops: pop up, fall, bounce, then get pulled into the player.
    for (const j of state.drops) {
      j.age += dt;
      j.vx *= 0.9; j.vy *= 0.9;
      j.vh -= GRAVITY * dt; j.h += j.vh * dt;
      const floor = groundHeight(j.x, j.y) + 5;
      if (j.h < floor) { j.h = floor; j.vh = Math.abs(j.vh) * 0.4; }
      const d = dist(j, player);
      if (j.age > 0.3 && d < player.magnet + player.r) {
        const pull = 600 * (1 - d / (player.magnet + player.r + 1)) + 150;
        j.vx += ((player.x - j.x) / d) * pull * dt * 10;
        j.vy += ((player.y - j.y) / d) * pull * dt * 10;
      }
      j.x += j.vx * dt; j.y += j.vy * dt;
      if (d < player.r) { j.taken = true; absorb(j); }
    }
    state.drops = state.drops.filter((j) => !j.taken && dist(j, player) < 2500);

    for (const n of state.dmgNums) {
      n.t += dt;
      if (!n.target.dead) { n.x = n.target.x; n.y = n.target.y; n.z = n.target.z; n.r = n.target.r; }
    }
    state.dmgNums = state.dmgNums.filter((n) => {
      if (n.t < DMG_NUM_LIFE) return true;
      n.el.remove();
      if (n.target.dmgNum === n) n.target.dmgNum = null;
      return false;
    });

    // Particles
    for (const p of state.particles) {
      p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.94; p.vy *= 0.94;
      p.vh -= GRAVITY * dt; p.h = Math.max(p.r * 0.3, p.h + p.vh * dt);
      p.life -= dt;
    }
    state.particles = state.particles.filter((p) => p.life > 0);

    cam.x += (player.x - cam.x) * Math.min(1, dt * 8);
    cam.y += (player.y - cam.y) * Math.min(1, dt * 8);
    state.shake *= 0.85;
  }

  // ---------- Render ----------
  // Blobs well outside the view (with room for their shadows) skip their skin simulation and are
  // hidden; they start round again before they come into view.
  const _frustum = new THREE.Frustum(), _projM = new THREE.Matrix4(), _cullSph = new THREE.Sphere();
  const BLOB_CULL_PAD = 400;
  function render(dt) {
    for (const c of clouds) if ((c.position.x += dt * 12) > 6500) c.position.x -= 13000;

    if (state) {
      const zoom = (1 + (player.r - player.baseR) / 70) * cam.zoom; // zoom out as you grow
      const sx = (Math.random() - 0.5) * state.shake, sy = (Math.random() - 0.5) * state.shake;
      placeCamera(cam.x + sx, cam.y + sy, 800 * zoom, PITCH);

      const aimAngle = Math.atan2(aim.y - player.y, aim.x - player.x);
      poseBlob(player, playerMesh, aimAngle, dt);


      camera.updateMatrixWorld();
      _frustum.setFromProjectionMatrix(_projM.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      for (const e of state.enemies) {
        const S = e.mesh.skin;
        _cullSph.center.set(e.x, e.z, e.y); _cullSph.radius = e.r * 2 + BLOB_CULL_PAD;
        if (_frustum.intersectsSphere(_cullSph)) {
          if (S.hidden) { S.hidden = false; e.mesh.group.visible = true; reshowSkin(e, e.mesh, state.time - S.hiddenAt); }
          poseBlob(e, e.mesh, e.face, dt);
        } else {
          if (!S.hidden) { S.hidden = true; S.hiddenAt = state.time; e.mesh.group.visible = false; }
          // Far out of view: its HP bar can't be seen either, so don't draw it.
          e.hpBar.bg.visible = e.hpBar.fg.visible = false;
          continue;
        }
        if (e.frozenT > 0) setCol(e.mesh.mat.emissive, "#3a8fb8");
        else if (e.slowT > 0) setCol(e.mesh.mat.emissive, "#1d5a2c");
        else setCol(e.mesh.mat.emissive, e.color).multiplyScalar(0.25);
        const show = e.boss || e.hp < e.maxHp;
        const { bg, fg } = e.hpBar;
        const frac = clamp(e.hp / e.maxHp, 0, 1);
        bg.visible = show; fg.visible = show && frac > 0;
        if (show) {
          // Centered over the blob on screen (whichever way the camera faces); the red part
          // starts at the bar's left edge.
          const w = e.r * 2, top = e.z + e.r + 14;
          const th = e.boss ? 12 : 5;
          bg.position.set(e.x, top, e.y); bg.scale.set(w, th, 1);
          fg.position.set(e.x, top, e.y); fg.scale.set(w * Math.max(frac, 1e-3), th, 1);
          fg.center.set(0.5 / Math.max(frac, 1e-3), 0.5);
        }
      }

      fillPool(dropPool, state.drops, (j, o, c) => { o.position.set(j.x, j.h, j.y); o.scale.setScalar(5); setCol(c, j.color); });
      fillPool(particlePool, state.particles, (p, o, c) => { o.position.set(p.x, p.h, p.y); o.scale.setScalar(p.r * clamp(p.life * 2, 0, 1)); setCol(c, p.color); });
      fillPool(bulletPool, state.bullets, (b, o, c) => { o.position.set(b.x, b.h, b.y); o.scale.setScalar(b.r); setCol(c, b.crit ? "#fff36b" : "#b5ffc5"); });
      fillPool(enemyBulletPool, state.enemyBullets, (b, o, c) => { o.position.set(b.x, b.h, b.y); o.scale.setScalar(b.r); setCol(c, b.color || "#d6a8ff"); });
      fillPool(orbPool, player.orbs, (b, o, c) => { o.position.set(b.x, b.h, b.y); o.scale.set(b.r * 1.15, b.r * 0.85, b.r * 1.15); setCol(c, "#7dff9a"); });
      drawPuddles(state.puddles);
      fillPool(ringPool, state.rings, (r, o, c) => { o.position.set(r.x, 4, r.y); o.scale.set(r.r, 1, r.r); setCol(c, r.color); });
      fillPool(meteorPool, state.meteors, (m, o, c) => { o.position.set(m.x, m.h, m.y); o.scale.set(m.r, m.r * 1.3, m.r); setCol(c, "#7dff9a"); });
      fillPool(holePool, state.holes, (h, o, c) => {
        const s = 45 * Math.min(1, (h.maxLife - h.life) * 4, h.life * 3) * (1 + 0.08 * Math.sin(state.time * 20));
        o.position.set(h.x, 40, h.y); o.scale.setScalar(s); setCol(c, "#1a0630");
      });
      fillPool(holeDiscPool, state.holes, (h, o, c) => {
        const s = h.r * Math.min(1, (h.maxLife - h.life) * 4, h.life * 3);
        o.position.set(h.x, 3, h.y); o.scale.set(s, 1, s); setCol(c, "#6a2bb8");
      });
      drawBolts(state.bolts);
      for (const n of state.dmgNums) {
        const k = n.t / DMG_NUM_LIFE;
        const v = tmpVec.set(n.x, n.z + n.r + 18 + k * 70, n.y).project(camera);
        const text = `-${Math.max(1, Math.round(n.total))}`;
        if (text !== n.shown) n.el.textContent = n.shown = text;
        n.el.style.transform = `translate(${(v.x + 1) / 2 * innerWidth}px, ${(1 - v.y) / 2 * innerHeight}px) translate(-50%, -50%)`;
        n.el.style.opacity = v.z < 1 ? 1 - k * k : 0;
      }

      updateHud();
    } else {
      // Title screen: the camera slowly orbits a hopping blob.
      cam.yaw += dt * 0.15;
      titleHop -= dt;
      if (titleHop <= 0 && titleBlob.grounded) { titleBlob.vz = 520; titleHop = 1.4; }
      simulate([titleBlob], dt);
      placeCamera(CX, CY, 520, 0.3);
      poseBlob(titleBlob, playerMesh, Math.PI / 2 - cam.yaw, dt);
    }
    renderer.render(scene, camera);
  }

  // The HUD is redrawn every frame, but most of it rarely changes: only touch the page when a
  // value actually differs from what's already shown (DOM writes trigger style/layout work).
  const _hudEls = {};
  function hudSet(el, key, value) {
    if (typeof el === "string") el = _hudEls[el] || (_hudEls[el] = $(el));
    const last = el._hud || (el._hud = {});
    if (last[key] === value) return;
    last[key] = value;
    if (key === "text") el.textContent = value;
    else if (key === "html") el.innerHTML = value;
    else if (key === "hidden" || key === "ready") el.classList.toggle(key, value);
    else el.style[key] = value;
  }
  function updateHud() {
    hudSet("hp-fill", "width", `${clamp(player.hp / player.maxHp, 0, 1) * 100}%`);
    hudSet("hp-text", "text", `HP ${Math.ceil(Math.max(0, player.hp))} / ${player.maxHp}`);
    hudSet("xp-fill", "width", `${(player.juice / player.xpNeeded) * 100}%`);
    hudSet("xp-text", "text", `Lv ${player.level}  —  Juice ${Math.floor(player.juice)} / ${player.xpNeeded}`);
    // Boss health bar across the top while a boss is alive.
    const boss = state.enemies.find((e) => e.boss && !e.dead);
    hudSet("boss-bar", "hidden", !boss);
    if (boss) {
      hudSet("boss-fill", "width", `${clamp(boss.hp / boss.maxHp, 0, 1) * 100}%`);
      hudSet("boss-text", "text", `${boss.type === "finalBoss" ? "Final Boss" : "Boss"}  ${Math.ceil(Math.max(0, boss.hp))} / ${Math.ceil(boss.maxHp)}`);
    }
    const t = Math.floor(state.time);
    hudSet("stats", "html", `Wave ${state.wave} &middot; ${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}<br>${DIFFICULTIES[difficulty].name} &middot; Squished: ${state.kills} &middot; Size: ${Math.round(Math.min(MAX_R, player.size || player.r))}<br>Area: ${biomeAt(player.x, player.y)}` +
      (player.lives ? `<br>Extra lives: ${player.lives}` : ""));
    for (const a of ABILITIES) {
      const l = player.upgrades[a.id] || 0, slot = abilitySlots[a.id];
      hudSet(slot.el, "display", l ? "" : "none");
      if (!l) continue;
      const cd = player.cd[a.id];
      hudSet(slot.cd, "height", `${clamp(cd / (a.cd(l) * player.cdMult), 0, 1) * 100}%`);
      hudSet(slot.time, "text", cd > 0 ? cd.toFixed(1) : "");
      hudSet(slot.el, "ready", cd <= 0);
    }
  }

  const abilitySlots = {};
  for (const a of ABILITIES) {
    const el = document.createElement("div");
    el.className = "ability";
    el.style.display = "none";
    el.innerHTML = `<div class="cd"></div><div class="akey">${a.label}</div><div class="aname">${a.name}</div><div class="atime"></div>`;
    $("abilities").appendChild(el);
    abilitySlots[a.id] = { el, cd: el.querySelector(".cd"), time: el.querySelector(".atime") };
  }

  // Owned mutations (bottom left). Hover them while paused to read what they do.
  function upgradeInfo(u, lvl) {
    if (typeof u.desc !== "function") return u.desc;
    const stats = POWER_STATS[u.id] ? `<table class="stats">${POWER_STATS[u.id].map(([label, f]) => `<tr><td>${label}</td><td>${f(lvl)}</td></tr>`).join("")}</table>` : "";
    return u.desc(0).replace(/^NEW ABILITY /, "Ability ") + stats;
  }
  function renderUpgradeIcons() {
    const box = $("upgrade-icons");
    box.innerHTML = "";
    $("tooltip").classList.add("hidden");
    for (const u of UPGRADES) {
      const lvl = player.upgrades[u.id];
      if (!lvl) continue;
      const el = document.createElement("div");
      el.className = `up-icon tier-${u.tier}`;
      el.innerHTML = `${u.icon}<span class="ulvl">${lvl}</span>`;
      el.onmouseenter = () => {
        if (state.mode !== "paused") return;
        const tip = $("tooltip");
        tip.className = "";
        tip.style.borderColor = getComputedStyle(el).borderColor;
        tip.innerHTML = `<div class="tname">${u.icon} ${u.name}</div><div class="ttier">${TIERS[u.tier].name.toUpperCase()}${u.ability ? " ABILITY" : ""} &middot; Lv ${lvl} / ${u.max}</div>${upgradeInfo(u, lvl)}`;
        const r = el.getBoundingClientRect();
        tip.style.left = `${r.left}px`;
        tip.style.bottom = `${innerHeight - r.top + 8}px`;
      };
      el.onmouseleave = () => $("tooltip").classList.add("hidden");
      box.appendChild(el);
    }
  }

  function togglePause() {
    if (!state || (state.mode !== "play" && state.mode !== "paused")) return;
    closeSettings();
    state.mode = state.mode === "play" ? "paused" : "play";
    $("paused").classList.toggle("hidden", state.mode !== "paused");
    if (state.mode !== "paused") $("tooltip").classList.add("hidden");
  }
  $("pause-btn").onclick = (e) => { e.currentTarget.blur(); togglePause(); };

  // ---------- Loop ----------
  let last = performance.now();
  // FPS counter (the "Show FPS" video setting turns it on and off).
  const fpsEl = document.createElement("div");
  fpsEl.style.cssText = "position:fixed;bottom:8px;left:8px;z-index:9999;padding:2px 6px;background:rgba(0,0,0,.6);color:#7dff9a;font:bold 14px monospace;border-radius:4px;pointer-events:none";
  document.body.appendChild(fpsEl);
  let fpsFrames = 0, fpsStart = performance.now();
  function fpsTick(now) {
    fpsFrames++;
    if (now - fpsStart >= 500) { fpsEl.textContent = `${Math.round((fpsFrames * 1000) / (now - fpsStart))} FPS`; fpsFrames = 0; fpsStart = now; }
  }

  function loop(now) {
    if (video.fps) fpsTick(now);
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (state && state.mode !== "levelup") {
      // Arrow keys spin (left/right) and zoom (up/down) the camera.
      if (keys["arrowleft"]) cam.yaw -= dt * 2;
      if (keys["arrowright"]) cam.yaw += dt * 2;
      if (keys["arrowup"]) cam.zoom = Math.max(0.5, cam.zoom - dt);
      if (keys["arrowdown"]) cam.zoom = Math.min(1.8, cam.zoom + dt);
    }
    if (state && state.mode === "play") update(dt);
    document.body.dataset.mode = state ? state.mode : "title";
    render(dt);
    requestAnimationFrame(loop);
  }

  function start() {
    for (const id of ["title", "gameover", "levelup", "paused"]) $(id).classList.add("hidden");
    cam.yaw = 0;
    reset();
    renderUpgradeIcons();
    // Compile every shader now (including effects that haven't shown up yet, like meteors and
    // black holes, puddles and HP bars), so they don't cause a stutter the first time they appear
    // mid-fight. No enemy (so no HP bar) exists yet, so add a pair of bars just for this.
    const warmBars = [new THREE.Sprite(hpBgMat), new THREE.Sprite(hpFgMat)];
    scene.add(...warmBars);
    renderer.compile(scene, camera);
    scene.remove(...warmBars);
  }
  // ---------- Video settings menu ----------
  function applyVideo(changed) {
    if (changed.res) { renderer.setPixelRatio(Math.min(devicePixelRatio, 2) * video.res); resize(); }
    if (changed.shadows) {
      const on = video.shadows !== "off", size = video.shadows === "low" ? 1024 : 2048;
      renderer.shadowMap.enabled = sun.castShadow = on;
      if (sun.shadow.mapSize.x !== size) {
        sun.shadow.mapSize.setScalar(size);
        if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
      }
      scene.traverse((o) => { if (o.material) for (const m of [].concat(o.material)) m.needsUpdate = true; });
    }
    if (changed.grass) for (const c of chunks.values()) if (c.meshes) setDecorCount(c);
    // Blobs already out there switch nets now, settled into their resting shape instead of popping round.
    if (changed.blobs && state) for (const e of state.enemies) if (e.mesh && e.mesh.skin.body === e) reshowSkin(e, e.mesh, Infinity);
    if (changed.fps) { fpsEl.style.display = video.fps ? "" : "none"; fpsFrames = 0; fpsStart = performance.now(); }
  }
  const aaAtLoad = video.aa;
  function setVideo(vals) {
    const changed = {};
    for (const k in vals) if (video[k] !== vals[k]) { video[k] = vals[k]; changed[k] = true; }
    localStorage.setItem("bloblike-video", JSON.stringify(video));
    applyVideo(changed);
    // Smooth edges can only be switched by restarting the 3D view: do it right away from the title screen.
    if (changed.aa && video.aa !== aaAtLoad && !state) location.reload();
    drawSettings();
  }
  function drawSettings() {
    const rows = $("settings-rows");
    rows.textContent = "";
    const preset = Object.keys(VIDEO_PRESETS).find((n) => Object.entries(VIDEO_PRESETS[n]).every(([k, v]) => video[k] === v));
    const row = (label, opts, isOn, pick) => {
      const r = document.createElement("div");
      r.className = "setting-row";
      const l = document.createElement("span");
      l.textContent = label;
      r.appendChild(l);
      for (const [v, text] of opts) {
        const b = document.createElement("button");
        b.className = "opt-btn" + (isOn(v) ? " selected" : "");
        b.textContent = text;
        b.onclick = () => pick(v);
        r.appendChild(b);
      }
      rows.appendChild(r);
    };
    row("Preset", [["low", "Low"], ["medium", "Medium"], ["high", "High"]], (v) => v === preset, (v) => setVideo(VIDEO_PRESETS[v]));
    for (const k in VIDEO_OPTIONS) row(VIDEO_OPTIONS[k].name, VIDEO_OPTIONS[k].opts, (v) => video[k] === v, (v) => setVideo({ [k]: v }));
    $("settings-note").textContent = video.aa !== aaAtLoad ? "Smooth edges will change next time the game is loaded." : "Laggy? Try the Low preset, or lower Resolution and Shadows first.";
  }
  function closeSettings() { $("settings").classList.add("hidden"); }
  for (const b of document.querySelectorAll(".video-btn")) b.onclick = () => { drawSettings(); $("settings").classList.remove("hidden"); };
  $("settings-back").onclick = closeSettings;
  applyVideo({ fps: true });

  $("start-btn").onclick = start;
  $("restart-btn").onclick = start;
  $("start-btn").disabled = false;
  $("start-btn").textContent = "Start";

  // Work out every resting shape ahead of time, a few frames at a time whenever the browser is idle
  // (starting on the title screen), so a blob coming back into view never has to compute one
  // mid-fight: doing all 240 settling frames at once was a 20-60 ms hitch.
  (function warmRestSkins() {
    const todo = [];
    for (const t of Object.values(ENEMIES)) for (const T of [SKIN_COARSE, SKIN_FINE, SKIN_LOW]) {
      const sag = t.sag || 0.66;
      if (!todo.some(([T2, s2]) => T2 === T && s2 === sag)) todo.push([T, sag]);
    }
    const idle = window.requestIdleCallback || ((fn) => setTimeout(() => fn({ timeRemaining: () => 4 }), 50));
    const work = (deadline) => {
      while (todo.length && deadline.timeRemaining() > 2) {
        const [T, sag] = todo[0];
        if (_restSkins.has(restKey(T, sag)) || stepRestJob(restJob(T, sag), 8)) todo.shift();
      }
      if (todo.length) idle(work);
    };
    idle(work);
  })();

  // Expose for debugging in the browser console.
  window.bloblike = {
    get state() { return state; },
    get player() { return player; },
    cam,
    get obstacles() { return [...chunks.values()].flatMap((c) => c.obstacles); },
    chunks,
    step: (dt) => update(dt),
    worldToScreen(x, y, z = 0) {
      const v = new THREE.Vector3(x, z, y).project(camera);
      return { x: (v.x + 1) / 2 * innerWidth, y: (1 - v.y) / 2 * innerHeight };
    },
  };

  requestAnimationFrame(loop);
}).catch((err) => {
  console.error(err);
  const btn = document.getElementById("start-btn");
  btn.textContent = "Couldn't load 3D engine";
});
