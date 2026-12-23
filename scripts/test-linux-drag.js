// Exercise the packaged helper through the same Node child-process pipes used
// by Electron. The command line test replaces only the native drop destination.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {setTimeout: delay} = require('node:timers/promises');
const {linuxDrag, isDragSource} = require('../runtime/NativeDrag');
const {parseOffer} = require('../runtime/DragOffer');

async function test(helper) {
  const controller = new AbortController();
  const bytes = Buffer.alloc(1048576 + 87, 0xaa);
  bytes[bytes.length-1] = 0x13;
  const line = (label, name) => label+' '+Buffer.from(name).toString('base64')+'\n';
  const manifest = line('d 0','资料')+line(`f ${bytes.length}`,'资料/a b.dat')+line('f 0','empty');
  let reads = 0, source;
  const offer = {...parseOffer(Buffer.from(manifest),Boolean), signal:controller.signal,
    close:message => controller.abort(message),
    async read(index,offset,size) {
      assert.equal(index,1);
      reads++;
      return bytes.subarray(offset,offset+size);
    }
  };
  try {
    await linuxDrag(offer, {isDestroyed:()=>false,webContents:{startDrag:args=>{source=args.files;}}},
      {getFileIcon:async()=>null}, helper, 'icon');
    assert.equal(source.length,2);
    assert.ok(source.every(isDragSource));
    assert.deepEqual(await fs.readdir(source[0]), ['a b.dat']);
    assert.equal((await fs.stat(source[1])).size,0);
    assert.equal(reads,0);
    const file = path.join(source[0],'a b.dat');
    await assert.rejects(fs.writeFile(file,'x'),{code:'EROFS'});
    assert.ok((await fs.readFile(file)).equals(bytes));
    assert.ok(reads > 1);
  } finally { offer.close(); }
  for (let i=0; i<60 && isDragSource(source[0]); i++) await delay(100);
  assert.ok(!isDragSource(source[0]));
  await assert.rejects(fs.stat(source[0]),{code:'ENOENT'});
  console.log('Linux native drag data and unmount passed');
}
test(process.argv[2]).catch(error => { console.error(error); process.exitCode=1; });
