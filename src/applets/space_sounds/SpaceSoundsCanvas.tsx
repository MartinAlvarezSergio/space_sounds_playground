import { useEffect, useMemo, useRef, useState } from "react";
import { setLogicalTransform } from "../../core/canvasScale";
import { AppletHostAdapter } from "../../core/host";
import { AppletStage } from "../../ui/stage/AppletStage";
import { useCanvasBackingStore } from "../../ui/stage/hooks";
import {
  StageDivider,
  StageHero,
  StageIconButton,
  StagePillButton,
  StagePills,
  StageReadout,
  StageSection,
  StageSegmented,
  StageSlider,
  StageToggle
} from "../../ui/stage/StageControls";
import { ARECIBO_BITS, ARECIBO_BITS_PER_SECOND } from "./arecibo";
import { SR } from "./dsp";
import { drawArecibo, drawHydrogenMap, drawPulsar, drawWow, INSET_H, INSET_W, renderScene, VIEW_H, VIEW_W, waterfallCanvas } from "./render";
import {
  DEFAULT_OPTIONS,
  frbDistanceGly,
  GROUPS,
  KIND_COLOUR,
  KIND_LABEL,
  KIND_SHORT,
  MESSENGER_LABEL,
  plasmaFrequency,
  PULSARS,
  signalById,
  SIGNALS,
  synthesise,
  textOf,
  type Kind,
  type PulsarId,
  type SoundOptions,
  type SpaceSignal
} from "./signals";
import { narrowSearch, spectrogram, spectrogramImage, type Search } from "./spectrogram";
import "./spaceSounds.css";

type SpaceSoundsCanvasProps = {
  host?: AppletHostAdapter;
};

type Mode = "explore" | "quiz";
type Prepared = { samples: Float32Array; duration: number; waterfall: HTMLCanvasElement; search: Search };
type Quiz = { order: string[]; index: number; answer: Kind | null; right: number; asked: number };

const ROWS = 240;

const TIP = {
  mode: "Explore every signal with its story, or test yourself: is each mystery signal natural, or made by people?",
  play: "Play or stop the signal. The waterfall draws itself as you listen.",
  volume: "How loud the sounds play.",
  hero: "Who or what made the signal.",
  messenger: "What carries the signal to us. Only radio signals go through SETI's search for sharp notes.",
  search:
    "SETI's test: is the signal's power packed into one sharp note? Transmitters do that; nature spreads its signals out.",
  length: "How long this version plays.",
  pulsar: "Five real pulsars, from the first ever found to a millisecond pulsar. The tick rates are the real ones.",
  dm: "How many electrons the burst passed on its way. More electrons, a longer sweep: astronomers use it to estimate the distance.",
  chirp:
    "The pair's 'chirp mass', a combination of the two masses that sets how the chirp sounds. About 1.2 for two neutron stars, about 28 for the first black holes LIGO caught.",
  raise: "Small speakers barely play the low notes of heavy pairs. This plays everything two octaves higher.",
  density: "Electrons per cubic centimetre around Voyager 1. The pitch depends only on this.",
  wowReal: "Hear the Wow! signal over its real 72 seconds, as Big Ear did, instead of sped up to 12.",
  arecibo: "Send the message at the real 10 bits a second (168 seconds), or 10 times faster.",
  longitude:
    "Point the telescope around the Milky Way's disk. 0° looks toward the centre, 90° along the direction the Sun is moving, 180° straight away from the centre.",
  beacon: "Add an imagined alien transmitter tuned to hydrogen's frequency, as SETI's pioneers hoped. Watch whether the search can find it on top of the hydrogen.",
  natural: "Made by nature: planets, stars, gas, black holes.",
  human: "Made by people: transmitters, machines, a microwave oven.",
  next: "Move on to the next mystery signal."
};

