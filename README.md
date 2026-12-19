# Kinetic States

Ten small interaction studies for the browser. In each one, an interface element responds to the pointer before you click anything: how fast you move, how close you get, how long you stay, or how you scroll.

[Live demo](https://kinetic-states.vercel.app/)

This is Series I. Series II, four material studies made with Three.js, is at [kinetic-states-four-studies.vercel.app](https://kinetic-states-four-studies.vercel.app/).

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

## Built with

React, TypeScript, Vite, and Motion, with Vitest and Playwright for tests.

## Running it

```sh
npm ci
npm run dev
```

`npm run check` runs the type check, unit tests, and build. `npm run test:e2e` runs the browser tests.

## Credits

The image is from [Unsplash](https://unsplash.com), used under the [Unsplash License](https://unsplash.com/license).
