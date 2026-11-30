# Blob Rogue

A 3D browser roguelike (built with [Three.js](https://threejs.org/)) where you play as a blob. Squish other blobs, slurp up their juice when they pop, and grow bigger. Each level up lets you pick one of three random mutations.

## How to play

Open `index.html` in a browser. No install or build step is needed, but you need an internet connection the first time because Three.js loads from a CDN.

| Control | Action |
| --- | --- |
| WASD / Arrow keys | Move |
| Mouse | Aim |
| Hold left click / Space | Squirt goo |
| 1 / 2 / 3 or click | Pick an upgrade on level up |
| P | Pause |

## Features

- **Juice and growth:** popped blobs drop juice. Absorbing it gives you XP and makes your blob bigger. Bigger blobs hit harder but move a little slower.
- **Waves:** difficulty goes up every 30 seconds, and new enemy types appear as you go:
  - 🔴 **Slime**: a basic chaser
  - 🟡 **Zippy**: small and fast
  - 🟣 **Spitter**: keeps its distance and shoots goo
  - 🔵 **Splitter**: splits into two smaller blobs when popped
  - 🟠 **Brute**: big, slow, tanky, and drops lots of juice
- **Upgrades (mutations):** Thicker Goo, Acidic Spit, Rapid Squirt, Slippery, Split Spit, Piercing Glob, Juice Magnet, Big Gulp, Regrowth, Acid Skin, Splash Goo, and Slurp Heal.
- **3D view:** a tilted camera follows you and zooms out as you grow. Blobs wobble and cast shadows, and juice splashes out when blobs pop.
- **Permadeath:** when you pop, the run is over.

## Project layout

```
index.html   page + UI overlays
style.css    HUD and menu styling
game.js      all game logic (input, spawning, combat, upgrades) + Three.js 3D rendering
```

## Ideas for next steps

- Boss blobs every few waves
- Meta-progression between runs (permanent unlocks)
- Sound effects and music
- Different starting blob "species" with unique abilities
- Absorbing blobs smaller than you just by touching them
