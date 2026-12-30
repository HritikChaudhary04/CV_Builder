/* Runs pdfTeX (WebAssembly) in a worker. Nothing is sent anywhere. */
const at = f => new URL(f, import.meta.url).href;
let ready = null, worker = null, busy = Promise.resolve();

async function fetchFiles(progress) {
  const r = await fetch(at("./tex/texfiles.bin"));
  if (!r.ok) throw new Error("The LaTeX files could not be downloaded. Check your connection and reload the page.");
  const total = +r.headers.get("Content-Length") || 0;
  let got = 0;
  const counted = r.body.pipeThrough(new TransformStream({ transform(c, k) { got += c.length; progress(total ? Math.min(99, Math.round(got / total * 100)) : 0); k.enqueue(c); } }));
  const buf = new Uint8Array(await new Response(counted.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
  const n = new DataView(buf.buffer).getUint32(0, true);
  const list = JSON.parse(new TextDecoder().decode(buf.subarray(4, 4 + n)));
  const files = {};
  for (const [key, base, off, len] of list) files[key] = { base, data: buf.subarray(4 + n + off, 4 + n + off + len) };
  return files;
}
const ask = m => new Promise((ok, no) => {
  const t = setTimeout(() => no(new Error("LaTeX took too long and was stopped.")), 60000);
  worker.onmessage = e => { clearTimeout(t); ok(e.data); };
  worker.onerror = e => { clearTimeout(t); no(new Error("The LaTeX engine stopped: " + (e.message || "it could not start"))); };
  if (m) worker.postMessage(m);
});
let files = null;
function start(progress) {
  return ready ||= (async () => {
    files ||= await fetchFiles(progress);
    worker = new Worker(at("./tex/tex-worker.js"));
    const up = await ask(null);
    if (up.result !== "ok") throw new Error("The LaTeX engine could not start in this browser.");
    await ask({ cmd: "texfiles", files });
  })().catch(e => { stop(); throw e; });
}
function stop() { worker?.terminate(); worker = null; ready = null; }

async function once(tex, photo) {
  await ask({ cmd: "writefile", url: "cv.tex", src: tex });
  if (photo) await ask({ cmd: "writefile", url: "photo.jpg", src: photo });
  worker.postMessage({ cmd: "setmainfile", url: "cv.tex" });
  let r;
  for (let pass = 0; pass < 3; pass++) {
    r = await ask({ cmd: "compilelatex" });
    if (!r.pdf || !/may have changed|Rerun to get|Rerun LaTeX|No file cv\.aux|undefined references/.test(r.log)) break;
  }
  return r;
}
/* Returns {pdf, log, ms}. Compiles one CV at a time. */
export function compile(tex, photo, progress = () => {}) {
  const job = busy.then(async () => {
    await start(progress);
    const t = performance.now();
    let r;
    try {
      r = await once(tex, photo);
      if (!r.pdf) { // start clean once, in case an earlier run left a damaged helper file
        if (r.status === -254) { stop(); await start(progress); } else worker.postMessage({ cmd: "flushcache" });
        r = await once(tex, photo);
        if (r.status === -254) stop();
        else if (!r.pdf) worker.postMessage({ cmd: "flushcache" });
      }
    } catch (e) { stop(); throw e; }
    return { pdf: r.pdf ? new Uint8Array(r.pdf) : null, log: r.log || "", ms: Math.round(performance.now() - t) };
  });
  busy = job.catch(() => {});
  return job;
}
