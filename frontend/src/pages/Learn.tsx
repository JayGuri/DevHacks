import { lazy, Suspense, useEffect, useState } from "react";
import { Link } from "react-router";
import { useRecording } from "../arena/recording";
import benchmarks from "../benchmarks.json";
import { AGGREGATORS, ATTACKS, percent, plural } from "../format";
import { useTitle } from "../ui";

const Arena = lazy(() => import("../arena/Arena"));
const data = benchmarks.digits;

function Recorded() {
  const { nodes, events, playing, toggle } = useRecording();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []); // browsers only; the prerendered page has no 3D
  if (!mounted || !nodes) return <div className="ring waiting" />;
  return (
    <Suspense fallback={<div className="ring waiting" />}>
      <div className="ring">
        <Arena nodes={nodes} events={events} shield twin chapter="run" paused={!playing} />
        <button className="button quiet small scene-pause" onClick={toggle}>{playing ? "Pause" : "Play"}</button>
      </div>
    </Suspense>
  );
}

export default function Learn() {
  useTitle("How asynchronous, attack-resistant federated learning works");
  return (
    <article className="read">
      <h1>How it works</h1>
      <Recorded />
      <p>Federated learning trains one shared model on data that never leaves the devices holding it. Each device downloads the model, trains on its own examples and sends back only the change in weights. A server averages the changes and the cycle repeats.</p>
      <p>That leaves two problems. Devices run at different speeds, so waiting for everyone means waiting for the slowest. And the server can't see the data, so it can't tell an honest change from a harmful one just by asking.</p>

      <h2>No waiting</h2>
      <p>ARFL makes a new version of the model whenever enough updates have been accepted, whoever they came from. Slow devices keep working from an older version. When their update finally arrives it still counts, but for less: one that is three rounds late carries half the weight of a fresh one.</p>
      <p>The timetable on each run shows this directly. Every bar is one training job and every vertical line is a new model version, so the number of lines a bar crosses is how many rounds late it was.</p>

      <h2>Telling late from hostile</h2>
      <p>A late update looks odd. It was computed for a model that no longer exists, so it may point somewhere different from everyone else's. Simple detectors punish slow devices for this.</p>
      <p>ARFL uses the delay as evidence instead. If a device started from version 12 and the model is now at version 15, the server already knows where the model went from that same starting point. Honest training should have pushed in broadly the same direction. The simulated attackers can't see that direction when they send. A person in a browser could look it up, so this is evidence and not proof.</p>
      <p>Fresh updates are compared with recent accepted ones. Because honest devices hold different data and do disagree, no single update decides anything: each device builds up a running score, and its updates are refused when that score falls well below what is typical.</p>

      <h2>Averaging that resists outliers</h2>
      <p>Whatever gets past detection still has to move the average. There are five ways to combine updates:</p>
      <ul>{Object.values(AGGREGATORS).map(([name, what]) => <li key={name}><strong>{name}.</strong> {what}</li>)}</ul>

      <h2>What we measured</h2>
      <p>Sixteen devices, four of them attacking, four of them slow, learning handwritten digits for 40 rounds. Figures are the mean of {plural(data.seeds, "run")} with different random seeds, scored on 2,961 digits from 25 people whose writing no device ever saw. Guessing would score 10%.</p>
      <div className="scroll">
        <table>
          <thead><tr><th>Attack</th><th className="num">No defence</th><th className="num">Trimmed mean</th><th className="num">With detection</th><th className="num">Attacks refused</th><th className="num">Honest refused</th></tr></thead>
          <tbody>
            {data.rows.map((r) => (
              <tr key={r.attack}>
                <td>{ATTACKS[r.attack][0]}</td><td className="num">{percent(r.undefended)}</td><td className="num">{percent(r.averaging)}</td>
                <td className="num">{percent(r.defended)}</td><td className="num">{percent(r.caught, 0)}</td><td className="num">{percent(r.refused, 0)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p>Shakespeare is a harder task for a network this small: {percent(benchmarks.shakespeare.rows[0].defended, 0)} of next letters right, where always guessing a space gets 16%. The defence works there too. With flipped directions, a defended run reaches {percent(benchmarks.shakespeare.rows[1].defended, 0)} and an unprotected one {percent(benchmarks.shakespeare.rows[1].undefended, 0)}.</p>

      <h2>What it can't do</h2>
      <ul>
        <li>The stealth attack gets past detection. Its updates sit inside the spread of honest ones. In these tests it did little harm, but don't read that as protection.</li>
        <li>It assumes attackers are a minority. If most devices lie together, their direction becomes the typical one.</li>
        <li>A device is never judged on its first update, so one bad update per new device can get in. The averaging rule has to absorb it.</li>
        <li>Every run except the unprotected copy also caps each update at twice the typical length, even with detection off. That alone removes much of the harm oversized updates do.</li>
        <li>Very little data looks suspicious late in training, when a few examples say almost nothing the model doesn't already know.</li>
        <li>The devices in a run are simulated on the server, each with its own slice of real data. The exception is yours: when you take part, training really happens in your browser.</li>
      </ul>

      <h2>Privacy</h2>
      <p>Keeping data on the device isn't a guarantee by itself, since weights can leak what they were trained on. A private run limits the size of every update and adds random noise to every average. That gives a provable upper bound, epsilon, on how much one run could reveal about any one device. Smaller is stronger, and below 10 is generally considered useful. Repeating runs on the same data adds up.</p>
      <p>With only 24 devices there is little for the noise to hide behind, so strong privacy costs a lot of accuracy here. Real deployments get away with it by having thousands. The guarantee covers the shared model and not the server, which still sees each update.</p>
      <p>Private runs switch detection off and keep no undefended copy, because both would give away what the noise is hiding.</p>

      <h2>The data</h2>
      <p>The digits come from <a href="https://leaf.cmu.edu/" rel="noreferrer">FEMNIST</a>, where every sample is tagged with the person who wrote it, so each device holds the handwriting of real, different people. The text is Shakespeare, split by who speaks the line.</p>
      <p><Link className="button" to="/projects">Start a run</Link></p>
    </article>
  );
}
