# Kinetic States

Interaction studies for the browser, in three series. Each study responds to one thing the pointer brings : how fast you move, how close you get, how long you stay, how hard you pull, or how you scroll.

This repository holds all three series.

- **Series I**, ten small interaction studies, is the app at the root : [kinetic-states.vercel.app](https://kinetic-states.vercel.app/)
- **Series II**, four material studies made with Three.js, is in [`series-ii/`](series-ii) : [kinetic-states.vercel.app/series-ii](https://kinetic-states.vercel.app/series-ii/)
- **Series III**, five studies that each fill the screen, is in [`series-iii/`](series-iii) : [kinetic-states.vercel.app/series-iii](https://kinetic-states.vercel.app/series-iii/)

## Series I

- **Inertia** : trails behind the pointer and catches up as it slows down.
- **Magnetic** : pulls toward the pointer as it gets close.
- **Delay** : reacts only if the pointer stays on it.
- **Repulsion** : pushes away from the pointer.
- **Elastic** : stretches toward the pointer and springs back.
- **Parallax** : layers shift at different speeds to give a sense of depth.
- **Scroll Inertia** : momentum scrolling inside a small field.
- **Selection Gravity** : the grid bends toward the pointer.
- **Temporal Hover** : fills up while you hover and activates once it's full.
- **Velocity Shift** : leans the way the pointer moves, further the faster it goes.

Most of these are made for a mouse or trackpad. On touch screens the page scrolls normally, the controls work with a keyboard, and reduced-motion settings keep the movement to a minimum.

## Series II

Four studies, each built on one thing the pointer brings :

- **Gather** : proximity. Collect six pieces of one shape from a field that stays still, pulls matching pieces toward you, or moves them away.
- **Taut** : force. Pull a strip back and let go to throw a print at the wall. Hold a hard pull and it tires. Pull too far and it tears.
- **Dwell** : time. A frozen sheet thaws where the pointer rests and sets if you stay.
- **Lean** : speed. A slow pass tilts a field of tiles. A fast pass turns them over.

`series-ii/` is the built site. It is static, so any file server runs it :

```sh
npx serve series-ii
```

## Series III

Five studies. Each one fills the screen and uses an outside library or resource where it has a real job to do.

- **Lean** : speed. A fluid floor, simulated in WebGL shaders. Slow movement drags the surface and it settles back. Fast movement turns it over to a second material.
- **Dwell** : time. A reaction-diffusion simulation grows across scanned rock and metal surfaces from wherever the pointer rests, faster the longer it stays. A click sends a pulse through it.
- **Taut** : force. A pachinko board. Pulling the plunger sends three orbs through brass pins, with [Rapier](https://rapier.rs) handling the collisions. Every hit leaves paint, and an orb that lands on a large pin bursts.
- **Gather** : nearness. A marbled sheet cut into shards with [d3-delaunay](https://github.com/d3/d3-delaunay). The shards drift and flock using [Yuka](https://mugen87.github.io/yuka/) steering, and return to their places near the pointer.
- **Glide** : momentum. Slats of marbled glass thrown with a scroll, swipe or drag. A hard throw flips them over to another sheet.

Every study works with a mouse, a finger or the keyboard, has a Pause button, and stops moving by itself when the system asks for reduced motion.

```sh
cd series-iii
npm ci
npm run dev
```

`npm run build` writes the static site to `series-iii/dist`.

The deployed site holds all three series. `npm run build:site` at the root builds Series I, then adds Series II and Series III under `/series-ii/` and `/series-iii/`.

## Built with

Series I : React, TypeScript, Vite, and Motion, with Vitest and Playwright for tests.

Series II : Three.js, TypeScript, and Vite, with custom shaders and fixed-step simulations.

Series III : Three.js and Vite, with Rapier, Yuka and d3-delaunay.

## Running Series I

```sh
npm ci
npm run dev
```

`npm run check` runs the type check, unit tests, and build. `npm run test:e2e` runs the browser tests.

## Credits

The marbled images are from [Unsplash](https://unsplash.com), used under the [Unsplash License](https://unsplash.com/license). The scanned surfaces and the studio lighting image in Series III are from [Poly Haven](https://polyhaven.com), released under CC0.