function keyOf(s: SpaceSignal, o: SoundOptions): string {
  const parts = (s.options ?? []).map((k) => `${k}=${String(o[k])}`);
  if (s.id === "gw") {
    parts.push(`raise=${String(o.gwRaise)}`);
  }
  return [s.id, ...parts].join("|");
}

function prepare(s: SpaceSignal, o: SoundOptions): Prepared {
  const samples = synthesise(s, o);
  const spec = spectrogram(samples);
  return {
    samples,
    duration: samples.length / SR,
    waterfall: waterfallCanvas(spectrogramImage(spec, ROWS), spec.frames, ROWS),
    search: narrowSearch(spec)
  };
}

function shuffled<T>(xs: T[]): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function newQuiz(): Quiz {
  return { order: shuffled(SIGNALS.filter((s) => s.kind !== "unknown").map((s) => s.id)), index: 0, answer: null, right: 0, asked: 0 };
}

const fmtSeconds = (t: number): string => (t < 20 ? `${t.toFixed(1)} s` : `${Math.round(t)} s`);

export function SpaceSoundsCanvas({ host }: SpaceSoundsCanvasProps): JSX.Element {
  const sceneRef = useRef<HTMLCanvasElement | null>(null);
  const insetRef = useRef<HTMLCanvasElement | null>(null);
  const timeRef = useRef<HTMLSpanElement | null>(null);
  const [mode, setMode] = useState<Mode>("explore");
  const [signalId, setSignalId] = useState("whistlers");
  const [options, setOptions] = useState<SoundOptions>({ ...DEFAULT_OPTIONS });
  const [volume, setVolume] = useState(0.7);
  const [playing, setPlaying] = useState(false);
  const [quiz, setQuiz] = useState<Quiz>(() => newQuiz());
  /** Bumped when the search strip has revealed something new, so the readout follows. */
  const [revealTick, setRevealTick] = useState(0);

  const quizDone = mode === "quiz" && quiz.index >= quiz.order.length;
  const signal = signalById(mode === "quiz" ? quiz.order[Math.min(quiz.index, quiz.order.length - 1)] : signalId);
  const hidden = mode === "quiz" && quiz.answer === null && !quizDone;
  const key = keyOf(signal, options);

  const cacheRef = useRef(new Map<string, Prepared>());
  const prepared = useMemo(() => {
    const cache = cacheRef.current;
    let p = cache.get(key);
    if (!p) {
      p = prepare(signal, options);
      cache.set(key, p);
      // Long sounds take memory; keep only the last few.
      if (cache.size > 8) {
        cache.delete(cache.keys().next().value as string);
      }
    }
    return p;
    // `key` captures every option the signal uses.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  // ─── Audio ────────────────────────────────────────────────────────────────
  const audioRef = useRef<{ ctx: AudioContext; gain: GainNode } | null>(null);
  const sourceRef = useRef<AudioBufferSourceNode | null>(null);
  const playRef = useRef<{ start: number; key: string } | null>(null);
  const revealRef = useRef(new Map<string, number>());
  const live = useRef({ prepared, key, signal, options, hidden });
  live.current = { prepared, key, signal, options, hidden };

  function stopAudio(): void {
    const src = sourceRef.current;
    if (src) {
      src.onended = null;
      try {
        src.stop();
      } catch {
        // Already stopped.
      }
      src.disconnect();
    }
    sourceRef.current = null;
    playRef.current = null;
    setPlaying(false);
  }

  function play(): void {
    stopAudio();
    if (!audioRef.current) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) {
        return;
      }
      const ctx = new AC();
      const gain = ctx.createGain();
      gain.gain.value = volume * volume;
      gain.connect(ctx.destination);
      audioRef.current = { ctx, gain };
    }
    const { ctx, gain } = audioRef.current;
    void ctx.resume();
    const p = live.current.prepared;
    const buffer = ctx.createBuffer(1, p.samples.length, SR);
    buffer.getChannelData(0).set(p.samples);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(gain);
    const start = ctx.currentTime + 0.05;
    src.start(start);
    src.onended = () => {
      if (sourceRef.current === src) {
        revealRef.current.set(playRef.current?.key ?? "", p.duration);
        sourceRef.current = null;
        playRef.current = null;
        setPlaying(false);
        setRevealTick((n) => n + 1);
      }
    };
    sourceRef.current = src;
    playRef.current = { start, key: live.current.key };
    revealRef.current.set(live.current.key, revealRef.current.get(live.current.key) ?? 0);
    setPlaying(true);
    host?.onResult?.({ event: "play", signal: live.current.signal.id });
  }

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.gain.gain.setTargetAtTime(volume * volume, audioRef.current.ctx.currentTime, 0.03);
    }
  }, [volume]);

  // A new signal or option: keep playing if we were, now with the new sound.
  useEffect(() => {
    if (playRef.current && playRef.current.key !== key) {
      play();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  useEffect(
    () => () => {
      stopAudio();
      void audioRef.current?.ctx.close();
      audioRef.current = null;
    },
    []
  );

  // ─── Drawing ──────────────────────────────────────────────────────────────
  useCanvasBackingStore([sceneRef]);

  useEffect(() => {
    let raf = 0;
    let lastNarrow = -1;
    const tick = (): void => {
      raf = requestAnimationFrame(tick);
      const { prepared: p, key: k, signal: s, options: o, hidden: h } = live.current;
      const audio = audioRef.current;
      const pr = playRef.current;
      let playhead: number | null = null;
      if (pr && audio && pr.key === k) {
        playhead = Math.max(0, Math.min(p.duration, audio.ctx.currentTime - pr.start));
        revealRef.current.set(k, Math.max(revealRef.current.get(k) ?? 0, playhead));
      }
      const revealed = revealRef.current.get(k) ?? 0;
      if (timeRef.current) {
        timeRef.current.textContent = `${fmtSeconds(playhead ?? 0)} / ${fmtSeconds(p.duration)}`;
      }
      // Re-render the readouts when another stretch has been searched, and when playing starts or ends.
      const narrowSeen =
        p.search.blocks.filter((b) => b.verdict !== "quiet" && b.from <= revealed).length +
        (revealed > 0 ? 10_000 : 0) +
        (revealed >= p.duration - 0.01 ? 20_000 : 0);
      if (narrowSeen !== lastNarrow) {
        lastNarrow = narrowSeen;
        setRevealTick((n) => n + 1);
      }

      const canvas = sceneRef.current;
      const ctx = canvas?.getContext("2d");
      if (canvas && ctx) {
        setLogicalTransform(ctx, VIEW_W);
        renderScene(ctx, {
          title: h ? "Mystery signal" : s.name,
          titleColour: h ? "#f0eeea" : KIND_COLOUR[s.kind],
          subtitle: h ? "Natural, or made by people? Listen, and watch the waterfall and the search." : textOf(s.where, o),
          waterfall: p.waterfall,
          duration: p.duration,
          playhead,
          revealed,
          search: s.messenger === "radio" ? p.search : null,
          searchNote: s.messenger === "radio" ? null : `Not radio (${MESSENGER_LABEL[s.messenger].toLowerCase()}): SETI's radio search does not apply`,
          hint: revealed === 0 && playhead === null ? "Press play to listen" : null
        });
      }

      const inset = insetRef.current;
      const ictx = inset?.getContext("2d");
      if (inset && ictx && !h) {
        // The inset canvas comes and goes with the signal, so size it here rather than with the stage hook.
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        if (inset.width !== Math.round(INSET_W * dpr)) {
          inset.width = Math.round(INSET_W * dpr);
          inset.height = Math.round(INSET_H * dpr);
        }
        setLogicalTransform(ictx, INSET_W);
        const t = playhead ?? (revealed > 0 ? p.duration : 0);
        if (s.id === "wow") {
          const w = p.duration / 6;
          drawWow(ictx, playhead === null ? null : Math.min(5, Math.floor(playhead / w)));
        } else if (s.id === "arecibo") {
          const rate = ARECIBO_BITS_PER_SECOND * (o.areciboFast ? 10 : 1);
          drawArecibo(ictx, revealed > 0 && playhead === null ? ARECIBO_BITS.length : Math.max(0, (t - 0.6) * rate));
        } else if (s.id === "hydrogen") {
          drawHydrogenMap(ictx, o.longitude);
        } else if (s.id === "pulsar") {
          const P = PULSARS[o.pulsar].period;
          const slowed = P < 0.5 ? Math.ceil(0.8 / P) : 1;
          const tt = (playhead ?? performance.now() / 1000) - 0.2;
          const turns = tt / (P * slowed);
          const phase = turns - Math.floor(turns);
          const flash = playhead === null ? 0 : Math.max(0, 1 - Math.min(phase, 1 - phase) * 12);
          drawPulsar(ictx, Math.PI / 2 + 2 * Math.PI * phase, flash, slowed);
        }
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  // ─── Actions ──────────────────────────────────────────────────────────────
  function chooseSignal(id: string): void {
    setSignalId(id);
  }

  function setOption<K extends keyof SoundOptions>(k: K, v: SoundOptions[K]): void {
    setOptions((prev) => ({ ...prev, [k]: v }));
  }

  function changeMode(m: Mode): void {
    stopAudio();
    setMode(m);
    if (m === "quiz") {
      setQuiz(newQuiz());
      setOptions({ ...DEFAULT_OPTIONS });
    }
  }

  function answer(guess: Kind): void {
    if (quiz.answer !== null) {
      return;
    }
    const right = guess === signal.kind;
    setQuiz((q) => ({ ...q, answer: guess, asked: q.asked + 1, right: q.right + (right ? 1 : 0) }));
    host?.onResult?.({ event: "quiz-answer", signal: signal.id, correct: right });
  }

  function nextQuestion(): void {
    stopAudio();
    setQuiz((q) => ({ ...q, index: q.index + 1, answer: null }));
  }

  // ─── Panels ───────────────────────────────────────────────────────────────
  const toolbar = (
    <>
      <StageSegmented
        ariaLabel="Mode"
        tip={TIP.mode}
        value={mode}
        options={[
          { value: "explore", label: "Explore" },
          { value: "quiz", label: "Natural or made by people?" }
        ]}
        onChange={changeMode}
      />
      <StageDivider />
      <StageIconButton
        icon={playing ? "stop" : "play"}
        label={playing ? "Stop" : "Play"}
        tip={TIP.play}
        disabled={quizDone}
        onClick={() => (playing ? stopAudio() : play())}
      />
      <span className="ss-time" ref={timeRef} />
    </>
  );

  const optionControls = (s: SpaceSignal): JSX.Element[] => {
    const out: JSX.Element[] = [];
    for (const k of s.options ?? []) {
      if (k === "pulsar") {
        out.push(
          <StageSegmented<PulsarId>
            key={k}
            ariaLabel="Pulsar"
            label="Pulsar"
            tip={TIP.pulsar}
            value={options.pulsar}
            options={(Object.keys(PULSARS) as PulsarId[]).map((id) => ({
              value: id,
              label: PULSARS[id].label,
              tip: `${(1 / PULSARS[id].period).toFixed(PULSARS[id].period > 0.2 ? 2 : 0)} turns a second`
            }))}
            onChange={(v) => setOption("pulsar", v)}
          />
        );
      } else if (k === "dm") {
        out.push(
          <StageSlider
            key={k}
            label="Electrons on the way"
            display={`${options.dm} (≈ ${frbDistanceGly(options.dm).toFixed(1)} billion ly)`}
            value={options.dm}
            min={100}
            max={1500}
            step={50}
            tip={TIP.dm}
            onChange={(v) => setOption("dm", v)}
          />
        );
      } else if (k === "chirpMass") {
        out.push(
          <StageSlider
            key={k}
            label="Chirp mass"
            display={`${options.chirpMass.toFixed(options.chirpMass < 10 ? 1 : 0)} Suns`}
            value={options.chirpMass}
            min={1.2}
            max={40}
            step={0.1}
            tip={TIP.chirp}
            onChange={(v) => setOption("chirpMass", v)}
          />,
          <StagePills key="gw-pills">
            <StagePillButton label="Neutron stars" onClick={() => setOption("chirpMass", 1.2)} />
            <StagePillButton label="GW150914" onClick={() => setOption("chirpMass", 28)} />
            <StageToggle label="Raise 2 octaves" on={options.gwRaise} tip={TIP.raise} onChange={(v) => setOption("gwRaise", v)} />
          </StagePills>
        );
      } else if (k === "density") {
        out.push(
          <StageSlider
            key={k}
            label="Electrons per cm³"
            display={`${options.density.toFixed(2)} → ${(plasmaFrequency(options.density) / 1000).toFixed(1)} kHz`}
            value={options.density}
            min={0.03}
            max={0.25}
            step={0.01}
            tip={TIP.density}
            onChange={(v) => setOption("density", v)}
          />
        );
      } else if (k === "longitude") {
        out.push(
          <StageSlider
            key={k}
            label="Point the telescope (longitude)"
            display={`${options.longitude}°`}
            value={options.longitude}
            min={0}
            max={180}
            step={15}
            tip={TIP.longitude}
            onChange={(v) => setOption("longitude", v)}
          />,
          <StagePills key="l-pills">
            <StagePillButton label="Toward the centre" onClick={() => setOption("longitude", 0)} />
            <StagePillButton label="Away from it" onClick={() => setOption("longitude", 180)} />
          </StagePills>
        );
      } else if (k === "beacon") {
        out.push(
          <StagePills key={k}>
            <StageToggle label="Add an imagined beacon" on={options.beacon} tip={TIP.beacon} onChange={(v) => setOption("beacon", v)} />
          </StagePills>
        );
      } else if (k === "wowReal") {
        out.push(
          <StagePills key={k}>
            <StageToggle label="Real time (72 s)" on={options.wowReal} tip={TIP.wowReal} onChange={(v) => setOption("wowReal", v)} />
          </StagePills>
        );
      } else if (k === "areciboFast") {
        out.push(
          <StagePills key={k}>
            <StageToggle label="Real speed (168 s)" on={!options.areciboFast} tip={TIP.arecibo} onChange={(v) => setOption("areciboFast", !v)} />
          </StagePills>
        );
      }
    }
    return out;
  };

  const extras = optionControls(signal);
  const controls =
    mode === "explore" ? (
      <>
        <StageSection title="Signals">
          {GROUPS.map((g) => (
            <div key={g.id} className="ss-group">
              <span className="ss-group-label">{g.label}</span>
              <StagePills>
                {SIGNALS.filter((s) => s.group === g.id).map((s) => (
                  <StageToggle key={s.id} label={s.name} on={s.id === signalId} tip={textOf(s.where, options)} onChange={() => chooseSignal(s.id)} />
                ))}
              </StagePills>
            </div>
          ))}
        </StageSection>
        {extras.length > 0 && <StageSection title="Try changing">{extras}</StageSection>}
        <StageSection title="Sound">
          <StageSlider label="Volume" display={`${Math.round(volume * 100)}%`} value={volume} min={0} max={1} step={0.01} tip={TIP.volume} onChange={setVolume} />
        </StageSection>
      </>
    ) : (
      <>
        <StageSection title="Natural or made by people?">
          {quizDone ? (
            <>
              <p className="ss-quiz-text">
                All done: {quiz.right} right out of {quiz.asked}.
              </p>
              <StagePills>
                <StagePillButton label="Play again" onClick={() => changeMode("quiz")} />
              </StagePills>
            </>
          ) : (
            <>
              <p className="ss-quiz-text">
                Signal {quiz.index + 1} of {quiz.order.length}. Play it, then decide.
              </p>
              <StagePills>
                <StageToggle label="Natural" on={quiz.answer === "natural"} disabled={quiz.answer !== null} tip={TIP.natural} onChange={() => answer("natural")} />
                <StageToggle label="Made by people" on={quiz.answer === "human"} disabled={quiz.answer !== null} tip={TIP.human} onChange={() => answer("human")} />
              </StagePills>
              {quiz.answer !== null && (
                <>
                  <p className={`ss-quiz-verdict ${quiz.answer === signal.kind ? "is-right" : "is-wrong"}`}>
                    {quiz.answer === signal.kind ? "Right!" : "Not quite."} It was {signal.name}: {KIND_LABEL[signal.kind].toLowerCase()}.
                    {signal.quizNote ? ` ${signal.quizNote}` : ""}
                  </p>
                  <StagePills>
                    <StagePillButton label={quiz.index + 1 < quiz.order.length ? "Next signal →" : "See my score"} tip={TIP.next} onClick={nextQuestion} />
                  </StagePills>
                </>
              )}
              <p className="ss-quiz-score">
                Score: {quiz.right} of {quiz.asked}
              </p>
            </>
          )}
        </StageSection>
        <StageSection title="Sound">
          <StageSlider label="Volume" display={`${Math.round(volume * 100)}%`} value={volume} min={0} max={1} step={0.01} tip={TIP.volume} onChange={setVolume} />
        </StageSection>
      </>
    );

  void revealTick;
  const revealed = revealRef.current.get(key) ?? 0;
  // The verdict so far: most of the stretches heard (that stand out from the hiss) hold a sharp note.
  const heard = prepared.search.blocks.filter((b) => b.verdict !== "quiet" && b.from <= revealed);
  const narrowFound = heard.length > 0 && heard.filter((b) => b.verdict === "narrow").length >= heard.length / 2;
  const searchText =
    signal.messenger !== "radio"
      ? "Not radio"
      : narrowFound
        ? "Sharp note found"
        : revealed >= prepared.duration - 0.01
          ? "No sharp note"
          : revealed > 0
            ? "None so far"
            : "Press play";

  const hasPicture = ["wow", "arecibo", "pulsar", "hydrogen"].includes(signal.id);
  const card = hidden ? (
    <div className="ss-card">
      <p className="ss-card-lead">Mystery signal</p>
      <p>Is the power in one sharp note, or spread out? Does it sweep, tick or hiss? Then choose on the left.</p>
    </div>
  ) : quizDone ? null : (
    <div className="ss-card">
      {hasPicture && <canvas ref={insetRef} style={{ width: INSET_W, height: INSET_H }} role="img" aria-label={`${signal.name}: picture`} />}
      <p>{textOf(signal.about, options)}</p>
      <dl>
        <dt>The real signal</dt>
        <dd>{textOf(signal.real, options)}</dd>
        <dt>What you hear</dt>
        <dd>{textOf(signal.heard, options)}</dd>
      </dl>
    </div>
  );

  const readouts = (
    <>
      <StageHero
        label="Made by"
        value={hidden ? "?" : <span style={{ color: KIND_COLOUR[signal.kind] }}>{KIND_SHORT[signal.kind]}</span>}
        tip={TIP.hero}
      />
      <StageReadout label="Carried by" value={MESSENGER_LABEL[signal.messenger]} tip={TIP.messenger} />
      <StageReadout label="Sharp-note search" value={searchText} valueColor={narrowFound ? "#ffb347" : undefined} tip={TIP.search} />
      <StageReadout label="Length" value={fmtSeconds(prepared.duration)} tip={TIP.length} />
      {card}
    </>
  );

  const info = (
    <>
      <h4>What you are seeing</h4>
      <ul>
        <li>The big picture is a waterfall, like the ones radio astronomers and SETI searches watch: time runs left to right, pitch goes up the screen, and brighter means louder. It draws itself as the sound plays.</li>
        <li>A hiss fills it with a smear. A single pure note draws one thin line. A sweep draws a slanted or curved line; a tick draws a thin vertical stripe.</li>
        <li>Under it, SETI's search for sharp notes. Orange marks the moments when most of the power sits in one or two very sharp notes.</li>
      </ul>
      <h4>Why SETI hunts for sharp notes</h4>
      <ul>
        <li>Nature makes radio with huge numbers of particles at once, each moving at its own speed, so their frequencies spread out: hiss, humps, sweeps and ticks.</li>
        <li>A transmitter is one oscillator putting its power into one exact frequency. No natural source we know of makes a radio note anywhere near that narrow, so a sharp note is a sign of technology.</li>
        <li>But the test only says "not natural". The peryton and BLC1 show the hard part: most candidates turn out to be our own machines.</li>
        <li>Hydrogen's 21 cm line is a natural place to listen. The Wow! signal was narrow and near it, which is why it is still discussed.</li>
      </ul>
      <h4>Try</h4>
      <ul>
        <li>Play the TV carrier and then Jupiter. Which draws a thin line? Which one would SETI flag?</li>
        <li>Hydrogen's 21 cm line: point the telescope around the galaxy. Where is the line one hump, and where does it split into several? Then add the imagined beacon. Can you hear it in the hiss, and does the search find it?</li>
        <li>Fast radio burst: add more electrons on the way. What happens to the sweep, and why does that tell us the distance?</li>
        <li>Black holes merging: slide from neutron stars to heavy black holes. Which chirps last longer, and which sound lower?</li>
        <li>Interstellar space: change the number of electrons. How does the pitch change?</li>
        <li>Switch to "Natural or made by people?" and test yourself. Which signals fooled you, and why?</li>
      </ul>
      <h4>How the sounds are made</h4>
      <ul>
        <li>Every sound is computed in your browser to follow the physics of the real signal; none is a recording. Some, like whistlers, chorus, Voyager's plasma waves, black-hole chirps and pulsar ticks, are already at the pitch of sound and are played as they are. Others are shifted or sped up, and each card says how.</li>
        <li>Real SETI waterfalls resolve radio frequencies to about 1 Hz out of billions. Here the radio band is mapped onto pitches you can hear, which keeps the difference between a sharp note and a spread-out signal, but not the true widths.</li>
        <li>The search here is a simple version of SETI's: average half a second of the waterfall, then ask whether most of the power that stands out from the hiss sits within a few pitch steps of one or two peaks.</li>
        <li>The Sun's notes use its measured spacing and peak (135 and 3,090 microhertz). The pulsar periods, Ingenuity's 84.6 Hz, the plasma pitch (8.98 kHz × √density), the chirp (from the orbit's energy loss) and the 1/ν² sweep of the fast radio burst follow the real physics. Distances from a burst's dispersion are rough.</li>
        <li>The hydrogen line comes from a simple Milky Way: the Sun 8.5 kiloparsecs (28,000 light-years) from the centre, everything orbiting at 220 km/s, and four idealised spiral arms. Real hydrogen spectra show the same patterns, only messier. The beacon is imagined.</li>
        <li>Saturn, the comet, Perseus and Jupiter are imitations of the released recordings and sonifications, not reconstructions of the data.</li>
      </ul>
    </>
  );

  return (
    <AppletStage
      logicalWidth={VIEW_W}
      logicalHeight={VIEW_H}
      canvasRef={sceneRef}
      canvasLabel={`Waterfall of ${hidden ? "a mystery signal" : signal.name}: time left to right, pitch upward`}
      toolbar={toolbar}
      controls={controls}
      controlsWidth={290}
      readouts={readouts}
      info={info}
      play={{ visible: !playing && !quizDone && (revealRef.current.get(key) ?? 0) === 0, label: "Listen", onClick: play }}
      rootClassName="space-sounds"
    />
  );
}

