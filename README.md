# Bloblike

A 3D browser roguelike (built with [Three.js](https://threejs.org/)) where you play as a blob. Squish other blobs, slurp up their juice when they pop, and grow bigger. Each level up lets you pick one of three random mutations.

## How to play

**Easiest:** download [`bloblike.html`](bloblike.html) and double-click it. It's one self-contained file (Three.js included) that works offline in any modern browser.

For development, open `index.html` instead (it loads Three.js from a CDN, so you need internet). After changing the code, rebuild the single file with:

```
python3 build.py
```

| Control | Action |
| --- | --- |
| WASD | Move (relative to the camera) |
| Mouse | Aim |
| Move mouse | Aim (goo auto-fires at your cursor) |
| Space | Jump (land on a blob to stomp it!) |
| Shift / Q / E / R | Use abilities (unlocked by leveling up) |
| ← / → | Spin the camera |
| ↑ / ↓ | Zoom in / out |
| 1 / 2 / 3 or click | Pick an upgrade on level up |
| P | Pause |

## Features

- **Juice and growth:** popped blobs drop juice. Absorbing it gives you XP and makes your blob bigger. Bigger blobs hit harder but move a little slower. Your blob stops growing at size 100.
- **Waves:** difficulty goes up every 30 seconds, and new enemy types appear as you go:
  - 🔴 **Slime**: a basic chaser
  - 🟡 **Zippy**: small and fast
  - 🟣 **Spitter**: keeps its distance and shoots goo
  - 🔵 **Splitter**: splits into two smaller blobs when popped
  - 🟠 **Brute**: big, slow, tanky, and drops lots of juice
  - 🔷 **Bomber** (wave 8+): lobs goo bombs where you're standing (blue circles show where). They leave a burning puddle that hurts and slows you.
  - 🩷 **Gulper** (wave 11+): the biggest regular blob. It belly-flops: it leaps at where you're standing (a pink ring shows where it'll land), slams down and bursts goo in every direction. Jump or get out of the ring.
  - 👑 **Boss** (every 5th wave): a giant blob that drops a huge pile of juice. Every boss is one tier tougher than the last and unlocks a new attack. All its attacks get bigger, faster and more frequent, and it gets angry (attacks even faster) below half HP. While a boss is alive, its health bar shows across the top of the screen.
    - **Ground Slam** (all bosses): a red shockwave when it lands from a hop. Jump over it or get out of the way.
    - **Goo Spray** (tier 1+): rings of goo shoot outward. Slip through the gaps.
    - **Charge** (tier 2+): it winds up for a moment, then rams straight at you.
    - **Goo Rain** (tier 3+): globs fall from the sky. Red circles show where they'll land. From tier 3 its slams also spray goo.
    - **Spiral** (tier 4+): a spinning stream of goo.
    - 💜 **Final Boss** (wave 25): a purple boss with every attack, a triple-armed spiral and two more:
      - **Summon**: calls in a pack of minions.
      - **Quake**: three growing slams in a row. Time your jumps!
    - After wave 25, a red boss keeps coming back every 5 waves with all the Final Boss's attacks, plus more health (+50% each time) and damage (+25% each time).
  - Tougher blobs drop more juice, and every blob drops more juice in later waves.
- **Healing:** you start out healing 0.5 HP per juice drop you absorb; each Slurp Heal level adds another +0.5.
- **Mutation icons & pause:** every mutation has an icon on its level-up card, and the ones you own show in the bottom left with their level. Click the ⏸ button in the top right (or press P) to pause, then hover an icon to see what it does.
- **Video settings:** the ⚙ Video settings button (title, pause and game-over screens) has Low / Medium / High presets plus resolution, shadows, blob detail (Low uses a coarser goo mesh for enemies), grass & flowers, smooth edges and an FPS counter, so slower computers can still play smoothly. Settings are saved in the browser and never change gameplay.
- **Upgrades (mutations):** Thicker Goo, Acidic Spit, Rapid Squirt, Slippery, Split Spit, Piercing Glob, Juice Magnet, Big Gulp, Regrowth, Acid Skin (once you're big enough to ooze through rocks, crystals and mushrooms, you absorb them), Splash Goo, Slurp Heal, Spring Goo (higher jumps), Heavy Landing (stronger stomps), Bouncy Goo (ricochets), Seeker Goo (homing), Luck (rarer mutations), Sticky Goo (slows), Blob Buddy (orbiting mini blobs), Toxic Trail, Spiky Membrane (thorns), Bubble Jump (double jump), Reform (extra life) and Quick Recovery (faster ability cooldowns).
- **Upgrade rarities:** every upgrade has a rarity, and better ones show up less often. The card color tells you which:
  - ⚪ **Common** (gray): Thicker Goo, Slippery, Juice Magnet, Spring Goo, Regrowth, Big Gulp, Sticky Goo, Heavy Landing, Bouncy Goo, Bubble Jump, Blob Buddy (mini blobs that circle you on the ground)
  - 🟢 **Uncommon** (green): Acidic Spit, Rapid Squirt, Acid Skin, Rubbery Skin (take 15% less damage), Quick Recovery, Splash Goo, Luck (+10% luck per level: better odds for rarer mutations), Sticky Puddle
  - 🔵 **Rare** (blue): Split Spit, Piercing Glob, Seeker Goo, Ground Slam, Slime Dash, Toxic Trail, Spiky Membrane, Slurp Heal
  - 🟣 **Epic** (purple): Reform, Goo Nova, **Chain Lightning** (zaps a blob and chains to more), **Frost Pulse** (freezes everything around you; bosses just slow to half speed)
  - 🟠 **Legendary** (orange): **Goo Meteors** (exploding goo rains from the sky), **Black Hole** (opens at a random spot around you and sucks blobs in)
- **Abilities:** some level-up picks (marked ABILITY) unlock an active ability. Picking it again powers it up. Cooldowns show at the bottom of the screen.
  - **Slime Dash** (Shift): dash through blobs, damaging them. You can't be hurt while dashing.
  - **Ground Slam** (Q): leap up and slam down, sending out a shockwave. Slamming from higher up (off a rock, mid-jump) hits harder, up to 3x damage.
  - **Goo Nova** (E): burst goo in every direction. Goo flies at the height you fire it from, so shots and novas fired mid-air sail over blobs below (Seeker Goo dives down to its target).
  - **Sticky Puddle** (R): drop a puddle that slows and melts blobs.
- **Difficulty:** pick Easy, Normal or Hard on the title or game-over screen. Hard is full damage, Normal takes 2/3 damage and Easy takes 1/3. Your choice is remembered.
- **Damage numbers:** a "-x" floats up and fades above any blob that takes damage (red for you). Getting hit again before it fades adds to the number and sends it back down to the start.
- **Squishy physics:** every blob, including you, is a simulated soft body: its skin is a net of springy points with surface tension that keeps its volume. Squishes take the real, curved shape of whatever presses in (angled rock faces, round mushroom caps, the ground), squished goo bulges out elsewhere, and the goo sloshes and jiggles when blobs land, launch or get bumped. Blobs pressed together meet at a curved wall like soap bubbles (the smaller one bulges into the bigger one). Enemies drop in from the sky and bounce on landing.
- **Endless map:** the world has no edges. It is procedurally generated in chunks as you roam and is different every run. It has four biomes: Meadow, Rocky, Grove (giant mushrooms) and Crystal. The HUD shows which one you're in. Far-away chunks, enemies and juice are cleaned up so it stays smooth.
- **Grow to climb:** rocks, walls and boulders block small blobs. Once you're big enough, you roll up and over them and can stand on top. Goo flies over low rocks, and mushroom caps are bouncy. Your goo flows and squeezes around obstacles and drapes over them like real slime. Once you're big enough (around size 40), you ooze right through small rocks, crystals and mushroom stems, and your body flows around them. Mushroom caps stay solid from above, so you can always bounce on them. Walls and big boulders always stay solid. Hitboxes match what you see: rocks have their real angled faces, crystals are their actual spikes, and mushrooms are a thin stem under a dome cap, so small blobs can hide under big caps.
- **Camera:** a 45° view that follows you. Spin it with the arrow keys; it zooms out as you grow.
- **Permadeath:** when you pop, the run is over.

## Project layout

```
bloblike.html  single-file build (generated by build.py) - just double-click to play
build.py     bundles everything into bloblike.html
index.html   page + UI overlays
style.css    HUD and menu styling
game.js      all game logic (input, spawning, combat, upgrades) + Three.js 3D rendering
```

## Ideas for next steps

- Meta-progression between runs (permanent unlocks)
- Sound effects and music
- Different starting blob "species" with unique abilities
- Absorbing blobs smaller than you just by touching them

## Making a release

Releases are automated with GitHub Actions (`.github/workflows/release.yml`):

- **Push a version tag** to build `bloblike.html` and publish it as a release:
  ```
  git tag v1.1.0 && git push origin v1.1.0
  ```
- **Or** go to **Actions → Release → Run workflow** and type an existing tag (for example `v1.0.0`).
