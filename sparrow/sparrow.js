// Sparrow chess engine. Keep sparrow.wasm next to this file.
// Browser:  const e = new Worker('sparrow.js'); e.onmessage = m => console.log(m.data); e.postMessage('uci');
// Node:     node sparrow.js   (then type UCI commands)
// A search can't be interrupted by "stop": use "go movetime", "go depth" or clock times.
(async () => {
  const node = typeof process !== 'undefined' && !!process.versions?.node;
  const emit = node ? l => console.log(l) : l => postMessage(l);
  const queue = [];
  let run = c => queue.push(c);
  if (node) {
    const rl = require('readline').createInterface({ input: process.stdin });
    rl.on('line', l => run(l));
  } else onmessage = e => run(e.data);

  let mem, pending = '';
  const view = () => new DataView(mem.buffer);
  const decoder = new TextDecoder();
  const wasi = {
    fd_write(fd, iovs, n, out) {
      let total = 0;
      for (let i = 0; i < n; i++) {
        const ptr = view().getUint32(iovs + i * 8, true), len = view().getUint32(iovs + i * 8 + 4, true);
        pending += decoder.decode(new Uint8Array(mem.buffer, ptr, len));
        total += len;
      }
      const lines = pending.split('\n');
      pending = lines.pop();
      lines.forEach(emit);
      view().setUint32(out, total, true);
      return 0;
    },
    clock_time_get(id, precision, out) {
      view().setBigUint64(out, BigInt(Math.floor(performance.now() * 1e6)), true);
      return 0;
    },
    environ_sizes_get(a, b) { view().setUint32(a, 0, true); view().setUint32(b, 0, true); return 0; },
    proc_exit(code) { if (node) process.exit(code); else close(); throw new Error('exit'); },
  };
  const bytes = node
    ? require('fs').readFileSync(require('path').join(__dirname, 'sparrow.wasm'))
    : await (await fetch('sparrow.wasm')).arrayBuffer();
  const module = await WebAssembly.compile(bytes);
  for (const imp of WebAssembly.Module.imports(module)) wasi[imp.name] ??= () => 8;
  const { exports } = await WebAssembly.instantiate(module, { wasi_snapshot_preview1: wasi });
  mem = exports.memory;
  exports._initialize?.();
  exports.init();
  // optional trained network: sparrow.nnue in the same folder
  let netBytes = null;
  try {
    if (node) netBytes = require('fs').readFileSync(require('path').join(__dirname, 'sparrow.nnue'));
    else { const r = await fetch('sparrow.nnue'); if (r.ok) netBytes = new Uint8Array(await r.arrayBuffer()); }
  } catch {}
  if (netBytes && netBytes.length === 394756) {
    new Uint8Array(mem.buffer, exports.netbuffer(), netBytes.length).set(netBytes);
    exports.netloaded(netBytes.length);
  }
  run = command => {
    const data = new TextEncoder().encode(command);
    if (data.length >= 65535) return emit('info string command too long');
    const target = new Uint8Array(mem.buffer, exports.buffer(), data.length + 1);
    target.set(data);
    target[data.length] = 0;
    exports.command();
  };
  queue.splice(0).forEach(c => run(c));
})();
