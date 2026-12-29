importScripts('./workerCommon.js');
// Doppio's matching historical Java 8 distribution, not a remote judge.
const BASE = 'https://dfabric.github.io/browser-tools/apps/doppio/';
let fs, proc, BufferType;
function boot(classpath) {
  return new Promise((resolve, reject) => {
    new Doppio.VM.JVM({doppioHomePath:'/jdk', classpath, tmpDir:'/tmp'}, (err, vm) => err ? reject(err) : resolve(vm));
  });
}
function runClass(vm, name, args) {
  return new Promise(resolve => vm.runClass(name, args, resolve));
}
async function getArchive() {
  const response = await fetch(BASE + 'doppio_home.zip');
  if (!response.ok) throw Error('Java runtime download returned HTTP ' + response.status);
  const total = Number(response.headers.get('content-length')) || 0;
  const reader = response.body.getReader();
  const chunks = []; let loaded = 0, last = 0;
  while (true) {
    const {done, value} = await reader.read();
    if (done) break;
    chunks.push(value); loaded += value.byteLength;
    if (performance.now() - last > 150) {
      send('progress', {detail:'Loading Java 8 archive: '+(loaded/1048576).toFixed(1)+' MiB'+(total?' / '+(total/1048576).toFixed(1)+' MiB':''), loaded, total});
      last = performance.now();
    }
  }
  const bytes = new Uint8Array(loaded); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  return bytes.buffer;
}
setup(async () => {
  send('progress', {detail:'Downloading BrowserFS and DoppioJVM…'});
  self.window = self; self.global = self;
  importScripts(BASE+'js/browserfs.min.js', BASE+'js/doppio.js');
  const archive = await getArchive();
  send('progress', {detail:'Mounting Java 8 libraries in browser memory…'});
  BufferType = BrowserFS.BFSRequire('buffer').Buffer;
  const root = new BrowserFS.FileSystem.MountableFileSystem();
  root.mount('/jdk', new BrowserFS.FileSystem.ZipFS(new BufferType(archive)));
  root.mount('/work', new BrowserFS.FileSystem.InMemory());
  root.mount('/tmp', new BrowserFS.FileSystem.InMemory());
  BrowserFS.initialize(root);
  fs = BrowserFS.BFSRequire('fs');
  proc = BrowserFS.BFSRequire('process');
  proc.initializeTTYs();
  if (!fs.existsSync('/jdk/vendor/java_home/lib/tools.jar')) throw Error('Java compiler is missing from the archive.');
}, async ({code, input}, output) => {
  send('compiling', {detail:'Compiling Main.java in your browser…'});
  fs.writeFileSync('/work/Main.java', code);
  let sink = capture();
  proc.stdout.on('data', b => sink.out(b.toString()));
  proc.stderr.on('data', b => sink.err(b.toString()));
  const compiler = await boot(['/work','/jdk/vendor/java_home/lib/tools.jar']);
  const exit = await runClass(compiler, 'com.sun.tools.javac.Main', ['-encoding','UTF-8','-d','/work','/work/Main.java']);
  if (exit || !fs.existsSync('/work/Main.class')) {
    const diagnostics = sink.result();
    output.err(diagnostics.stderr || diagnostics.stdout);
    return {error:'Compilation failed. Use a public class Main in Main.java.', duration:0, exitCode:exit};
  }
  sink = output;
  // Feed a finite byte stream including EOF for Scanner.hasNext().
  const bytes = new BufferType(input, 'utf8');
  let cursor = 0;
  proc.stdin.read = size => {
    const end = Math.min(bytes.length, cursor + (size || bytes.length));
    const chunk = bytes.slice(cursor, end); cursor = end;
    return chunk; // A zero-length buffer is Doppio's EOF convention.
  };
  send('compiling', {detail:'Starting compiled Java program…'});
  const vm = await boot(['/work']);
  send('executing');
  const start = performance.now();
  const exitCode = await runClass(vm, 'Main', []);
  return {exitCode, duration:performance.now()-start, error:exitCode?'Java exited with code '+exitCode:undefined};
});
