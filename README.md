# Kinetic States

Ten small interaction studies for the browser. In each one, an interface element responds to the pointer before you click anything: how fast you move, how close you get, how long you stay, or how you scroll.

[Live demo](https://kinetic-states.vercel.app/)

This repository holds both series. Series I is the app at the root. Series II, four larger material studies made with Three.js, is in [`series-ii/`](series-ii) and runs at [kinetic-states-four-studies.vercel.app](https://kinetic-states-four-studies.vercel.app/).

## The studies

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

## Built with

Series I : React, TypeScript, Vite, and Motion, with Vitest and Playwright for tests.

Series II : Three.js, TypeScript, and Vite, with custom shaders and fixed-step simulations.

## Running Series I

```sh
npm ci
npm run dev
```

`npm run check` runs the type check, unit tests, and build. `npm run test:e2e` runs the browser tests.

## Credits

The image is from [Unsplash](https://unsplash.com), used under the [Unsplash License](https://unsplash.com/license).
