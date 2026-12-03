# Sounds of space

Standalone GitHub Pages build of the "Sounds of space" applet from [physics_demos](https://github.com/MartinAlvarezSergio/physics_demos), made for the SETI session of Life in the Universe.

Live: https://martinalvarezsergio.github.io/space_sounds_playground/

Listen to 23 signals and watch each one draw its own waterfall (time across, pitch up):

- **Earth's sky**: whistlers and dawn chorus.
- **The Solar System**: the Sun ringing, a solar radio storm, Jupiter, Saturn's auroras, the singing comet, and wind on Mars.
- **Our galaxy**: radio static, hydrogen's 21 cm line, five pulsars (from LGM-1 to a millisecond pulsar), and interstellar space around Voyager 1.
- **Far away**: a fast radio burst, black holes (or neutron stars) merging, the Perseus black hole's sound waves, and the Big Bang's afterglow.
- **Made by people**: a TV carrier, Voyager 1's radio, the Arecibo message (its picture builds as it plays), Ingenuity on Mars, the peryton (a microwave oven) and BLC1.
- **Unexplained**: the Wow! signal, with Big Ear's 6EQUJ5 printout.

A SETI-style search marks the moments when the power sits in one sharp note, and a quiz mode asks of each mystery signal: natural, or made by people?

Every sound is computed in the browser to follow the physics of the real signal; none is a recording, and each says how it was made audible.

```bash
npm install
npm run dev
npm run deploy   # build + publish gh-pages
```

The applet code is synchronized from `physics_demos/src/applets/space_sounds`.
Publish source changes on `main`, then run `npm run deploy` to update GitHub Pages.
